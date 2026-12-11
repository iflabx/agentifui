import type { PoolClient } from 'pg';

export const PERSONAL_QUOTA_ACTIONS = {
  get: 'personalQuota.get',
  setDefault: 'personalQuota.setDefault',
  setOverride: 'personalQuota.setOverride',
} as const;

export async function readPersonalQuotaUsage(
  client: PoolClient,
  userId: string,
  appId: string,
  defaultLimit: number | null
) {
  const { rows } = await client.query<{
    has_override: boolean;
    quota_limit: number | null;
    used: number;
    reserved: number;
  }>(
    `SELECT override.user_id IS NOT NULL AS has_override, override.quota_limit,
      usage.used, usage.reserved
     FROM (
       SELECT count(*) FILTER (WHERE personal_quota_state='counted')::int AS used,
              count(*) FILTER (WHERE personal_quota_state='reserved')::int AS reserved
       FROM agent_submissions WHERE user_id=$1::uuid AND service_instance_id=$2::uuid
         AND personal_quota_state IN ('counted','reserved')
     ) usage LEFT JOIN agent_personal_quota_overrides override
       ON override.user_id=$1::uuid AND override.service_instance_id=$2::uuid`,
    [userId, appId]
  );
  const usage = rows[0];
  const limit = usage.has_override ? usage.quota_limit : defaultLimit;
  return {
    source: usage.has_override ? ('override' as const) : ('default' as const),
    limit,
    used: usage.used,
    reserved: usage.reserved,
    remaining:
      limit === null ? null : Math.max(0, limit - usage.used - usage.reserved),
  };
}
