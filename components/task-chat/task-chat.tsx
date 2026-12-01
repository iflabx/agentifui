'use client';

import { ChatMessage } from '@components/chat/session/chat-message';
import { ChatSessionView } from '@components/chat/session/chat-session-view';
import { ReadingControls } from '@components/chat/session/reading-controls';
import {
  readingPositionScope,
  useReadingPosition,
} from '@components/chat/session/use-reading-position';
import {
  useFollowChatOutput,
  useRunProcessSelection,
} from '@components/chat/session/use-session-presentation';
import {
  WorkflowInputForm,
  type WorkflowInputFormRef,
} from '@components/workflow/workflow-input-form';
import { extractWorkflowInputAttachments } from '@components/workflow/workflow-tracker/input-attachments';
import { ResultViewer } from '@components/workflow/workflow-tracker/result-viewer';
import { useAuthSession } from '@lib/auth/better-auth/react-hooks';
import { useChatWidth } from '@lib/hooks/use-chat-width';
import { conversationEvents } from '@lib/hooks/use-combined-conversations';
import { useTextGenerationExecution } from '@lib/hooks/use-text-generation-execution';
import { useWorkflowExecution } from '@lib/hooks/use-workflow-execution';
import {
  type TaskExecutionReservation,
  getConversationExecutions,
  getExecutionById,
  reserveTaskExecution,
  updateExecutionStatus,
} from '@lib/services/client/app-executions-api';
import { useAppListStore } from '@lib/stores/app-list-store';
import { moveTaskDraft, taskDraftKey } from '@lib/stores/chat-draft-session';
import { useChatInputStore } from '@lib/stores/chat-input-store';
import { useWorkflowExecutionStore } from '@lib/stores/workflow-execution-store';
import type { AppExecution, ExecutionType } from '@lib/types/database';
import { cn } from '@lib/utils';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useTranslations } from 'next-intl';

import {
  hasDetailedTaskResult,
  mergeTaskExecutions,
  taskInputText,
  taskOutputText,
} from './projection';
import { TaskActions } from './task-actions';
import { TaskProcess } from './task-process';

interface TaskChatProps {
  instanceId?: string;
  appId?: string;
  conversationId?: string | null;
  executionId?: string | null;
  taskType: ExecutionType;
}

export function TaskChat(props: TaskChatProps) {
  const [adopted, setAdopted] = useState<{
    actorId: string;
    appId: string;
    id: string;
  } | null>(null);
  const [route, setRoute] = useState<{
    actorId: string;
    appId: string;
    conversationId: string | null;
    generation: number;
  } | null>(null);
  const { session, loading } = useAuthSession();
  const sessionId = useChatInputStore(state =>
    state.actorId === session?.user.id
      ? (state.actorSessionId ?? undefined)
      : undefined
  );
  const apps = useAppListStore(state => state.apps);
  const fetchApps = useAppListStore(state => state.fetchApps);
  const t = useTranslations('taskChat');
  useEffect(() => {
    if (session && apps.length === 0) void fetchApps();
  }, [session, apps.length, fetchApps]);
  if (loading && !session) return <p role="status">{t('loading')}</p>;
  if (!session) return <a href="/login">{t('loginRequired')}</a>;
  const app = apps.find(item =>
    props.appId
      ? item.id === props.appId
      : item.instance_id === props.instanceId
  );
  if (!app) return <p role="status">{t('unavailable')}</p>;
  if (props.executionId)
    return (
      <TaskExecutionEntry
        key={JSON.stringify([
          session.user.id,
          app.id,
          props.taskType,
          props.executionId,
        ])}
        executionId={props.executionId}
        actorId={session.user.id}
        appId={app.id}
        instanceId={app.instance_id}
        appName={app.display_name || app.instance_id}
        taskType={props.taskType}
        sessionId={sessionId}
        executionEnabled={
          app.config?.app_metadata?.dify_apptype === props.taskType
        }
      />
    );
  const nextId = props.conversationId ?? null;
  if (
    route?.actorId !== session.user.id ||
    route.appId !== app.id ||
    route.conversationId !== nextId
  ) {
    const adopting =
      route?.actorId === session.user.id &&
      route.appId === app.id &&
      route.conversationId === null &&
      adopted?.actorId === session.user.id &&
      adopted.appId === app.id &&
      adopted.id === nextId;
    setRoute({
      actorId: session.user.id,
      appId: app.id,
      conversationId: nextId,
      generation: (route?.generation ?? 0) + (adopting ? 0 : 1),
    });
    if (!adopting && adopted) setAdopted(null);
  }
  const common = {
    ...props,
    appId: app.id,
    appName: app.display_name || app.instance_id,
    instanceId: app.instance_id,
    actorId: session.user.id,
    sessionId,
    executionEnabled: app.config?.app_metadata?.dify_apptype === props.taskType,
    onReserved: (id: string) => {
      if (!props.conversationId)
        setAdopted({ actorId: session.user.id, appId: app.id, id });
    },
  };
  return (
    <TaskChatRunner
      key={JSON.stringify([session.user.id, app.id, route?.generation])}
      {...common}
    />
  );
}

function TaskChatRunner(props: ResolvedProps) {
  return props.taskType === 'workflow' ? (
    <WorkflowTaskChat {...props} />
  ) : (
    <CompletionTaskChat {...props} />
  );
}

type ResolvedProps = TaskChatProps & {
  appId: string;
  appName: string;
  instanceId: string;
  actorId: string;
  sessionId?: string;
  executionEnabled: boolean;
  onReserved: (id: string) => void;
  focusedExecution?: AppExecution;
};
type TaskRunner = {
  isExecuting: boolean;
  currentExecution: AppExecution | null;
  error: string | null;
  generatedText?: string;
  stop?: () => void;
  execute: (
    inputs: Record<string, unknown>,
    reservation?: TaskExecutionReservation
  ) => Promise<boolean>;
};

function WorkflowTaskChat(props: ResolvedProps) {
  const execution = useWorkflowExecution(props.instanceId, true);
  return (
    <TaskChatSession
      {...props}
      runner={{
        ...execution,
        execute: execution.executeWorkflow,
        stop: execution.canStop ? execution.stopWorkflowExecution : undefined,
      }}
    />
  );
}

function CompletionTaskChat(props: ResolvedProps) {
  const execution = useTextGenerationExecution(props.instanceId, true);
  return (
    <TaskChatSession
      {...props}
      runner={{
        ...execution,
        execute: execution.executeTextGeneration,
        stop: execution.stopTextGeneration,
      }}
    />
  );
}

function TaskChatSession({
  appId,
  appName,
  instanceId,
  conversationId: initialConversationId,
  focusedExecution,
  actorId,
  sessionId,
  executionEnabled,
  onReserved,
  runner,
}: ResolvedProps & { runner: TaskRunner }) {
  const t = useTranslations('taskChat');
  const { widthClass, paddingClass } = useChatWidth();
  const [conversationId, setConversationId] = useState(
    initialConversationId ?? null
  );
  const draftKey = taskDraftKey(actorId, sessionId, appId, conversationId);
  const [executions, setExecutions] = useState<AppExecution[]>(
    focusedExecution ? [focusedExecution] : []
  );
  const [focusPending, setFocusPending] = useState(Boolean(focusedExecution));
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(Boolean(initialConversationId));
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [activeExecutionId, setActiveExecutionId] = useState<string | null>(
    null
  );
  const [result, setResult] = useState<AppExecution | null>(null);
  const readingArea = useRef<HTMLDivElement>(null);
  const reading = useReadingPosition({
    scope: readingPositionScope(
      focusedExecution ? null : actorId,
      conversationId,
      'execution'
    ),
    ready: !loading && !loadFailed,
    area: readingArea,
    load: async boundary => {
      const result = await getConversationExecutions(conversationId!, boundary);
      if (!result.success) throw result.error;
      if (!result.data.readingWindow) throw new Error('Missing history window');
      return {
        data: result.data.executions,
        readingWindow: result.data.readingWindow,
      };
    },
    merge: mergeTaskExecutions,
  });
  const presentedExecutions = reading.page ?? executions;
  const process = useRunProcessSelection(
    JSON.stringify([actorId, sessionId, appId]),
    id => presentedExecutions.some(execution => execution.id === id)
  );
  const form = useRef<WorkflowInputFormRef>(null);
  const mounted = useRef(false);
  const request = useRef(0);
  const submission = useRef<{ id: string; signature: string } | null>(null);
  const nodes = useWorkflowExecutionStore(state => state.nodes);
  const scroll = useFollowChatOutput({
    scope: conversationId,
    messages: executions,
    activity: nodes,
    streamedText: runner.generatedText,
    paused: focusPending || reading.paused,
    followLatest: !focusedExecution,
    providedRef: readingArea,
  });
  useEffect(() => {
    if (loading || !focusPending || !focusedExecution) return;
    const row = Array.from(
      scroll.ref.current?.querySelectorAll<HTMLElement>(
        '[data-execution-id]'
      ) ?? []
    ).find(element => element.dataset.executionId === focusedExecution.id);
    if (row && scroll.ref.current) {
      const area = scroll.ref.current;
      area.scrollTop +=
        row.getBoundingClientRect().top - area.getBoundingClientRect().top;
    }
    setFocusPending(false);
  }, [focusPending, focusedExecution, loading, scroll.ref]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current += 1;
    };
  }, []);
  const load = useCallback(
    async (older?: string) => {
      if (!conversationId) return;
      const version = ++request.current;
      setLoading(true);
      try {
        const response = await getConversationExecutions(conversationId, older);
        if (!mounted.current || version !== request.current) return;
        if (!response.success) throw response.error;
        setExecutions(previous =>
          mergeTaskExecutions(previous, response.data.executions)
        );
        setCursor(response.data.nextCursor);
        setHasMore(response.data.hasMore);
        setLoadFailed(false);
      } catch {
        if (mounted.current && version === request.current) setLoadFailed(true);
      } finally {
        if (mounted.current && version === request.current) setLoading(false);
      }
    },
    [conversationId]
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const current = runner.currentExecution;
    if (
      current?.conversation_id === conversationId &&
      current?.user_id === actorId
    )
      setExecutions(previous => mergeTaskExecutions(previous, [current]));
  }, [runner.currentExecution, conversationId, actorId]);
  const busy = submitting || runner.isExecuting;
  const observedExecutionId = !busy
    ? executions.find(
        execution =>
          (execution.metadata?.workflow_recovery === true ||
            execution.workflow_dispatch === 'submitting') &&
          ['pending', 'running'].includes(execution.status)
      )?.id
    : undefined;
  useEffect(() => {
    if (!observedExecutionId || !conversationId) return;
    let active = true;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    const observe = async () => {
      const response = await getExecutionById(observedExecutionId);
      if (!active) return;
      if (
        !response.success ||
        !response.data ||
        response.data.conversation_id !== conversationId ||
        response.data.user_id !== actorId ||
        response.data.service_instance_id !== appId
      ) {
        setExecutions(previous =>
          previous.filter(item => item.id !== observedExecutionId)
        );
        setLoadFailed(true);
        return;
      }
      const record = response.data;
      setExecutions(previous => mergeTaskExecutions(previous, [record]));
      if (['pending', 'running'].includes(record.status) && ++attempts < 125)
        timer = setTimeout(() => void observe(), 5000);
    };
    timer = setTimeout(() => void observe(), 1500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [actorId, appId, conversationId, observedExecutionId]);
  const unresolved =
    !busy &&
    executions.some(execution =>
      ['pending', 'running'].includes(execution.status)
    );
  const welcome =
    executionEnabled && !conversationId && executions.length === 0;
  const prepareAgain = async (execution: AppExecution) => {
    if (busy || loadFailed) return;
    if (['pending', 'running'].includes(execution.status)) {
      if (
        execution.metadata?.workflow_recovery === true ||
        execution.workflow_dispatch === 'submitting'
      )
        return;
      const reason =
        execution.workflow_dispatch === 'not_dispatched'
          ? 'TASK_NOT_DISPATCHED'
          : 'CLIENT_TASK_INTERRUPTED';
      const interrupted = await updateExecutionStatus(
        execution.id,
        'stopped',
        reason,
        new Date().toISOString()
      );
      if (!mounted.current) return;
      if (!interrupted.success || !interrupted.data) {
        if (reason === 'TASK_NOT_DISPATCHED') await load();
        if (!mounted.current) return;
        setError(t('historyFailed'));
        return;
      }
      const updates = {
        status: 'stopped' as const,
        workflow_dispatch: null,
        error_message: reason,
        updated_at: new Date().toISOString(),
      };
      setExecutions(previous =>
        mergeTaskExecutions(previous, [{ ...execution, ...updates }])
      );
      if (runner.currentExecution?.id === execution.id)
        useWorkflowExecutionStore.getState().updateCurrentExecution(updates);
    }
    form.current?.restoreInputs?.(execution.inputs);
  };
  const execute = async (inputs: Record<string, unknown>) => {
    if (busy || loadFailed || unresolved || !executionEnabled) return false;
    if (reading.showLatest) reading.returnToLatest();
    const signature = JSON.stringify([conversationId, inputs]);
    if (!submission.current || submission.current.signature !== signature)
      submission.current = { id: crypto.randomUUID(), signature };
    const submissionId = submission.current.id;
    setSubmitting(true);
    setError(null);
    try {
      const reserved = await reserveTaskExecution({
        serviceInstanceId: appId,
        submissionId,
        inputs,
        ...(conversationId ? { conversationId } : {}),
        title: taskInputText(inputs).slice(0, 100) || t('taskTitle'),
      });
      if (!mounted.current) return false;
      if (!reserved.success) throw reserved.error;
      const saved = reserved.data;
      moveTaskDraft(
        draftKey,
        taskDraftKey(actorId, sessionId, appId, saved.conversationId)
      );
      onReserved(saved.conversationId);
      setConversationId(saved.conversationId);
      const url = new URL(window.location.href);
      if (url.pathname.startsWith('/apps/')) {
        url.searchParams.set('conversationId', saved.conversationId);
        window.history.replaceState(
          window.history.state,
          '',
          `${url.pathname}${url.search}`
        );
      }
      setExecutions(previous =>
        mergeTaskExecutions(previous, [saved.execution])
      );
      conversationEvents.emit();
      if (saved.replayed) {
        setError(t('replayed'));
        submission.current = null;
        return false;
      }
      setActiveExecutionId(saved.execution.id);
      const accepted = await runner.execute(inputs, {
        execution: saved.execution,
        submissionId,
      });
      if (!mounted.current) return accepted;
      submission.current = null;
      return accepted;
    } catch {
      if (mounted.current) setError(t('submitFailed'));
      return false;
    } finally {
      if (mounted.current) {
        setSubmitting(false);
        setActiveExecutionId(null);
      }
    }
  };
  return (
    <ChatSessionView
      appLayout
      appTitle={appName}
      jumpToBottom={false}
      filePreview
      showWelcome={welcome}
      scrollProps={{
        ...scroll,
        ...reading.scrollProps,
        onScroll: event => {
          scroll.onScroll(event);
          reading.scrollProps.onScroll(event);
        },
        tabIndex: conversationId ? 0 : undefined,
      }}
      composer={
        <div
          data-task-chat={welcome ? '' : undefined}
          className={cn('mx-auto w-full', widthClass)}
        >
          {(error || runner.error) && (
            <p role="alert" className="mb-2 text-sm text-red-600">
              {error ||
                (runner.error === 'TASK_OUTCOME_UNKNOWN'
                  ? t('unknown')
                  : runner.error)}
            </p>
          )}
          <WorkflowInputForm
            ref={form}
            instanceId={instanceId}
            chat
            draftKey={draftKey}
            showIntroduction={welcome}
            onExecute={execute}
            isExecuting={
              busy || loading || loadFailed || unresolved || !executionEnabled
            }
            onStop={runner.isExecuting ? runner.stop : undefined}
          />
        </div>
      }
      preview={
        result && (
          <ResultViewer
            result={{ outputs: result.outputs }}
            execution={result}
            appId={instanceId}
            onClose={() => setResult(null)}
          />
        )
      }
    >
      <div data-task-chat>
        {!executionEnabled && <p role="alert">{t('unavailable')}</p>}
        <div className={cn('mx-auto w-full py-4', widthClass, paddingClass)}>
          <ReadingControls reading={reading} />
          {!reading.page && hasMore && (
            <button
              disabled={loading}
              onClick={() => {
                if (cursor) void load(cursor);
              }}
              className="mb-4 text-sm underline"
            >
              {t('loadOlder')}
            </button>
          )}
          {loading && <p role="status">{t('loading')}</p>}
          {loadFailed && (
            <p role="alert">
              {t('historyFailed')}{' '}
              <button onClick={() => void load()} className="underline">
                {t('retry')}
              </button>
            </p>
          )}
          {presentedExecutions.map(execution => (
            <TaskExecutionTurn
              key={execution.id}
              execution={execution}
              instanceId={instanceId}
              live={!reading.page && busy && activeExecutionId === execution.id}
              streamedText={runner.generatedText}
              processOpen={process.selected === execution.id}
              onProcessOpen={open => process.setOpen(execution.id, open)}
              processSuspended={Boolean(result)}
              reuseDisabled={Boolean(reading.page) || busy || loadFailed}
              onReuse={() => void prepareAgain(execution)}
              onShowResult={() => setResult(execution)}
            />
          ))}
          <ReadingControls reading={reading} after />
        </div>
      </div>
    </ChatSessionView>
  );
}

function TaskExecutionTurn({
  execution,
  instanceId,
  live = false,
  streamedText,
  processOpen,
  onProcessOpen,
  processSuspended,
  reuseDisabled = false,
  onReuse,
  onShowResult,
}: {
  execution: AppExecution;
  instanceId: string;
  live?: boolean;
  streamedText?: string;
  processOpen?: boolean;
  onProcessOpen?: (open: boolean) => void;
  processSuspended?: boolean;
  reuseDisabled?: boolean;
  onReuse?: () => void;
  onShowResult: () => void;
}) {
  const t = useTranslations('taskChat');
  const pending = ['pending', 'running'].includes(execution.status);
  const managedRunning =
    pending && execution.metadata?.workflow_recovery === true;
  const notDispatched =
    execution.workflow_dispatch === 'not_dispatched' ||
    (execution.status === 'stopped' &&
      execution.error_message === 'TASK_NOT_DISPATCHED');
  const dispatching =
    pending &&
    (execution.workflow_dispatch === 'submitting' || (live && notDispatched));
  const unknown =
    !live &&
    !notDispatched &&
    !dispatching &&
    ((pending && !managedRunning) ||
      ['CLIENT_TASK_INTERRUPTED', 'TASK_OUTCOME_UNKNOWN'].includes(
        execution.error_message ?? ''
      ));
  const output =
    live && streamedText ? streamedText : taskOutputText(execution.outputs);
  return (
    <section
      data-execution-id={execution.id}
      data-reading-id={execution.id}
      className="mb-8 min-w-0"
    >
      <ChatMessage
        role="user"
        id={`task-${execution.id}-input`}
        content={taskInputText(execution.inputs) || t('parameterTask')}
        attachments={extractWorkflowInputAttachments(
          execution.inputs,
          instanceId
        )}
        conversationAppId={instanceId}
      />
      <div className="min-w-0">
        <TaskProcess
          execution={execution}
          live={live}
          open={processOpen}
          onOpenChange={onProcessOpen}
          suspended={processSuspended}
        />
        {output && (
          <ChatMessage
            role="assistant"
            id={`task-${execution.id}-output`}
            content={output}
            isStreaming={live}
            wasManuallyStopped={execution.status === 'stopped'}
          />
        )}
        {unknown && (
          <p role="status" className="text-xs text-stone-500">
            {t('unknown')}
          </p>
        )}
        {(dispatching || (!live && notDispatched)) && (
          <p role="status" className="text-xs text-stone-500">
            {t(dispatching ? 'dispatching' : 'notDispatched')}
          </p>
        )}
        {!live && managedRunning && (
          <p role="status" className="text-xs text-stone-500">
            {t('running')}
          </p>
        )}
        {execution.error_message && !unknown && !notDispatched && (
          <p role="alert" className="mt-2 text-sm text-red-600">
            {execution.error_message === 'WORKFLOW_UPSTREAM_FAILED'
              ? t('failed')
              : execution.error_message === 'WORKFLOW_RESULT_SAVE_FAILED'
                ? t('historyFailed')
                : execution.error_message}
          </p>
        )}
        <div className="mt-2 flex items-center gap-4 text-xs">
          {onReuse &&
            !managedRunning &&
            !dispatching &&
            (pending && !notDispatched ? (
              <button
                type="button"
                disabled={reuseDisabled}
                onClick={onReuse}
                className="underline"
              >
                {t('recoverTask')}
              </button>
            ) : (
              <TaskActions disabled={reuseDisabled} onReuse={onReuse} />
            ))}
          {hasDetailedTaskResult(execution.outputs) && (
            <button onClick={onShowResult} className="underline">
              {t('viewResult')}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function TaskExecutionEntry({
  executionId,
  actorId,
  appId,
  appName,
  instanceId,
  taskType,
  sessionId,
  executionEnabled,
}: Omit<ResolvedProps, 'onReserved'> & { executionId: string }) {
  const t = useTranslations('taskChat');
  const tComposer = useTranslations('pages.chatflow.composer');
  const { widthClass, paddingClass } = useChatWidth();
  const [execution, setExecution] = useState<AppExecution | null>();
  const [retry, setRetry] = useState(0);
  const [showResult, setShowResult] = useState(false);
  useEffect(() => {
    let active = true;
    void getExecutionById(executionId)
      .then(response => {
        if (!active) return;
        const record = response.success ? response.data : null;
        setExecution(
          record &&
            record.id === executionId &&
            record.user_id === actorId &&
            record.service_instance_id === appId &&
            record.execution_type === taskType &&
            record.status !== 'deleted'
            ? record
            : null
        );
      })
      .catch(() => {
        if (active) setExecution(null);
      });
    return () => {
      active = false;
    };
  }, [actorId, appId, executionId, retry, taskType]);
  if (execution?.conversation_id)
    return (
      <TaskChatRunner
        appId={appId}
        actorId={actorId}
        appName={appName}
        instanceId={instanceId}
        sessionId={sessionId}
        taskType={taskType}
        executionEnabled={executionEnabled}
        conversationId={execution.conversation_id}
        focusedExecution={execution}
        onReserved={() => undefined}
      />
    );

  return (
    <ChatSessionView
      appLayout
      appTitle={appName}
      filePreview
      jumpToBottom={false}
      composer={
        execution && executionEnabled ? (
          <div
            className={cn('mx-auto w-full px-4 text-right text-sm', widthClass)}
          >
            <a
              className="underline underline-offset-4"
              href={`/apps/${taskType}/${encodeURIComponent(instanceId)}`}
            >
              {tComposer('newTask')}
            </a>
          </div>
        ) : undefined
      }
      preview={
        execution &&
        showResult && (
          <ResultViewer
            result={{ outputs: execution.outputs }}
            execution={execution}
            appId={instanceId}
            onClose={() => setShowResult(false)}
          />
        )
      }
    >
      <div className={cn('mx-auto w-full py-4', widthClass, paddingClass)}>
        {execution === undefined ? (
          <p role="status">{t('loading')}</p>
        ) : execution ? (
          <TaskExecutionTurn
            execution={execution}
            instanceId={instanceId}
            processSuspended={showResult}
            onShowResult={() => setShowResult(true)}
          />
        ) : (
          <p role="alert">
            {t('historyFailed')}{' '}
            <button
              type="button"
              className="underline"
              onClick={() => {
                setExecution(undefined);
                setRetry(previous => previous + 1);
              }}
            >
              {t('retry')}
            </button>
          </p>
        )}
      </div>
    </ChatSessionView>
  );
}
