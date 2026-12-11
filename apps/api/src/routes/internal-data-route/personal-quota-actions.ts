import type { PoolClient } from 'pg';

import {
  PERSONAL_QUOTA_ACTIONS,
  readPersonalQuotaUsage,
} from '../../lib/personal-agent-quota';
import { runWithPgSystemContext } from '../../lib/pg-context';
import { toErrorResponse, toSuccessResponse } from './helpers';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export async function handlePersonalQuotaAction(
  action: string,
  payload: Record<string, unknown> | undefined,
  client?: PoolClient
) {
  const { get, setDefault, setOverride } = PERSONAL_QUOTA_ACTIONS;
  if (action !== get && action !== setDefault && action !== setOverride)
    return null;
  const { serviceInstanceId, userId, mode, limit } = payload ?? {};
  if (
    typeof serviceInstanceId !== 'string' ||
    !uuid.test(serviceInstanceId) ||
    (userId !== undefined &&
      (typeof userId !== 'string' || !uuid.test(userId))) ||
    (action === setOverride && !userId) ||
    (action === setDefault && userId !== undefined)
  )
    return toErrorResponse('Invalid quota target', 400);

  const operation = async (database: PoolClient) => {
    const {
      rows: [app],
    } = await database.query<{
      personal_quota_limit: number | null;
      started_at: string | null;
    }>(
      `SELECT personal_quota_limit,
       (SELECT started_at::text FROM agent_personal_quota_activation) AS started_at
       FROM service_instances WHERE id=$1::uuid`,
      [serviceInstanceId]
    );
    if (!app) return toErrorResponse('Application not found', 404);
    const actor = typeof userId === 'string' ? userId : null;
    if (actor) {
      const { rowCount } = await database.query(
        'SELECT id FROM profiles WHERE id=$1::uuid',
        [actor]
      );
      if (!rowCount) return toErrorResponse('User not found', 404);
    }
    if (action === get) {
      const usage =
        actor && app.started_at
          ? await readPersonalQuotaUsage(
              database,
              actor,
              serviceInstanceId,
              app.personal_quota_limit
            )
          : null;
      return toSuccessResponse({
        defaultLimit: app.personal_quota_limit,
        startedAt: app.started_at,
        usage,
      });
    }
    if (!app.started_at)
      return toErrorResponse('Personal quota metering is not active', 409);
    if (mode !== 'inherit' && mode !== 'unlimited' && mode !== 'limit')
      return toErrorResponse('Invalid quota mode', 400);
    if (mode === 'inherit' && action !== setOverride)
      return toErrorResponse('Invalid default quota mode', 400);
    if (
      mode === 'limit' &&
      (typeof limit !== 'number' ||
        !Number.isInteger(limit) ||
        limit < 0 ||
        limit > 2147483647)
    )
      return toErrorResponse('Invalid usage quota', 400);
    const quota = mode === 'limit' ? limit : null;
    if (action === setDefault) {
      await database.query(
        'UPDATE service_instances SET personal_quota_limit=$2::integer WHERE id=$1::uuid',
        [serviceInstanceId, quota]
      );
    } else if (mode === 'inherit') {
      await database.query(
        'DELETE FROM agent_personal_quota_overrides WHERE service_instance_id=$1::uuid AND user_id=$2::uuid',
        [serviceInstanceId, actor]
      );
    } else {
      await database.query(
        `INSERT INTO agent_personal_quota_overrides(service_instance_id,user_id,quota_limit)
         VALUES($1::uuid,$2::uuid,$3::integer)
         ON CONFLICT (service_instance_id,user_id) DO UPDATE SET quota_limit=EXCLUDED.quota_limit`,
        [serviceInstanceId, actor, quota]
      );
    }
    return toSuccessResponse(null);
  };

  if (action !== get && !client)
    return toErrorResponse('Audited transaction required', 500);
  return client ? operation(client) : runWithPgSystemContext(operation);
}
