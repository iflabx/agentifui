'use client';

import { callInternalDataAction } from '@lib/db/internal-data-api';
import { usePermissionManagementStore } from '@lib/stores/permission-management-store';

import { useCallback, useEffect, useState } from 'react';

import { useTranslations } from 'next-intl';

type QuotaMode = 'inherit' | 'unlimited' | 'limit';
type QuotaSummary = {
  defaultLimit: number | null;
  startedAt: string | null;
  usage: {
    source: 'default' | 'override';
    limit: number | null;
    used: number;
    reserved: number;
    remaining: number | null;
  } | null;
};

const fieldClass =
  'max-w-full rounded border border-stone-300 bg-transparent px-2 py-1 dark:border-stone-600';

export function PersonalQuotaEditor({
  appId,
  userId,
}: {
  appId: string;
  userId?: string;
}) {
  const t = useTranslations('governance.personalQuota');
  const [summary, setSummary] = useState<QuotaSummary | null>(null);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<{ mode: QuotaMode; limit: string } | null>(
    null
  );
  const load = useCallback(
    () =>
      callInternalDataAction<QuotaSummary>('personalQuota.get', {
        serviceInstanceId: appId,
        ...(userId ? { userId } : {}),
      }),
    [appId, userId]
  );

  useEffect(() => {
    let active = true;
    void load().then(result => {
      if (!active) return;
      if (result.success) setSummary(result.data);
      else setError(true);
    });
    return () => {
      active = false;
    };
  }, [load]);

  const effectiveLimit = userId ? summary?.usage?.limit : summary?.defaultLimit;
  const mode =
    draft?.mode ??
    (userId && summary?.usage?.source === 'default'
      ? 'inherit'
      : effectiveLimit == null
        ? 'unlimited'
        : 'limit');
  const limit = draft?.limit ?? effectiveLimit?.toString() ?? '';
  const valid =
    mode !== 'limit' || (/^\d+$/.test(limit) && Number(limit) <= 2147483647);
  const save = async () => {
    if (!valid || saving || !summary?.startedAt) return;
    setSaving(true);
    setError(false);
    setSaved(false);
    try {
      const result = await callInternalDataAction(
        userId ? 'personalQuota.setOverride' : 'personalQuota.setDefault',
        {
          serviceInstanceId: appId,
          ...(userId ? { userId } : {}),
          mode,
          ...(mode === 'limit' ? { limit: Number(limit) } : {}),
        }
      );
      if (!result.success) return setError(true);
      const refreshed = await load();
      if (!refreshed.success) return setError(true);
      setSummary(refreshed.data);
      setDraft(null);
      setSaved(true);
    } finally {
      setSaving(false);
    }
  };

  if (!summary)
    return (
      <p role={error ? 'alert' : 'status'}>{t(error ? 'error' : 'loading')}</p>
    );
  if (!summary.startedAt) return <p>{t('inactive')}</p>;
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <label>
          {t('rule')}{' '}
          <select
            className={fieldClass}
            value={mode}
            disabled={saving}
            onChange={event => {
              setSaved(false);
              setDraft({ mode: event.target.value as QuotaMode, limit });
            }}
          >
            {userId && <option value="inherit">{t('inherit')}</option>}
            <option value="unlimited">{t('unlimited')}</option>
            <option value="limit">{t('limited')}</option>
          </select>
        </label>
        {mode === 'limit' && (
          <input
            aria-label={t('limited')}
            className={fieldClass + ' w-28'}
            value={limit}
            type="text"
            inputMode="numeric"
            maxLength={10}
            disabled={saving}
            onChange={event => {
              setSaved(false);
              setDraft({ mode, limit: event.target.value });
            }}
          />
        )}
        <button
          type="button"
          className={fieldClass + ' disabled:opacity-50'}
          disabled={!draft || !valid || saving}
          onClick={() => void save()}
        >
          {t('save')}
        </button>
      </div>
      <p className="text-xs text-stone-500 dark:text-stone-400">
        {t('since', { date: new Date(summary.startedAt).toLocaleDateString() })}
        {' · '}
        {t('help')}
      </p>
      {summary.usage && (
        <p>
          {t('usage', {
            used: summary.usage.used,
            reserved: summary.usage.reserved,
            remaining: summary.usage.remaining ?? t('unlimited'),
          })}
        </p>
      )}
      {saved && <p role="status">{t('saved')}</p>}
      {error && <p role="alert">{t('error')}</p>}
    </div>
  );
}

export function UserPersonalQuota({ userId }: { userId: string }) {
  const t = useTranslations('governance.personalQuota');
  const { apps, loadApps } = usePermissionManagementStore();
  const [open, setOpen] = useState(false);
  const [appId, setAppId] = useState('');
  return (
    <details
      className="rounded border border-stone-200 p-3 dark:border-stone-700"
      onToggle={event => {
        if (event.currentTarget.open && !open) {
          setOpen(true);
          void loadApps();
        }
      }}
    >
      <summary className="cursor-pointer font-medium">
        {t('overrideTitle')}
      </summary>
      {open && (
        <div className="mt-2 space-y-3 text-sm">
          <label>
            {t('chooseApp')}{' '}
            <select
              className={fieldClass}
              value={appId}
              onChange={event => setAppId(event.target.value)}
            >
              <option value="">—</option>
              {apps.map(app => (
                <option key={app.id} value={app.id}>
                  {app.display_name || app.instance_id}
                </option>
              ))}
            </select>
          </label>
          {appId && (
            <PersonalQuotaEditor key={appId} appId={appId} userId={userId} />
          )}
        </div>
      )}
    </details>
  );
}
