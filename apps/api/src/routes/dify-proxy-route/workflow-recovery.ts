import { trackApiBackgroundTask } from '../../lib/capacity-control';
import { runWithPgSystemContext } from '../../lib/pg-context';
import { executionAccessSql } from '../internal-data-route/auth';

const active = "status IN ('pending', 'running')";
const managed = "metadata ->> 'workflow_recovery' = 'true'";

export async function claimWorkflowRecovery(rootTaskId: string) {
  return runWithPgSystemContext(async client => {
    const result = await client.query<{ id: string; user_id: string }>(
      `UPDATE app_executions SET status = 'running', updated_at = NOW(),
        metadata = COALESCE(metadata, '{}'::jsonb) || '{"workflow_recovery":true}'::jsonb
       FROM agent_submissions submission
       WHERE submission.root_task_id = $1::uuid AND submission.state = 'submitting'
         AND app_executions.user_id = submission.user_id
         AND app_executions.service_instance_id = submission.service_instance_id
         AND app_executions.submission_id = submission.submission_id
         AND app_executions.conversation_id IS NOT NULL
         AND app_executions.execution_type = 'workflow'
         AND app_executions.status IN ('pending', 'running')
         AND ${executionAccessSql('submission.user_id')}
       RETURNING app_executions.id::text, app_executions.user_id::text`,
      [rootTaskId]
    );
    return result.rows[0];
  });
}

type Execution = NonNullable<Awaited<ReturnType<typeof claimWorkflowRecovery>>>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function identifier(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length <= 128 &&
    /^[\w-]+$/.test(value)
    ? value
    : null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 2147483647
    ? value
    : null;
}

export function workflowRecovery(execution: Execution) {
  let runId: string | null = null;
  let taskId: string | null = null;
  let finalized = false;
  const nodes = new Map<string, Record<string, unknown>>();

  const finish = async (
    status: 'completed' | 'failed' | 'stopped',
    error: string | null,
    data: Record<string, unknown> = {}
  ) => {
    if (finalized) return;
    await runWithPgSystemContext(async client => {
      await client.query(
        `UPDATE app_executions SET status = $3::execution_status, error_message = $4,
          outputs = $5::jsonb, completed_at = NOW(), updated_at = NOW(),
          total_steps = COALESCE($6, 0), total_tokens = COALESCE($7, 0),
          elapsed_time = $8,
          metadata = metadata || jsonb_build_object('node_executions', $9::jsonb)
         WHERE id = $1::uuid AND user_id = $2::uuid AND ${active} AND ${managed}
           AND ${executionAccessSql('$2')}`,
        [
          execution.id,
          execution.user_id,
          status,
          error,
          JSON.stringify(data.outputs == null ? null : record(data.outputs)),
          count(data.total_steps),
          count(data.total_tokens),
          typeof data.elapsed_time === 'number' &&
          Number.isFinite(data.elapsed_time) &&
          data.elapsed_time >= 0
            ? data.elapsed_time
            : null,
          JSON.stringify([...nodes.values()]),
        ]
      );
    });
    finalized = true;
  };

  return {
    async event(event: Record<string, unknown>) {
      const data = record(event.data);
      const incomingRun =
        identifier(event.workflow_run_id) ??
        (event.event === 'workflow_started' ||
        event.event === 'workflow_finished'
          ? identifier(data.id)
          : null);
      const incomingTask = identifier(event.task_id);
      if (
        (runId && incomingRun && runId !== incomingRun) ||
        (taskId && incomingTask && taskId !== incomingTask)
      )
        return;
      if ((!runId && incomingRun) || (!taskId && incomingTask)) {
        runId ??= incomingRun;
        taskId ??= incomingTask;
        await runWithPgSystemContext(async client => {
          await client.query(
            `UPDATE app_executions SET external_execution_id = $3, task_id = $4, updated_at = NOW()
             WHERE id = $1::uuid AND user_id = $2::uuid AND ${active} AND ${managed}
               AND ${executionAccessSql('$2')}`,
            [execution.id, execution.user_id, runId, taskId]
          );
        });
      }
      if (event.event === 'node_started' || event.event === 'node_finished') {
        const nodeId = identifier(data.node_id);
        const key = identifier(data.id) ?? nodeId;
        if (key && nodeId && (nodes.has(key) || nodes.size < 256))
          nodes.set(key, {
            node_id: nodeId,
            title:
              typeof data.title === 'string' ? data.title.slice(0, 300) : '',
            status:
              typeof data.status === 'string'
                ? data.status.slice(0, 32)
                : 'unknown',
            elapsed_time:
              typeof data.elapsed_time === 'number' ? data.elapsed_time : null,
          });
      }
      if (event.event === 'error')
        await finish('failed', 'WORKFLOW_UPSTREAM_FAILED');
      if (event.event !== 'workflow_finished' || !incomingRun) return;
      switch (data.status) {
        case 'succeeded':
          if (
            'outputs' in data &&
            (data.outputs === null ||
              (typeof data.outputs === 'object' &&
                !Array.isArray(data.outputs)))
          )
            await finish('completed', null, data);
          break;
        case 'stopped':
          await finish('stopped', null, data);
          break;
        case 'failed':
        case 'partial-succeeded':
          await finish('failed', 'WORKFLOW_UPSTREAM_FAILED', data);
          break;
      }
    },
    async ended() {
      await finish('failed', 'TASK_OUTCOME_UNKNOWN');
    },
    async saveFailed() {
      await finish('failed', 'WORKFLOW_RESULT_SAVE_FAILED');
    },
    async refused() {
      await finish('failed', 'WORKFLOW_UPSTREAM_FAILED');
    },
  };
}

export function detachWorkflowResponse(
  response: Response,
  onEnd: () => Promise<void>,
  onError: () => void
): Response {
  if (!response.body) return response;
  const reader = response.body.getReader();
  let downstream: ReadableStreamDefaultController<Uint8Array> | undefined;
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        downstream = controller;
      },
      cancel() {
        downstream = undefined;
      },
    },
    { highWaterMark: 1024 * 1024, size: chunk => chunk.byteLength }
  );
  const task = (async () => {
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (!downstream) continue;
        if ((downstream.desiredSize ?? 0) < chunk.value.byteLength) {
          downstream.error(new Error('Workflow observer is too slow'));
          downstream = undefined;
        } else {
          downstream.enqueue(chunk.value);
        }
      }
    } catch (error) {
      downstream?.error(error);
      downstream = undefined;
    } finally {
      reader.releaseLock();
      try {
        await onEnd();
      } catch {
        onError();
      } finally {
        downstream?.close();
      }
    }
  })();
  trackApiBackgroundTask(task);
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
