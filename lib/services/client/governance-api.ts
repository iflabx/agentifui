import { callInternalDataAction } from '@lib/db/internal-data-api';

export interface GovernanceCursor {
  createdAt: string;
  id: string;
}
export interface ManagementAuditEvent {
  id: string;
  operation_id: string;
  request_id: string;
  actor_kind: 'user' | 'maintenance';
  actor_user_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  outcome: 'committed' | 'failed' | 'denied';
  changes: Record<string, unknown>;
  reason_code: string | null;
  created_at: string;
}
export interface TaskOperation {
  task_id: string;
  run_id: string | null;
  owner_id: string;
  app_id: string;
  backend_type: string;
  state: string;
  quota_state: string;
  execution_status: string | null;
  persistence_status: string | null;
  interaction_status: string | null;
  occupies_slot: boolean;
  used_count: number | null;
  usage_quota: number | null;
  reserved_count: number;
  blocking_reason: string | null;
  created_at: string;
  updated_at: string;
}

export const USAGE_STATES = [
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
] as const;

export interface UsageAuditRun {
  id: string;
  kind: 'turn' | 'resume';
  execution: string;
  persistence: string;
  interaction: string | null;
  createdAt: string;
  updatedAt: string;
  occupiesSlot: boolean;
}

export interface UsageAuditEntry {
  id: string;
  kind: 'root' | 'legacy';
  backend_type: 'dify' | 'langchain';
  state: string;
  submission_state: string | null;
  blocking_reason: string | null;
  user_id: string;
  user_name: string | null;
  service_instance_id: string;
  app_name: string | null;
  group_id: string | null;
  group_name: string | null;
  has_group_snapshot: boolean;
  quota_state: string | null;
  group_limit: number | null;
  personal_quota_state: string | null;
  personal_quota_source: 'default' | 'override' | null;
  personal_limit: number | null;
  created_at: string;
  updated_at: string;
  occupies_slot: boolean | null;
  first_accepted_at: string | null;
  cursor_at: string;
  submission_id: string | null;
  runs: UsageAuditRun[];
}

export interface UsageAuditFilters {
  userId?: string;
  appId?: string;
  groupId?: string;
  taskId?: string;
  runId?: string;
  backend?: string;
  state?: string;
  from?: string;
  to?: string;
}

export interface UsageAuditPage {
  entries: UsageAuditEntry[];
  counts: Record<
    'submissions' | 'accepted' | 'runs' | 'groupCounted' | 'personalCounted',
    number
  >;
  hasMore: boolean;
  period: { from: string; to: string };
}

export function getUsageAudit(
  payload: UsageAuditFilters & {
    cursor?: { id: string; at: string; kind: UsageAuditEntry['kind'] };
  } = {}
) {
  return callInternalDataAction<UsageAuditPage>('audit.getUsage', payload);
}

export type UsageDetailSelector =
  { taskId: string; runId?: never } | { runId: string; taskId?: never };

export function getUsageAuditDetail(selector: UsageDetailSelector) {
  return callInternalDataAction<UsageAuditEntry>(
    'audit.getUsageDetail',
    selector
  );
}

export function getManagementAudit(
  payload: {
    operationId?: string;
    action?: string;
    limit?: number;
    cursor?: GovernanceCursor;
  } = {}
) {
  return callInternalDataAction<ManagementAuditEvent[]>(
    'audit.getRecent',
    payload
  );
}

export function getTaskOperations(
  payload: {
    taskId?: string;
    appId?: string;
    state?: string;
    page?: number;
    limit?: number;
  } = {}
) {
  return callInternalDataAction<{
    tasks: TaskOperation[];
    page: number;
    limit: number;
    readOnly: true;
    quotaNote: string;
  }>('tasks.getRecent', payload);
}
