'use client';

import { Button } from '@components/ui/button';
import { Input } from '@components/ui/input';
import {
  USAGE_STATES,
  getManagementAudit,
  getUsageAudit,
  getUsageAuditDetail,
} from '@lib/services/client/governance-api';
import type {
  ManagementAuditEvent,
  UsageAuditEntry,
  UsageAuditFilters,
  UsageAuditPage,
} from '@lib/services/client/governance-api';
import { cn } from '@lib/utils';
import {
  AlertTriangle,
  ChevronRight,
  Clock3,
  Loader2,
  Search,
  SlidersHorizontal,
} from 'lucide-react';

import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';

const idFields = ['userId', 'groupId', 'appId', 'runId'] as const;
const dateFields = ['from', 'to'] as const;
const metrics = [
  'accepted',
  'submissions',
  'runs',
  'groupCounted',
  'personalCounted',
] as const;
const panelClass =
  'rounded-lg border border-stone-200 bg-white dark:border-stone-700 dark:bg-stone-900';
const mutedClass = 'text-stone-600 dark:text-stone-400';
const fieldClass =
  'h-9 w-full min-w-0 rounded-md border border-stone-300 bg-white px-2 text-sm text-stone-900 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100';
const primaryButtonClass =
  'bg-stone-700 text-white hover:bg-stone-800 dark:bg-stone-700 dark:hover:bg-stone-600';
const outlineButtonClass =
  'border-stone-300 bg-white text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200 dark:hover:bg-stone-800';
const listColumnsClass =
  'grid grid-cols-2 items-center gap-x-3 gap-y-1 px-4 py-3 lg:grid-cols-[1.15fr_1.5fr_1.2fr_0.75fr_1fr]';
const listHeaderClass =
  'bg-stone-50 text-xs font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-300';

function readField(data: FormData, key: string) {
  return String(data.get(key) ?? '').trim() || undefined;
}

function utcDate(value: string | undefined) {
  return value ? new Date(`${value}Z`).toISOString() : undefined;
}

function readQuotaChange(event: ManagementAuditEvent) {
  const group = event.action === 'groups.setGroupAppPermission';
  if (
    event.outcome !== 'committed' ||
    (!group &&
      event.action !== 'personalQuota.setDefault' &&
      event.action !== 'personalQuota.setOverride')
  )
    return null;

  function read(snapshot: unknown) {
    if (!Array.isArray(snapshot) || snapshot.length > 1) return undefined;
    if (snapshot.length === 0) return 'notRecorded';
    const row: unknown = snapshot[0];
    if (!row || typeof row !== 'object' || Array.isArray(row)) return undefined;
    const data = row as Record<string, unknown>;
    const limit = group ? data.usage_quota : data.quota_limit;
    if (limit === null) {
      if (group || data.mode === 'unlimited') return 'unlimited';
      if (
        data.mode === 'inherit' &&
        event.action === 'personalQuota.setOverride'
      )
        return 'inherit';
    }
    if (
      typeof limit === 'number' &&
      Number.isSafeInteger(limit) &&
      limit >= 0 &&
      (group || data.mode === 'limit')
    )
      return limit;
    return undefined;
  }

  const before = read(event.changes?.before);
  const after = read(event.changes?.after);
  return before !== undefined &&
    after !== undefined &&
    after !== 'notRecorded' &&
    before !== after
    ? { before, after }
    : null;
}

function AuditStatus({ state, label }: { state: string; label: string }) {
  return (
    <span
      className={cn(
        'inline-block max-w-full rounded-full px-2 py-0.5 text-xs font-medium break-words',
        ['error', 'failed', 'rejected', 'denied'].includes(state)
          ? 'bg-red-50 text-red-800 dark:bg-red-950/50 dark:text-red-200'
          : state === 'unknown'
            ? 'bg-amber-50 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200'
            : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-200'
      )}
    >
      {label}
    </span>
  );
}

function AuditFeedback({
  kind,
  children,
}: {
  kind: 'loading' | 'empty' | 'error';
  children: ReactNode;
}) {
  const Icon =
    kind === 'loading' ? Loader2 : kind === 'error' ? AlertTriangle : Clock3;
  return (
    <p
      role={kind === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2 px-4 py-5 text-sm',
        kind === 'error' ? 'text-red-700 dark:text-red-300' : mutedClass
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          'mt-0.5 size-4 shrink-0',
          kind === 'loading' && 'animate-spin'
        )}
      />
      {children}
    </p>
  );
}

function Definition({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className={cn('text-xs', mutedClass)}>{label}</dt>
      <dd className="mt-0.5 wrap-anywhere">{children}</dd>
    </div>
  );
}

function UsageRow({
  entry: initialEntry,
  selectedRun,
}: {
  entry: UsageAuditEntry;
  selectedRun?: string;
}) {
  const t = useTranslations('governance.usageAudit');
  const format = useFormatter();
  const [freshEntry, setFreshEntry] = useState<UsageAuditEntry>();
  const entry = freshEntry ?? initialEntry;
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const date = (value: string | null) =>
    value
      ? format.dateTime(new Date(value), {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: 'UTC',
        })
      : t('notRecorded');
  const group =
    entry.group_name ||
    entry.group_id ||
    (entry.quota_state === 'exempt' ? t('values.exempt') : t('notRecorded'));
  const limit = (value: number | null) =>
    value === null ? t('values.unlimited') : format.number(value);
  const value = (status: string | null) =>
    status && t.has(`values.${status}`)
      ? t(`values.${status}`)
      : t('notRecorded');
  const detailValue = (status: string | null) =>
    status && t.has(`detail.${status}`) ? t(`detail.${status}`) : value(status);
  const slot = (held: boolean | null) =>
    held === null ? t('notRecorded') : t(held ? 'detail.held' : 'detail.free');

  async function refresh() {
    setRefreshing(true);
    setRefreshError(false);
    const response = await getUsageAuditDetail(
      entry.kind === 'root' ? { taskId: entry.id } : { runId: entry.id }
    );
    if (response.success) setFreshEntry(response.data);
    else setRefreshError(true);
    setRefreshing(false);
  }

  return (
    <li className="border-t border-stone-200 dark:border-stone-800">
      <details className="group" open={selectedRun ? true : undefined}>
        <summary
          className={cn(
            listColumnsClass,
            'cursor-pointer list-none text-sm hover:bg-stone-50 focus-visible:outline-2 focus-visible:-outline-offset-2 dark:hover:bg-stone-800/60 [&::-webkit-details-marker]:hidden'
          )}
        >
          <span className={cn('order-3 lg:order-none', mutedClass)}>
            {date(entry.created_at)}
          </span>
          <span className="order-1 flex min-w-0 items-center gap-1 font-medium lg:order-none">
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-stone-500 group-open:rotate-90"
            />
            <span className="wrap-anywhere">
              {entry.app_name || entry.service_instance_id}
            </span>
          </span>
          <span className="order-2 min-w-0 wrap-anywhere lg:order-none">
            {entry.user_name || entry.user_id}
          </span>
          <span
            className={cn(
              'order-4 text-xs lg:order-none lg:text-sm',
              mutedClass
            )}
          >
            {entry.backend_type === 'dify' ? 'Dify' : 'LangChain'}
          </span>
          <span className="order-5 min-w-0 lg:order-none">
            <AuditStatus state={entry.state} label={value(entry.state)} />
          </span>
        </summary>
        <div className="space-y-4 border-t border-stone-200 bg-stone-50/70 px-4 py-4 text-sm dark:border-stone-800 dark:bg-stone-800/30">
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Definition
              label={t(entry.kind === 'root' ? 'rootId' : 'legacyRun')}
            >
              {entry.id}
            </Definition>
            {entry.submission_id && (
              <Definition label={t('submissionId')}>
                {entry.submission_id}
              </Definition>
            )}
            <Definition label={t('userId')}>{entry.user_id}</Definition>
            <Definition label={t('appId')}>
              {entry.service_instance_id}
            </Definition>
            <Definition label={t('groupId')}>
              {group}
              {entry.group_name && entry.group_id ? ` · ${entry.group_id}` : ''}
            </Definition>
            <Definition label={t('registeredAt')}>
              {date(entry.created_at)}
            </Definition>
            <Definition label={t('acceptedAt')}>
              {date(entry.first_accepted_at)}
            </Definition>
            <Definition label={t('detail.submission')}>
              {value(entry.submission_state)}
            </Definition>
            {entry.blocking_reason &&
              t.has(`blocking.${entry.blocking_reason}`) && (
                <Definition label={t('blocking.label')}>
                  {t(`blocking.${entry.blocking_reason}`)}
                </Definition>
              )}
            <Definition label={t('detail.updatedAt')}>
              {date(entry.updated_at)}
            </Definition>
            {entry.runs.length === 0 && (
              <Definition label={t('detail.slot')}>
                {slot(entry.occupies_slot)}
              </Definition>
            )}
            <Definition label={t('groupQuota')}>
              {value(entry.quota_state)} ·{' '}
              {entry.has_group_snapshot
                ? limit(entry.group_limit)
                : t('notRecorded')}
            </Definition>
            <Definition label={t('personalQuota')}>
              {entry.personal_quota_source
                ? `${value(entry.personal_quota_state)} · ${value(entry.personal_quota_source)} · ${limit(entry.personal_limit)}`
                : t('notRecorded')}
            </Definition>
          </dl>
          {entry.runs.length > 0 && (
            <ul
              className="divide-y divide-stone-200 border-t border-stone-200 dark:divide-stone-700 dark:border-stone-700"
              aria-label={t('runs')}
            >
              {entry.runs.map(run => (
                <li
                  key={run.id}
                  aria-current={run.id === selectedRun ? 'true' : undefined}
                  className={
                    run.id === selectedRun
                      ? 'rounded-md bg-stone-200/80 px-3 py-2 dark:bg-stone-700'
                      : 'py-2'
                  }
                >
                  <span className="font-mono text-xs break-all">{run.id}</span>
                  <p className={mutedClass}>
                    {value(run.kind)} · {date(run.createdAt)}
                  </p>
                  <dl className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Definition label={t('detail.execution')}>
                      {value(run.execution)}
                    </Definition>
                    <Definition label={t('detail.persistence')}>
                      {detailValue(run.persistence)}
                    </Definition>
                    <Definition label={t('detail.interaction')}>
                      {detailValue(run.interaction)}
                    </Definition>
                    <Definition label={t('detail.slot')}>
                      {slot(run.occupiesSlot)}
                    </Definition>
                    <Definition label={t('detail.updatedAt')}>
                      {date(run.updatedAt)}
                    </Definition>
                  </dl>
                  {run.execution === 'unknown' ||
                  run.interaction === 'unknown' ? (
                    <p className="text-muted-foreground mt-2">
                      {t('detail.upstreamUnknown')}
                    </p>
                  ) : run.interaction === 'submitting' ? (
                    <p className="text-muted-foreground mt-2">
                      {t('detail.resuming')}
                    </p>
                  ) : run.execution === 'waiting' &&
                    (!run.interaction || run.interaction === 'pending') ? (
                    <p className="text-muted-foreground mt-2">
                      {t('detail.waitingForInput')}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {entry.runs.length === 0 && (
            <p className="text-muted-foreground">
              {t(
                entry.state === 'unknown'
                  ? 'detail.upstreamUnknown'
                  : 'detail.noRun'
              )}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 border-t border-stone-200 pt-3 dark:border-stone-700">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={outlineButtonClass}
              disabled={refreshing}
              onClick={() => void refresh()}
            >
              {t(refreshing ? 'loading' : 'detail.refresh')}
            </Button>
            <Link href="/admin/errors" className="underline underline-offset-4">
              {t('detail.errorList')}
            </Link>
            <Link
              href="/admin/realtime"
              className="underline underline-offset-4"
            >
              {t('detail.platformRealtime')}
            </Link>
          </div>
          <p className="text-muted-foreground">{t('detail.noErrorLink')}</p>
          {refreshError && (
            <p role="alert" className="text-red-700 dark:text-red-300">
              {t('error')}
            </p>
          )}
        </div>
      </details>
    </li>
  );
}

function ManagementChanges() {
  const t = useTranslations('governance.usageAudit');
  const personalQuotaT = useTranslations('governance.personalQuota');
  const format = useFormatter();
  const [events, setEvents] = useState<ManagementAuditEvent[]>([]);
  const [operationId, setOperationId] = useState<string>();
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  function quotaChangeLabel(event: ManagementAuditEvent) {
    const change = readQuotaChange(event);
    if (!change) return null;
    const label = (value: string | number) =>
      typeof value === 'number'
        ? format.number(value)
        : value === 'notRecorded'
          ? t('notRecorded')
          : value === 'inherit'
            ? personalQuotaT('inherit')
            : t('values.unlimited');
    return t('quotaChange', {
      before: label(change.before),
      after: label(change.after),
    });
  }

  async function load(id?: string, last?: ManagementAuditEvent) {
    setLoading(true);
    setError(false);
    const result = await getManagementAudit({
      operationId: id,
      limit: 26,
      cursor: last && { createdAt: last.created_at, id: last.id },
    });
    if (result.success) {
      const rows = result.data.slice(0, 25);
      setEvents(current => (last ? [...current, ...rows] : rows));
      setHasMore(result.data.length > 25);
    } else {
      setError(true);
    }
    setLoading(false);
  }

  useEffect(() => {
    let active = true;
    void getManagementAudit({ limit: 26 }).then(result => {
      if (!active) return;
      if (result.success) {
        setEvents(result.data.slice(0, 25));
        setHasMore(result.data.length > 25);
      } else {
        setError(true);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = readField(new FormData(event.currentTarget), 'operationId');
    setOperationId(id);
    setEvents([]);
    setHasMore(false);
    void load(id);
  }

  return (
    <section className={cn(panelClass, 'overflow-hidden')}>
      <form
        onSubmit={submit}
        className="flex flex-wrap items-end gap-2 border-b border-stone-200 p-4 dark:border-stone-700"
      >
        <label className="w-full space-y-1 text-sm sm:max-w-sm">
          <span>{t('operationId')}</span>
          <Input name="operationId" maxLength={36} className={fieldClass} />
        </label>
        <Button type="submit" disabled={loading} className={primaryButtonClass}>
          {t('apply')}
        </Button>
      </form>
      {error && <AuditFeedback kind="error">{t('error')}</AuditFeedback>}
      {!loading && !error && events.length === 0 && (
        <AuditFeedback kind="empty">{t('empty')}</AuditFeedback>
      )}
      {events.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t('changes')}</caption>
            <thead className={listHeaderClass}>
              <tr>
                {(
                  [
                    'date',
                    'action',
                    'state',
                    'actor',
                    'target',
                    'operationId',
                  ] as const
                ).map(key => (
                  <th key={key} scope="col" className="px-4 py-3">
                    {t(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {events.map(event => (
                <tr
                  key={event.id}
                  className="border-t border-stone-200 dark:border-stone-800"
                >
                  <td
                    className={cn(
                      'px-4 py-3 align-top whitespace-nowrap',
                      mutedClass
                    )}
                  >
                    {format.dateTime(new Date(event.created_at), {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      timeZone: 'UTC',
                    })}
                  </td>
                  <td className="min-w-36 px-4 py-3 align-top font-medium wrap-anywhere">
                    {event.action}
                    <div
                      className={cn(
                        'mt-1 text-xs font-normal empty:hidden',
                        mutedClass
                      )}
                    >
                      {quotaChangeLabel(event)}
                    </div>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <AuditStatus
                      state={event.outcome}
                      label={t(`values.${event.outcome}`)}
                    />
                  </td>
                  <td className="min-w-32 px-4 py-3 align-top text-xs wrap-anywhere">
                    {event.actor_user_id || t(`values.${event.actor_kind}`)}
                  </td>
                  <td className="min-w-32 px-4 py-3 align-top text-xs wrap-anywhere">
                    {event.target_type}
                    {event.target_id && (
                      <span className="mt-0.5 block font-mono">
                        {event.target_id}
                      </span>
                    )}
                  </td>
                  <td className="min-w-40 px-4 py-3 align-top font-mono text-xs wrap-anywhere">
                    {event.operation_id}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {loading && <AuditFeedback kind="loading">{t('loading')}</AuditFeedback>}
      {hasMore && (
        <div className="border-t border-stone-200 px-4 py-3 dark:border-stone-700">
          <Button
            variant="outline"
            className={outlineButtonClass}
            disabled={loading}
            onClick={() => void load(operationId, events.at(-1))}
          >
            {t('more')}
          </Button>
        </div>
      )}
    </section>
  );
}

export default function UsageAudit() {
  const t = useTranslations('governance.usageAudit');
  const format = useFormatter();
  const [view, setView] = useState<'usage' | 'changes'>('usage');
  const [filters, setFilters] = useState<UsageAuditFilters>({});
  const [result, setResult] = useState<UsageAuditPage>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [located, setLocated] = useState<{
    entry: UsageAuditEntry;
    runId: string;
  }>();
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState(false);

  async function locateRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const runId = readField(new FormData(event.currentTarget), 'exactRun');
    if (!runId) return;
    setLocating(true);
    setLocated(undefined);
    setLocateError(false);
    const response = await getUsageAuditDetail({ runId });
    if (response.success)
      setLocated({ entry: response.data, runId: runId.toLowerCase() });
    else setLocateError(true);
    setLocating(false);
  }

  async function load(query: UsageAuditFilters, last?: UsageAuditEntry) {
    setLoading(true);
    setError(false);
    const response = await getUsageAudit({
      ...query,
      cursor: last && { id: last.id, at: last.cursor_at, kind: last.kind },
    });
    if (response.success) {
      setResult(current => ({
        ...response.data,
        entries: [
          ...(last ? (current?.entries ?? []) : []),
          ...response.data.entries,
        ],
      }));
    } else {
      setError(true);
    }
    setLoading(false);
  }

  useEffect(() => {
    let active = true;
    void getUsageAudit().then(response => {
      if (!active) return;
      if (response.success) setResult(response.data);
      else setError(true);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const query = {
      userId: readField(data, 'userId'),
      groupId: readField(data, 'groupId'),
      appId: readField(data, 'appId'),
      runId: readField(data, 'runId'),
      from: utcDate(readField(data, 'from')),
      to: utcDate(readField(data, 'to')),
      backend: readField(data, 'backend'),
      state: readField(data, 'state'),
    };
    setFilters(query);
    setResult(undefined);
    void load(query);
  }

  const appliedIdCount = idFields.filter(key => filters[key]).length;

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 text-stone-900 sm:px-6 dark:text-stone-100">
      <header>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className={cn('mt-1 text-sm', mutedClass)}>{t('intro')}</p>
      </header>
      <div
        role="group"
        aria-label={t('title')}
        className="inline-flex max-w-full flex-wrap gap-1 rounded-lg bg-stone-200 p-1 dark:bg-stone-700"
      >
        {(['usage', 'changes'] as const).map(key => (
          <button
            key={key}
            type="button"
            onClick={() => setView(key)}
            aria-pressed={view === key}
            className={cn(
              'rounded-md px-4 py-1.5 text-sm font-medium transition-colors',
              view === key
                ? 'bg-white text-stone-900 shadow-sm dark:bg-stone-500 dark:text-white'
                : 'text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-600'
            )}
          >
            {t(key)}
          </button>
        ))}
      </div>
      <section className="space-y-4" hidden={view !== 'usage'}>
        <div className={panelClass}>
          <form onSubmit={submit} className="space-y-3 p-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {dateFields.map(key => (
                <label key={key} className="min-w-0 space-y-1 text-sm">
                  <span>{t(key)}</span>
                  <Input
                    name={key}
                    type="datetime-local"
                    className={fieldClass}
                  />
                </label>
              ))}
              <label className="space-y-1 text-sm">
                <span>{t('backend')}</span>
                <select name="backend" className={fieldClass}>
                  <option value="">{t('all')}</option>
                  <option value="dify">Dify</option>
                  <option value="langchain">LangChain</option>
                </select>
              </label>
              <label className="space-y-1 text-sm">
                <span>{t('state')}</span>
                <select name="state" className={fieldClass}>
                  <option value="">{t('all')}</option>
                  {USAGE_STATES.map(state => (
                    <option key={state} value={state}>
                      {t(`values.${state}`)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <details className="group">
              <summary
                className={cn(
                  'inline-flex cursor-pointer list-none items-center gap-2 rounded-md py-2 text-sm font-medium [&::-webkit-details-marker]:hidden',
                  mutedClass
                )}
              >
                <SlidersHorizontal aria-hidden="true" className="size-4" />
                {t('advancedFilters')}
                {appliedIdCount > 0
                  ? ` (${format.number(appliedIdCount)})`
                  : ''}
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 group-open:rotate-90"
                />
              </summary>
              <div className="grid gap-3 pt-1 sm:grid-cols-2 xl:grid-cols-4">
                {idFields.map(key => (
                  <label key={key} className="space-y-1 text-sm">
                    <span>{t(key)}</span>
                    <Input name={key} maxLength={36} className={fieldClass} />
                  </label>
                ))}
              </div>
            </details>
            <Button
              type="submit"
              disabled={loading}
              className={primaryButtonClass}
            >
              {t('apply')}
            </Button>
          </form>
          <form
            onSubmit={locateRun}
            className="flex flex-wrap items-end gap-2 border-t border-stone-200 bg-stone-50/80 p-4 dark:border-stone-700 dark:bg-stone-800/40"
          >
            <label className="w-full space-y-1 text-sm sm:max-w-sm">
              <span>{t('detail.exactRun')}</span>
              <Input
                name="exactRun"
                maxLength={36}
                required
                className={fieldClass}
                aria-describedby="audit-run-hint"
              />
            </label>
            <Button
              type="submit"
              variant="outline"
              className={outlineButtonClass}
              disabled={locating}
            >
              <Search aria-hidden="true" className="size-4" />
              {t(locating ? 'loading' : 'detail.locate')}
            </Button>
            {located && (
              <Button
                type="button"
                variant="ghost"
                className={mutedClass}
                onClick={() => setLocated(undefined)}
              >
                {t('detail.clear')}
              </Button>
            )}
            <p
              id="audit-run-hint"
              className={cn('basis-full text-xs', mutedClass)}
            >
              {t('locateHint')}
            </p>
          </form>
          {locateError && (
            <AuditFeedback kind="error">{t('detail.notFound')}</AuditFeedback>
          )}
        </div>
        {located && (
          <div className={cn(panelClass, 'overflow-hidden')}>
            <h2 className="px-4 py-3 text-sm font-medium">
              {t('detail.locate')}
            </h2>
            <ul>
              <UsageRow
                key={located.runId}
                entry={located.entry}
                selectedRun={located.runId}
              />
            </ul>
          </div>
        )}
        {result && (
          <>
            <p className={cn('text-sm', mutedClass)}>
              {t('period', {
                from: format.dateTime(new Date(result.period.from), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'UTC',
                }),
                to: format.dateTime(new Date(result.period.to), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'UTC',
                }),
              })}
            </p>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
              {metrics.map(key => (
                <div key={key} className={cn(panelClass, 'p-4')}>
                  <dt className={cn('text-xs', mutedClass)}>{t(key)}</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums">
                    {format.number(result.counts[key])}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
        <div className={cn(panelClass, 'overflow-hidden')}>
          <h2 className="px-4 py-3 text-sm font-medium">{t('usage')}</h2>
          {result && result.entries.length > 0 && (
            <>
              <div
                aria-hidden="true"
                className={cn(
                  listColumnsClass,
                  listHeaderClass,
                  'hidden border-t border-stone-200 lg:grid dark:border-stone-700'
                )}
              >
                {(
                  ['date', 'application', 'user', 'backend', 'state'] as const
                ).map(key => (
                  <span key={key}>{t(key)}</span>
                ))}
              </div>
              <ul>
                {result.entries.map(entry => (
                  <UsageRow
                    key={`${entry.kind}:${entry.id}:${result.period.to}`}
                    entry={entry}
                    selectedRun={filters.runId?.toLowerCase()}
                  />
                ))}
              </ul>
            </>
          )}
          {result && result.entries.length === 0 && !loading && !error && (
            <AuditFeedback kind="empty">{t('empty')}</AuditFeedback>
          )}
          {loading && (
            <AuditFeedback kind="loading">{t('loading')}</AuditFeedback>
          )}
          {error && <AuditFeedback kind="error">{t('error')}</AuditFeedback>}
          {result?.hasMore && (
            <div className="border-t border-stone-200 px-4 py-3 dark:border-stone-700">
              <Button
                variant="outline"
                className={outlineButtonClass}
                disabled={loading}
                onClick={() =>
                  void load(
                    { ...filters, ...result.period },
                    result.entries.at(-1)
                  )
                }
              >
                {t('more')}
              </Button>
            </div>
          )}
        </div>
      </section>
      {view === 'changes' && <ManagementChanges />}
    </div>
  );
}
