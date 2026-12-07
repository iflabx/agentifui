import {
  toErrorResponse,
  toSuccessResponse,
} from '../routes/internal-data-route/helpers';
import { queryRowsWithPgSystemContext } from './pg-context';

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const STATES = new Set([
  'registered',
  'admitted',
  'submitting',
  'accepted',
  'finished',
  'rejected',
  'reserved',
  'running',
  'success',
  'error',
  'interrupted',
  'waiting',
  'unknown',
]);
const DAY = 86400000;
const BLOCKING_CODES = [
  'AGENT_QUOTA_EXCEEDED',
  'AGENT_CONCURRENCY_LIMIT',
  'CONTENT_MODERATION_BLOCKED',
  'CONTENT_MODERATION_UNAVAILABLE',
  'AGENT_NOT_DISPATCHED',
];

function time(value: unknown) {
  return typeof value === 'string' &&
    value.length <= 40 &&
    /^\d{4}-\d{2}-\d{2}T/.test(value) &&
    /(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    ? Date.parse(value)
    : NaN;
}

export async function listUsageAudit(
  payload: Record<string, unknown>,
  actorId: string,
  lookup = false
) {
  const { userId, groupId, appId, backend, state, cursor, taskId, runId } =
    payload;
  for (const value of [userId, groupId, appId, taskId, runId]) {
    if (value !== undefined && (typeof value !== 'string' || !UUID.test(value)))
      return toErrorResponse('Invalid usage audit filter', 400);
  }
  if (lookup && (taskId === undefined) === (runId === undefined))
    return toErrorResponse('Provide one task or run ID', 400);
  if (
    (backend !== undefined && backend !== 'dify' && backend !== 'langchain') ||
    (state !== undefined && (typeof state !== 'string' || !STATES.has(state)))
  )
    return toErrorResponse('Invalid usage audit status or backend', 400);
  const end = payload.to === undefined ? Date.now() : time(payload.to);
  const start = payload.from === undefined ? end - 7 * DAY : time(payload.from);
  if (!(end > start) || end - start > 31 * DAY)
    return toErrorResponse('Invalid usage audit period', 400);
  const after = cursor as
    { id?: unknown; at?: unknown; kind?: unknown } | undefined;
  if (
    after !== undefined &&
    (!after ||
      typeof after.id !== 'string' ||
      !UUID.test(after.id) ||
      !Number.isFinite(time(after.at)) ||
      (after.kind !== 'root' && after.kind !== 'legacy') ||
      payload.from === undefined ||
      payload.to === undefined)
  )
    return toErrorResponse('Invalid usage audit cursor', 400);
  const from = new Date(start).toISOString();
  const to = new Date(end).toISOString();
  const rows = await queryRowsWithPgSystemContext<{
    entries: object[];
    counts: object;
  }>(
    `WITH authorized AS (
      SELECT id FROM profiles WHERE id=$1::uuid AND role='admin' AND status='active'
    ), period_runs AS (
      SELECT r.id,r.root_run_id,r.user_id,r.service_instance_id,r.created_at,r.updated_at,r.execution_status,b.backend_type
      FROM backend_runs r JOIN backend_conversations b ON b.conversation_id=r.conversation_id
      WHERE EXISTS (SELECT 1 FROM authorized)
        AND ($4::uuid IS NULL OR r.user_id=$4) AND ($6::uuid IS NULL OR r.service_instance_id=$6)
        AND ($7::text IS NULL OR b.backend_type=$7)
        AND (CASE WHEN $14::boolean THEN r.id=$10
          ELSE r.created_at >= $2::timestamptz AND r.created_at < $3::timestamptz END)
    ), period_run_counts AS (
      SELECT root_run_id,count(*)::int AS period_run_count FROM period_runs GROUP BY root_run_id
    ), candidate_roots AS (
      SELECT s.*,gap.group_id AS retained_group_id,COALESCE(pr.period_run_count,0) AS period_run_count
      FROM agent_submissions s
      LEFT JOIN period_run_counts pr ON pr.root_run_id=s.run_id
      LEFT JOIN group_app_permissions gap ON gap.id=s.quota_permission_id
      WHERE EXISTS (SELECT 1 FROM authorized)
        AND ($4::uuid IS NULL OR s.user_id=$4) AND ($6::uuid IS NULL OR s.service_instance_id=$6)
        AND ($7::text IS NULL OR s.backend_type=$7) AND ($9::uuid IS NULL OR s.root_task_id=$9)
        AND ($5::uuid IS NULL OR COALESCE(s.quota_group_id_at_admission,gap.group_id)=$5)
        AND ($10::uuid IS NULL OR s.run_id=(SELECT root_run_id FROM backend_runs WHERE id=$10))
        AND ($14 OR (s.created_at >= $2 AND s.created_at < $3)
          OR (s.first_accepted_at >= $2 AND s.first_accepted_at < $3) OR pr.period_run_count>0)
    ), last_runs AS (
      SELECT DISTINCT ON (r.root_run_id) r.root_run_id,r.execution_status
      FROM backend_runs r JOIN candidate_roots s ON s.run_id=r.root_run_id
      ORDER BY r.root_run_id,r.created_at DESC,(r.run_kind='resume') DESC,r.id DESC
    ), selected_roots AS (
      SELECT s.root_task_id AS id, 'root'::text AS kind, s.user_id,s.service_instance_id,
        s.backend_type, COALESCE(last_run.execution_status,s.state) AS state,
        s.state AS submission_state, s.created_at,s.first_accepted_at,s.submission_id,
        COALESCE(s.quota_group_id_at_admission,s.retained_group_id) AS group_id,
        s.quota_state,s.quota_limit_at_admission AS group_limit,
        s.quota_group_id_at_admission IS NOT NULL AS has_group_snapshot,
        s.personal_quota_state,s.personal_quota_source,s.personal_quota_limit_at_admission AS personal_limit,
        s.period_run_count, s.run_id AS run_key, s.updated_at,
        CASE WHEN s.run_id IS NULL AND s.backend_type='dify'
          THEN s.state IN ('admitted','submitting','accepted','unknown') END AS occupies_slot,
        CASE WHEN s.state='rejected' AND s.error_code=ANY($15::text[])
          THEN s.error_code END AS blocking_reason
      FROM candidate_roots s LEFT JOIN last_runs last_run ON last_run.root_run_id=s.run_id
    ), facts AS (
      SELECT * FROM selected_roots
      UNION ALL
      SELECT r.id,'legacy',r.user_id,r.service_instance_id,r.backend_type,r.execution_status,
        NULL::text,r.created_at,NULL::timestamptz,NULL::uuid,NULL::uuid,NULL::text,NULL::int,
        false,NULL::text,NULL::text,NULL::int,1,r.id,r.updated_at,NULL::boolean,NULL::text
      FROM period_runs r WHERE NOT EXISTS (SELECT 1 FROM agent_submissions s WHERE s.run_id=r.root_run_id)
        AND $5::uuid IS NULL AND $9::uuid IS NULL AND ($10::uuid IS NULL OR r.id=$10)
    ), filtered AS (
      SELECT * FROM facts WHERE ($5::uuid IS NULL OR group_id=$5) AND ($8::text IS NULL OR state=$8)
    ), page AS (
      SELECT f.*, si.display_name AS app_name,p.full_name AS user_name,g.name AS group_name
      FROM filtered f LEFT JOIN service_instances si ON si.id=f.service_instance_id
      LEFT JOIN profiles p ON p.id=f.user_id LEFT JOIN groups g ON g.id=f.group_id
      WHERE $11::timestamptz IS NULL OR (f.created_at,f.id,f.kind)<($11,$12::uuid,$13::text)
      ORDER BY f.created_at DESC,f.id DESC,f.kind DESC LIMIT 26
    ), page_runs AS (
      SELECT page.id,page.kind, jsonb_agg(jsonb_build_object(
        'id',r.id,'kind',r.run_kind,'execution',r.execution_status,'persistence',r.persistence_status,
        'interaction',i.status,'createdAt',r.created_at,'updatedAt',r.updated_at,
        'occupiesSlot',r.execution_status IN ('reserved','submitting','running','unknown')
      ) ORDER BY r.created_at,(r.run_kind='resume'),r.id) AS runs
      FROM page
      JOIN backend_runs r ON page.kind='root' AND page.run_key=r.root_run_id
        OR page.kind='legacy' AND page.run_key=r.id
      LEFT JOIN backend_run_interactions i ON i.origin_run_id=r.id
      GROUP BY page.id,page.kind
    )
    SELECT (SELECT COALESCE(jsonb_agg((to_jsonb(page) - 'run_key' -
      CASE WHEN $14 THEN ARRAY['period_run_count']::text[] ELSE ARRAY[]::text[] END) ||
      jsonb_build_object('cursor_at',to_char(page.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'runs',COALESCE(page_runs.runs,'[]'::jsonb))
      ORDER BY page.created_at DESC,page.id DESC,page.kind DESC),'[]'::jsonb)
      FROM page LEFT JOIN page_runs USING (id,kind)) AS entries,
      jsonb_build_object(
        'submissions',count(*) FILTER (WHERE kind='root' AND created_at >= $2 AND created_at < $3),
        'accepted',count(*) FILTER (WHERE first_accepted_at >= $2 AND first_accepted_at < $3),
        'runs',COALESCE(sum(period_run_count),0),
        'groupCounted',count(*) FILTER (WHERE quota_state='counted' AND first_accepted_at >= $2 AND first_accepted_at < $3),
        'personalCounted',count(*) FILTER (WHERE personal_quota_state='counted' AND first_accepted_at >= $2 AND first_accepted_at < $3)
      ) AS counts FROM filtered HAVING EXISTS (SELECT 1 FROM authorized)`,
    [
      actorId,
      from,
      to,
      userId ?? null,
      groupId ?? null,
      appId ?? null,
      backend ?? null,
      state ?? null,
      taskId ?? null,
      runId ?? null,
      after?.at ?? null,
      after?.id ?? null,
      after?.kind ?? null,
      lookup,
      BLOCKING_CODES,
    ],
    { statementTimeoutMs: 7000 }
  );
  if (rows.length === 0) return toErrorResponse('Admin required', 403);
  const { entries, counts } = rows[0];
  if (lookup)
    return entries[0]
      ? toSuccessResponse(entries[0])
      : toErrorResponse('Task or run not found', 404);
  return toSuccessResponse({
    period: { from, to },
    entries: entries.slice(0, 25),
    hasMore: entries.length > 25,
    counts,
  });
}
