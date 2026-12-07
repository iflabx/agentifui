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
const selectClass =
  'border-input bg-background h-9 w-full rounded-md border px-2 text-sm';

function readField(data: FormData, key: string) {
  return String(data.get(key) ?? '').trim() || undefined;
}

function utcDate(value: string | undefined) {
  return value ? new Date(`${value}Z`).toISOString() : undefined;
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
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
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
    <li className="rounded-lg border">
      <details open={selectedRun ? true : undefined}>
        <summary className="cursor-pointer px-4 py-3 text-sm">
          <span className="ml-2 font-medium">
            {entry.app_name || entry.service_instance_id}
          </span>
          <span className="text-muted-foreground ml-2 break-words">
            {entry.user_name || entry.user_id} ·{' '}
            {entry.backend_type === 'dify' ? 'Dify' : 'LangChain'} ·{' '}
            {value(entry.state)} · {date(entry.created_at)}
          </span>
        </summary>
        <div className="space-y-4 border-t px-4 py-3 text-sm">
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
            <ul className="divide-y border-t" aria-label={t('runs')}>
              {entry.runs.map(run => (
                <li
                  key={run.id}
                  aria-current={run.id === selectedRun ? 'true' : undefined}
                  className={
                    run.id === selectedRun
                      ? 'bg-muted rounded-md px-3 py-2'
                      : 'py-2'
                  }
                >
                  <span className="font-mono text-xs break-all">{run.id}</span>
                  <p className="text-muted-foreground">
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
          <div className="flex flex-wrap items-center gap-3 border-t pt-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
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
          {refreshError && <p role="alert">{t('error')}</p>}
        </div>
      </details>
    </li>
  );
}

function ManagementChanges() {
  const t = useTranslations('governance.usageAudit');
  const format = useFormatter();
  const [events, setEvents] = useState<ManagementAuditEvent[]>([]);
  const [operationId, setOperationId] = useState<string>();
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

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
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{t('changes')}</h2>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="w-full space-y-1 text-sm sm:max-w-sm">
          <span>{t('operationId')}</span>
          <Input name="operationId" maxLength={36} />
        </label>
        <Button type="submit" disabled={loading}>
          {t('apply')}
        </Button>
      </form>
      {loading && <p role="status">{t('loading')}</p>}
      {error && <p role="alert">{t('error')}</p>}
      {!loading && !error && events.length === 0 && (
        <p className="text-muted-foreground">{t('empty')}</p>
      )}
      <ul className="divide-y">
        {events.map(event => (
          <li key={event.id} className="space-y-1 py-3 text-sm">
            <p className="font-medium break-words">
              {event.action} · {t(`values.${event.outcome}`)}
            </p>
            <dl className="text-muted-foreground grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <Definition label={t('operationId')}>
                {event.operation_id}
              </Definition>
              <Definition label={t('actor')}>
                {event.actor_user_id || t(`values.${event.actor_kind}`)}
              </Definition>
              <Definition label={t('target')}>
                {event.target_type}
                {event.target_id ? ` · ${event.target_id}` : ''}
              </Definition>
              <Definition label={t('date')}>
                {format.dateTime(new Date(event.created_at), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'UTC',
                })}
              </Definition>
            </dl>
          </li>
        ))}
      </ul>
      {hasMore && (
        <Button
          variant="outline"
          disabled={loading}
          onClick={() => void load(operationId, events.at(-1))}
        >
          {t('more')}
        </Button>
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

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground text-sm">{t('intro')}</p>
      </header>
      <div className="flex flex-wrap gap-2">
        <Button
          variant={view === 'usage' ? 'default' : 'outline'}
          onClick={() => setView('usage')}
          aria-pressed={view === 'usage'}
        >
          {t('usage')}
        </Button>
        <Button
          variant={view === 'changes' ? 'default' : 'outline'}
          onClick={() => setView('changes')}
          aria-pressed={view === 'changes'}
        >
          {t('changes')}
        </Button>
      </div>
      <section className="space-y-4" hidden={view !== 'usage'}>
        <form onSubmit={locateRun} className="flex flex-wrap items-end gap-2">
          <label className="w-full space-y-1 text-sm sm:max-w-sm">
            <span>{t('detail.exactRun')}</span>
            <Input name="exactRun" maxLength={36} required />
          </label>
          <Button type="submit" variant="outline" disabled={locating}>
            {t(locating ? 'loading' : 'detail.locate')}
          </Button>
          {located && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setLocated(undefined)}
            >
              {t('detail.clear')}
            </Button>
          )}
        </form>
        {locateError && <p role="alert">{t('detail.notFound')}</p>}
        {located && (
          <ul>
            <UsageRow
              key={located.runId}
              entry={located.entry}
              selectedRun={located.runId}
            />
          </ul>
        )}
        <form
          onSubmit={submit}
          className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          {idFields.map(key => (
            <label key={key} className="space-y-1 text-sm">
              <span>{t(key)}</span>
              <Input name={key} maxLength={36} />
            </label>
          ))}
          {dateFields.map(key => (
            <label key={key} className="space-y-1 text-sm">
              <span>{t(key)}</span>
              <Input name={key} type="datetime-local" />
            </label>
          ))}
          <label className="space-y-1 text-sm">
            <span>{t('backend')}</span>
            <select name="backend" className={selectClass}>
              <option value="">{t('all')}</option>
              <option value="dify">Dify</option>
              <option value="langchain">LangChain</option>
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>{t('state')}</span>
            <select name="state" className={selectClass}>
              <option value="">{t('all')}</option>
              {USAGE_STATES.map(state => (
                <option key={state} value={state}>
                  {t(`values.${state}`)}
                </option>
              ))}
            </select>
          </label>
          <Button
            className="justify-self-start"
            type="submit"
            disabled={loading}
          >
            {t('apply')}
          </Button>
        </form>
        {result && (
          <>
            <p className="text-muted-foreground text-sm">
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
                <div key={key} className="rounded-lg border p-3">
                  <dt className="text-muted-foreground text-sm">{t(key)}</dt>
                  <dd className="text-xl font-semibold">
                    {format.number(result.counts[key])}
                  </dd>
                </div>
              ))}
            </dl>
            <ul className="space-y-2">
              {result.entries.map(entry => (
                <UsageRow
                  key={`${entry.kind}:${entry.id}:${result.period.to}`}
                  entry={entry}
                  selectedRun={filters.runId?.toLowerCase()}
                />
              ))}
            </ul>
            {result.entries.length === 0 && (
              <p className="text-muted-foreground">{t('empty')}</p>
            )}
            {result.hasMore && (
              <Button
                variant="outline"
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
            )}
          </>
        )}
        {loading && <p role="status">{t('loading')}</p>}
        {error && <p role="alert">{t('error')}</p>}
      </section>
      {view === 'changes' && <ManagementChanges />}
    </div>
  );
}
