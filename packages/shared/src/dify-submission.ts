const NATIVE_REFUSAL_CODES = new Set([
  'invalid_param',
  'unauthorized',
  'forbidden',
  'not_found',
  'app_unavailable',
  'provider_not_initialize',
  'model_currently_not_support',
]);

export function hasDifySubmissionIdentity(
  event: {
    event?: unknown;
    data?: unknown;
    task_id?: unknown;
    message_id?: unknown;
    workflow_run_id?: unknown;
  },
  blockingWorkflow = false
): boolean {
  const data =
    event.data && typeof event.data === 'object'
      ? (event.data as Record<string, unknown>)
      : {};
  return [
    event.task_id,
    event.message_id,
    event.workflow_run_id,
    event.event === 'workflow_started' ||
    event.event === 'workflow_finished' ||
    blockingWorkflow
      ? data.id
      : undefined,
  ].some(identity => typeof identity === 'string' && identity.length > 0);
}

export function difyNativeRefusalStatus(
  event: { code?: unknown; status?: unknown },
  responseStatus: number,
  hasIdentity: boolean
): number | undefined {
  if (
    hasIdentity ||
    typeof event.code !== 'string' ||
    !NATIVE_REFUSAL_CODES.has(event.code)
  )
    return undefined;
  const status = Number(event.status ?? responseStatus);
  return [400, 401, 403, 404, 413, 415, 422].includes(status)
    ? status
    : undefined;
}
