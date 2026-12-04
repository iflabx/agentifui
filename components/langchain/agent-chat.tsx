'use client';

import { AppIntroduction } from '@components/chat-input/app-introduction';
import { useEditResend } from '@components/chat-input/edit-resend';
import { SingleTurnEnd } from '@components/chat-input/single-turn-end';
import { ChatInputView } from '@components/chat-input/view';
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
  processStatus,
  toolProcessItem,
} from '@components/execution-process/adapters';
import { ExecutionProcessDisclosure } from '@components/execution-process/disclosure';
import { useAuthSession } from '@lib/auth/better-auth/react-hooks';
import { formatUiErrorMessage, toUiError } from '@lib/errors/ui-error';
import { localizeChatModerationMessage } from '@lib/hooks/chat-interface/error-utils';
import { useChatWidth } from '@lib/hooks/use-chat-width';
import {
  agentInputFiles,
  agentRunSaved,
  agentRunSettled,
} from '@lib/services/client/langchain-api';
import { syncChatDraftActor } from '@lib/stores/chat-draft-lifecycle';
import { useLangchainDraftStore } from '@lib/stores/langchain-draft-store';
import { cn } from '@lib/utils';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { useTranslations } from 'next-intl';

import { AgentInteractionCard } from './agent-interaction-card';
import { AgentResultCard } from './agent-result-card';
import { agentTimeline, mergeResultRuns } from './state';
import {
  editViewPrefix,
  loadAgentReadingPage,
  useAgentChat,
} from './use-agent-chat';
import { useAgentComposerInput } from './use-agent-composer-input';
import { useAgentInteractions } from './use-agent-interactions';

interface AgentChatProps {
  appId: string;
  conversationId: string | null;
}

export function AgentChat(props: AgentChatProps) {
  const actorEpoch = useLangchainDraftStore(state => state.actorEpoch);
  const { session, loading } = useAuthSession();
  const t = useTranslations('langchain');
  const actorId = session?.user.id ?? null;
  useLayoutEffect(() => {
    if (!loading) syncChatDraftActor(actorId);
  }, [actorId, loading]);
  if (!session)
    return loading ? (
      <p role="status">{t('loading')}</p>
    ) : (
      <a href="/login">{t('loginRequired')}</a>
    );
  return (
    <AgentChatSession
      key={JSON.stringify([session.user.id, props.appId, actorEpoch])}
      {...props}
      actorId={session.user.id}
      authLoading={loading}
    />
  );
}

function AgentChatSession({
  appId,
  conversationId,
  actorId,
  authLoading,
}: AgentChatProps & { actorId: string; authLoading: boolean }) {
  const t = useTranslations('langchain');
  const chat = useAgentChat(appId, conversationId, actorId);
  const readingArea = useRef<HTMLDivElement>(null);
  const readingId =
    !authLoading &&
    (!conversationId || conversationId === chat.view.conversationId)
      ? chat.view.conversationId
      : undefined;
  const reading = useReadingPosition({
    scope: readingPositionScope(actorId, readingId, 'agent'),
    ready: Boolean(readingId) && !chat.historyLoading && !chat.historyFailed,
    area: readingArea,
    load: request => loadAgentReadingPage(appId, readingId!, request),
    merge: (older, newer) => ({
      ...newer,
      messages: Array.from(
        new Map(
          [...older.messages, ...newer.messages].map(message => [
            message.id,
            message,
          ])
        ).values()
      ),
      tools: Array.from(
        new Map(
          [...older.tools, ...newer.tools].map(tool => [
            JSON.stringify([tool.runId, tool.toolCallId]),
            tool,
          ])
        ).values()
      ),
      resultRuns: mergeResultRuns(older.resultRuns, newer.resultRuns ?? []),
    }),
  });
  const editT = useTranslations('components.chat.editResend');
  const [liveResultRunId, setLiveResultRunId] = useState<string>();
  useEffect(() => {
    if (chat.historyLoading || !chat.view.runId) setLiveResultRunId(undefined);
    else if (chat.busy) setLiveResultRunId(chat.view.runId);
  }, [chat.busy, chat.historyLoading, chat.view.runId]);
  const interactions = useAgentInteractions({
    appId,
    conversationId: chat.view.conversationId,
    actorId,
    enabled: chat.humanInput,
    revision: JSON.stringify([
      chat.busy,
      chat.view.runId,
      chat.view.run?.executionStatus,
      chat.view.run?.persistenceStatus,
    ]),
    onUpdated: chat.refresh,
  });
  const moderationT = useTranslations('errors.system.moderation');
  const activeError = chat.error || interactions.responseError;
  const uiError = activeError?.detail
    ? toUiError(activeError, t('requestFailed'), 'agent-generic')
    : null;
  const errorMessage = !activeError
    ? null
    : activeError.detail?.code === 'AGENT_MESSAGE_TOO_LONG'
      ? editT('tooLong')
      : activeError.status === 401
        ? t('loginRequired')
        : [403, 404].includes(activeError.status)
          ? t('unavailable')
          : uiError
            ? localizeChatModerationMessage(uiError, moderationT) ||
              formatUiErrorMessage({
                ...uiError,
                message:
                  activeError.detail?.code === 'AGENT_RESULT_PROFILE_DISABLED'
                    ? t('resultProfilePaused')
                    : uiError.message === uiError.code
                      ? t('requestFailed')
                      : uiError.message,
              })
            : t('requestFailed');
  const { widthClass, paddingClass } = useChatWidth();
  const actorEpoch = useLangchainDraftStore(state =>
    state.actorId === actorId ? state.actorEpoch : null
  );
  const processScope = JSON.stringify([
    actorId,
    actorEpoch,
    appId,
    conversationId,
    chat.draftScope,
  ]);
  const [selection, setSelection] = useState<{
    epoch: number;
    target: string;
    scope: string;
  } | null>(null);
  const lastSelection = useRef(selection);
  const scope =
    selection?.epoch === actorEpoch && selection?.target === chat.draftScope
      ? selection.scope
      : null;
  const draft = useLangchainDraftStore(state =>
    scope ? state.drafts[scope] : undefined
  );
  const content = draft?.text || '';
  const singleTurnFinished =
    chat.singleTask &&
    Boolean(chat.view.conversationId) &&
    !authLoading &&
    !chat.busy &&
    !chat.historyLoading &&
    !chat.historyFailed &&
    !chat.unconfirmed &&
    (!chat.view.run ||
      (agentRunSettled(chat.view.run) &&
        chat.view.run.executionStatus !== 'waiting')) &&
    !(chat.humanInput && interactions.blocked);
  const disabled =
    authLoading ||
    !scope ||
    !chat.ready ||
    (chat.newConversationsEnabled === false && !chat.view.conversationId) ||
    chat.busy ||
    chat.historyLoading ||
    chat.historyFailed ||
    chat.unconfirmed ||
    (chat.humanInput && interactions.blocked) ||
    (chat.singleTask && Boolean(chat.view.conversationId));
  const composerInput = useAgentComposerInput({
    appId,
    backendType: chat.backendType,
    actorId,
    scope,
    enabled: chat.acceptsInputCapabilities === true,
    disabled,
    authLoading,
    content,
    submissionError: chat.error,
  });
  const edit = useEditResend({
    sourceIds: chat.view.messages.map(message => message.id),
    scope:
      scope && chat.view.conversationId
        ? JSON.stringify([
            actorId,
            actorEpoch,
            appId,
            scope,
            chat.view.conversationId,
          ])
        : null,
    blocked: disabled,
    recovery: chat.editRecovery,
    restore: chat.pendingEdit?.editSourceId
      ? {
          sourceId: chat.pendingEdit.editSourceId,
          text: chat.pendingEdit.content,
          submissionId: chat.pendingEdit.submissionId,
        }
      : undefined,
    onSubmit: async (text, source) =>
      (await chat.send(text, undefined, source.id)) ?? false,
  });
  const pendingSource =
    edit.controls.pending &&
    chat.view.messages.find(
      message => message.id === edit.controls.pending!.sourceId
    );
  const presentation =
    !pendingSource && reading.page
      ? reading.page
      : pendingSource
        ? {
            ...editViewPrefix(chat.view, pendingSource.id),
            messages: [
              ...editViewPrefix(chat.view, pendingSource.id).messages,
              pendingSource,
            ],
          }
        : chat.view;
  const run = presentation.run;
  const lastUserIndex = presentation.messages.findLastIndex(
    message => message.role === 'user'
  );
  const runLabel = !run
    ? null
    : run.executionStatus === 'waiting'
      ? 'confirmationWaiting'
      : agentRunSaved(run)
        ? 'saved'
        : run.executionStatus === 'success'
          ? 'saveIncomplete'
          : run.executionStatus === 'interrupted'
            ? 'interrupted'
            : run.executionStatus === 'cancelled'
              ? 'cancelled'
              : ['failed', 'error', 'timeout'].includes(run.executionStatus)
                ? 'failed'
                : run.executionStatus === 'unknown'
                  ? 'unknown'
                  : 'running';
  const renderedResultIds = new Set<string>();
  const timeline = agentTimeline(presentation);
  const processRuns = new Map<string, typeof chat.view.tools>();
  for (const entry of timeline) {
    if (entry.type !== 'tool') continue;
    const key =
      entry.tool.runId || JSON.stringify(['unscoped', entry.tool.toolCallId]);
    processRuns.set(key, [...(processRuns.get(key) || []), entry.tool]);
  }
  const renderedProcessRuns = new Set<string>();
  const process = useRunProcessSelection(processScope, key =>
    processRuns.has(key)
  );
  const renderProcess = (key: string) => {
    const activities = processRuns.get(key);
    if (!activities || renderedProcessRuns.has(key)) return null;
    renderedProcessRuns.add(key);
    const historical =
      chat.historyLoading || !chat.busy || key !== chat.view.runId;
    const state =
      run && (run.id || run.runId) === key ? run.executionStatus : undefined;
    const status =
      state === 'success'
        ? 'completed'
        : state === 'cancelled'
          ? 'stopped'
          : state === 'error' || state === 'timeout'
            ? 'failed'
            : state && state !== 'waiting'
              ? processStatus(state)
              : !historical
                ? 'running'
                : undefined;
    return (
      <ExecutionProcessDisclosure
        key={JSON.stringify([processScope, key])}
        placement="panel"
        open={process.selected === key}
        onOpenChange={open => process.setOpen(key, open)}
        items={activities.map(activity =>
          toolProcessItem(activity, historical)
        )}
        historical={historical}
        status={status}
        unordered={activities.some(activity => activity.order === undefined)}
      />
    );
  };

  useLayoutEffect(() => {
    if (actorEpoch === null || authLoading) return;
    const previous = lastSelection.current;
    if (previous?.epoch === actorEpoch && previous.target === chat.draftScope)
      return;
    const scope = useLangchainDraftStore
      .getState()
      .selectScope(
        appId,
        chat.draftScope.startsWith('new:') && conversationId
          ? conversationId
          : chat.draftScope,
        previous?.epoch === actorEpoch
      );
    if (!scope) return;
    const next = { epoch: actorEpoch, target: chat.draftScope, scope };
    lastSelection.current = next;
    setSelection(next);
  }, [actorEpoch, appId, authLoading, chat.draftScope, conversationId]);

  useLayoutEffect(() => {
    if (scope && chat.draftScope.startsWith('new:') && chat.view.conversationId)
      useLangchainDraftStore
        .getState()
        .bindConversation(scope, appId, chat.view.conversationId);
  }, [scope, appId, chat.draftScope, chat.view.conversationId]);

  const scroll = useFollowChatOutput({
    scope: chat.draftScope,
    messages: chat.view.messages,
    activity: chat.view.tools,
    paused: Boolean(edit.controls.pending) || reading.paused,
    providedRef: readingArea,
  });

  const submit = async () => {
    if (disabled || edit.active || !composerInput.canSubmit) return;
    if (reading.showLatest) reading.returnToLatest();
    const text = composerInput.textDisabled ? '' : content;
    const configured = composerInput.configuredInput();
    const accepted = configured
      ? await chat.send(text, draft, undefined, configured)
      : await chat.send(text, draft);
    if (accepted === true && draft)
      useLangchainDraftStore.getState().consumeSnapshot(draft);
  };

  const showIntroduction =
    chat.ready && !conversationId && !chat.view.conversationId;
  const confirmationUncertain =
    chat.humanInput &&
    (interactions.error ||
      interactions.exhausted ||
      interactions.uncertainId ||
      interactions.processing ||
      interactions.items.some(
        item =>
          ['submitting', 'unknown', 'expired'].includes(item.status) ||
          (item.status === 'pending' && item.expiresAt !== null)
      ));
  const showWelcome =
    showIntroduction &&
    !chat.busy &&
    !chat.historyLoading &&
    timeline.length === 0 &&
    !presentation.resultRuns?.length &&
    !chat.nextCursor &&
    !runLabel &&
    !chat.unconfirmed &&
    !interactions.items.length &&
    !interactions.notDispatched &&
    !confirmationUncertain;
  const notices = (
    <>
      {chat.textOnly && (
        <p role="note" className="mb-3 text-sm text-stone-500">
          {t('textOnlyNote')}
        </p>
      )}
      {chat.newConversationsEnabled === false && !chat.view.conversationId && (
        <p role="status">{t('unavailable')}</p>
      )}
      {errorMessage && (
        <p
          role="alert"
          className="rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
        >
          {errorMessage}
        </p>
      )}
      {chat.resultSingleBatch && (
        <p className="mt-3 text-sm text-stone-500">{t('resultSingleBatch')}</p>
      )}
    </>
  );

  return (
    <ChatSessionView
      appLayout
      appTitle={chat.appName || t('title')}
      jumpToBottom={false}
      filePreview
      showWelcome={showWelcome}
      scrollProps={{
        ...scroll,
        ...reading.scrollProps,
        onScroll: event => {
          scroll.onScroll(event);
          reading.scrollProps.onScroll(event);
        },
        tabIndex: readingId ? 0 : undefined,
        'aria-live': 'polite',
        'aria-busy': chat.busy || chat.historyLoading,
      }}
      composer={
        singleTurnFinished ? (
          <SingleTurnEnd
            href={`/apps/agent-chat/${encodeURIComponent(appId)}`}
            widthClass={widthClass}
          />
        ) : (
          <ChatInputView
            key={chat.draftScope}
            value={content}
            onValueChange={text => {
              if (scope) useLangchainDraftStore.getState().setText(scope, text);
            }}
            onSubmit={submit}
            disabled={disabled || edit.active}
            textDisabled={composerInput.textDisabled}
            canSubmit={composerInput.canSubmit}
            isProcessing={chat.busy}
            placeholder=""
            beforeInput={
              <div className="max-h-[40dvh] overflow-y-auto">
                {showIntroduction && (
                  <AppIntroduction
                    name={chat.appName}
                    description={chat.appDescription}
                  />
                )}
                {showWelcome && notices}
                {composerInput.parameters}
              </div>
            }
            attachmentAction={composerInput.action}
            attachmentPreview={composerInput.preview}
            editNotice={composerInput.notice}
            sendButtonAriaLabel={t('send')}
            widthClass={widthClass}
          />
        )
      }
    >
      <div className={cn('mx-auto w-full py-4', widthClass, paddingClass)}>
        {chat.view.conversationId && (
          <div className="mb-2 flex justify-end">
            <button
              type="button"
              className="text-xs text-stone-500 disabled:opacity-50"
              disabled={
                authLoading ||
                chat.busy ||
                chat.historyLoading ||
                chat.unconfirmed ||
                (chat.humanInput && interactions.blocked)
              }
              onClick={() => {
                if (window.confirm(t('confirmDelete'))) void chat.remove();
              }}
            >
              {t('deleteConversation')}
            </button>
          </div>
        )}
        {chat.historyLoading && <p role="status">{t('loading')}</p>}
        {!showWelcome && notices}
        <ReadingControls reading={reading} />
        {!reading.page && chat.nextCursor && (
          <button
            type="button"
            disabled={chat.loadingMore || chat.busy}
            onClick={() => void chat.loadMore()}
            className="my-2 text-sm underline"
          >
            {t(chat.loadingMore ? 'loading' : 'loadMore')}
          </button>
        )}
        {timeline.map(item => {
          if (item.type === 'tool') {
            return renderProcess(
              item.tool.runId ||
                JSON.stringify(['unscoped', item.tool.toolCallId])
            );
          }
          const { message } = item;
          const index = presentation.messages.indexOf(message);
          const files = agentInputFiles(message);
          const readingAnchor =
            message.sequence_index !== undefined ? message.id : undefined;
          return message.role === 'user' ? (
            <div key={message.id} data-reading-id={readingAnchor}>
              <ChatMessage
                role="user"
                key={message.id}
                id={message.id}
                content={message.content}
                conversationAppId={appId}
                attachments={files.map(file => ({
                  ...file,
                  upload_file_id: file.id,
                  app_id: appId,
                  source: 'agent-input',
                }))}
                onEdit={
                  !reading.page &&
                  chat.view.conversationId &&
                  !chat.singleTask &&
                  !files.length &&
                  message.content.trim()
                    ? () =>
                        edit.controls.start({
                          id: message.id,
                          text: message.content,
                        })
                    : undefined
                }
                editDisabled={edit.controls.disabled}
                editor={
                  edit.controls.sourceId === message.id
                    ? edit.controls.editor
                    : undefined
                }
              />
            </div>
          ) : message.role === 'assistant' && message.content ? (
            <div key={message.id} data-reading-id={readingAnchor}>
              {typeof message.metadata?.backend_run_id === 'string' &&
                renderProcess(message.metadata.backend_run_id)}
              <ChatMessage
                role="assistant"
                id={message.id}
                content={message.content}
                isStreaming={
                  !reading.page &&
                  index > lastUserIndex &&
                  chat.busy &&
                  (!run || ['pending', 'running'].includes(run.executionStatus))
                }
                wasManuallyStopped={false}
              />
              {(() => {
                const runId = message.metadata?.backend_run_id;
                const next = presentation.messages[index + 1];
                if (
                  typeof runId !== 'string' ||
                  (next?.metadata?.backend_run_id === runId &&
                    next.role === 'assistant')
                )
                  return null;
                const results = (presentation.resultRuns ?? []).filter(
                  resultRun => (resultRun.id || resultRun.runId) === runId
                );
                results.forEach(resultRun =>
                  renderedResultIds.add(resultRun.id || resultRun.runId || '')
                );
                return results.map(resultRun => (
                  <AgentResultCard
                    key={`result-${resultRun.id || resultRun.runId}`}
                    appId={appId}
                    run={resultRun}
                    autoQuery={
                      liveResultRunId === (resultRun.id || resultRun.runId)
                    }
                  />
                ));
              })()}
            </div>
          ) : null;
        })}
        {(presentation.resultRuns ?? [])
          .filter(
            resultRun =>
              !renderedResultIds.has(resultRun.id || resultRun.runId || '')
          )
          .map(resultRun => (
            <AgentResultCard
              key={`result-${resultRun.id || resultRun.runId}`}
              appId={appId}
              run={resultRun}
              autoQuery={liveResultRunId === (resultRun.id || resultRun.runId)}
            />
          ))}
        {runLabel && (
          <p role="status" className="text-sm text-stone-500">
            {t(runLabel)}
          </p>
        )}
        <ReadingControls reading={reading} after />
        {!reading.page &&
          interactions.items.map(interaction => (
            <AgentInteractionCard
              key={JSON.stringify([actorId, appId, interaction.id])}
              interaction={interaction}
              disabled={
                authLoading ||
                chat.busy ||
                chat.historyLoading ||
                interactions.loading ||
                interactions.error ||
                Boolean(interactions.submittingId || interactions.uncertainId)
              }
              uncertain={interactions.uncertainId === interaction.id}
              onRespond={interactions.respond}
            />
          ))}
        {interactions.notDispatched && (
          <p
            role="status"
            className="my-3 text-sm text-amber-700 dark:text-amber-300"
          >
            {t('confirmationNotDispatched')}
          </p>
        )}
        {confirmationUncertain && (
          <div className="my-3 text-sm">
            <p role="status">{t('confirmationUnknown')}</p>
            <button
              type="button"
              onClick={interactions.check}
              disabled={interactions.loading}
              className="mt-2 underline disabled:opacity-50"
            >
              {t('retryStatus')}
            </button>
          </div>
        )}
        {chat.unconfirmed && (
          <p className="text-sm text-amber-700 dark:text-amber-300">
            {t('noAutomaticRetry')}
          </p>
        )}
        {chat.unconfirmed && !chat.busy && (
          <div>
            {chat.statusCheckExhausted && (
              <p role="status">{t('statusCheckExhausted')}</p>
            )}
            <button
              type="button"
              onClick={chat.retryStatus}
              className="my-2 text-sm underline"
            >
              {t('retryStatus')}
            </button>
          </div>
        )}
      </div>
    </ChatSessionView>
  );
}
