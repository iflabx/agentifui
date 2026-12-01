import type { FastifyReply, FastifyRequest } from 'fastify';

import { AgentPolicyError } from '../../lib/agent-backends';
import {
  confirmSubmission,
  markSubmissionSubmitting,
  rejectSubmission,
  rejectUnacceptedSubmission,
} from '../../lib/agent-submissions';
import { clearDifyInputCapabilitiesCache } from '../../lib/dify-input-capabilities';
import {
  DifyProxyRequestError,
  fetchWithDifyProxyResilience,
  getDifyProxyCircuitSnapshot,
} from '../../lib/dify-proxy-resilience';
import { observeDifyResponse } from '../../lib/dify-submission-observer';
import { assertDifyUploadStorage } from '../../lib/dify-upload-archive';
import { buildRouteErrorPayload } from '../../lib/route-error';
import {
  buildAppErrorPayload,
  logDifyProxyFailure,
  withAgentErrorEnvelope,
} from './error-handling';
import { archiveDifyUploadResponse } from './file-preview';
import {
  adjustApiPathByAppType,
  bindDifyRequestUser,
  buildScopedUpstreamQuery,
  copyHeaders,
  extractRawQuery,
  inferAgentSource,
  isDifyFilePreviewPath,
  isMediaContentType,
  isObjectRecord,
  isReplyCommitted,
  isValidDifyPath,
  normalizeRequestBody,
  resolveDifyProxyTimeoutMs,
} from './helpers';
import { validateDifyInputUpload } from './input-capabilities';
import {
  acceptDifyMessageEdit,
  sanitizeDifyMessageHistory,
} from './message-edits';
import { projectDifyResultFiles } from './result-files';
import { sendUpstreamStream } from './stream';
import {
  injectTrustedUserContext,
  loadTrustedUserProfile,
  shouldInjectTrustedUserContext,
} from './trusted-user-context';
import type { DifyProxyRequestContext, DifyProxyTargetConfig } from './types';
import {
  claimWorkflowRecovery,
  detachWorkflowResponse,
  workflowRecovery,
} from './workflow-recovery';

async function handleResilienceFailure(input: {
  request: FastifyRequest;
  reply: FastifyReply;
  context: DifyProxyRequestContext;
  targetConfig: DifyProxyTargetConfig;
  slugPath: string;
  agentSource: ReturnType<typeof inferAgentSource>;
  routePath: string;
  resilienceResult: Awaited<
    ReturnType<typeof fetchWithDifyProxyResilience>
  > extends infer T
    ? T
    : never;
}): Promise<void> {
  const { request, reply, context, targetConfig, slugPath, agentSource } =
    input;
  const { resilienceResult } = input;

  if (!resilienceResult.ok && resilienceResult.reason === 'circuit-open') {
    logDifyProxyFailure(request, {
      appId: context.appId,
      routePath: context.routePath,
      slugPath,
      agentSource,
      failureKind: 'circuit-open',
      retryAfterSeconds: resilienceResult.retryAfterSeconds,
      elapsedMs: resilienceResult.elapsedMs,
    });

    const payload = await buildAppErrorPayload({
      request,
      status: 503,
      source: agentSource,
      route: context.routePath,
      method: request.method,
      actorUserId: context.actor.userId,
      code: 'DIFY_CIRCUIT_OPEN',
      message: 'Dify upstream is temporarily unavailable. Please retry later.',
    });

    if (
      typeof resilienceResult.retryAfterSeconds === 'number' &&
      resilienceResult.retryAfterSeconds > 0
    ) {
      reply.header('Retry-After', String(resilienceResult.retryAfterSeconds));
    }
    reply.status(503).send(payload);
    return;
  }

  if (!resilienceResult.ok && resilienceResult.reason === 'timeout') {
    logDifyProxyFailure(request, {
      appId: context.appId,
      routePath: context.routePath,
      slugPath,
      agentSource,
      failureKind: 'timeout',
      elapsedMs: resilienceResult.elapsedMs,
    });

    const payload = await buildAppErrorPayload({
      request,
      status: 504,
      source: agentSource,
      route: context.routePath,
      method: request.method,
      actorUserId: context.actor.userId,
      code: 'DIFY_UPSTREAM_TIMEOUT',
      message: 'Dify upstream request timed out.',
    });
    reply.status(504).send(payload);
    return;
  }

  if (!resilienceResult.ok && resilienceResult.reason === 'client-abort') {
    logDifyProxyFailure(request, {
      appId: context.appId,
      routePath: context.routePath,
      slugPath,
      agentSource,
      failureKind: 'client-abort',
      elapsedMs: resilienceResult.elapsedMs,
    });
    reply.status(499).send();
    return;
  }

  if (!resilienceResult.ok) {
    logDifyProxyFailure(request, {
      appId: context.appId,
      routePath: context.routePath,
      slugPath,
      agentSource,
      failureKind: 'network-error',
      elapsedMs: resilienceResult.elapsedMs,
      error: resilienceResult.error,
    });

    throw (
      resilienceResult.error ||
      new Error(
        `Failed to connect to Dify upstream for '${context.appId}' via '${targetConfig.difyApiUrl}'`
      )
    );
  }
}

async function sendUpstreamResponse(input: {
  request: FastifyRequest;
  reply: FastifyReply;
  context: DifyProxyRequestContext;
  targetConfig: DifyProxyTargetConfig;
  slugPath: string;
  target: URL;
  targetUrl: string;
  upstream: Response;
  upstreamRequestStartedAt: number;
  resilienceElapsedMs: number;
  loadHistoryPage?: (firstId: string) => Promise<unknown>;
}): Promise<void> {
  const {
    request,
    reply,
    context,
    target,
    upstream,
    upstreamRequestStartedAt,
    resilienceElapsedMs,
    slugPath,
  } = input;
  const agentSource = inferAgentSource(slugPath);
  const responseHeaderElapsedMs = Date.now() - upstreamRequestStartedAt;

  request.log.info(
    {
      appId: context.appId,
      route: context.routePath,
      slugPath,
      method: request.method,
      agentSource,
      targetHost: target.host,
      targetOrigin: target.origin,
      targetPath: target.pathname,
      upstreamStatus: upstream.status,
      upstreamContentType: upstream.headers.get('content-type') || '',
      responseHeaderElapsedMs,
      resilienceElapsedMs,
    },
    '[FastifyDifyProxy] upstream response headers received'
  );

  if (upstream.status === 204) {
    copyHeaders(reply, upstream.headers, key => {
      return !['content-length', 'content-type', 'transfer-encoding'].includes(
        key
      );
    });
    reply.status(204).send();
    return;
  }

  const responseContentType = (
    upstream.headers.get('content-type') || ''
  ).toLowerCase();

  if (upstream.ok && request.method === 'GET' && slugPath === 'messages') {
    let history: unknown;
    try {
      history = await upstream.json();
    } catch {
      throw new AgentPolicyError(503, 'DIFY_HISTORY_UNAVAILABLE');
    }
    const externalId = target.searchParams.get('conversation_id');
    if (!externalId)
      throw new AgentPolicyError(400, 'DIFY_HISTORY_CONVERSATION_REQUIRED');
    const visible = await sanitizeDifyMessageHistory(
      history,
      externalId,
      context,
      input.targetConfig,
      input.loadHistoryPage,
      target.searchParams.get('first_id') ?? undefined
    );
    reply
      .type('application/json')
      .status(upstream.status)
      .send(projectDifyResultFiles(visible, input.targetConfig));
    return;
  }

  const mediaType = responseContentType.split(';')[0].trim();
  if (
    [
      'text/html',
      'application/xhtml+xml',
      'image/svg+xml',
      'text/xml',
      'application/xml',
    ].includes(mediaType)
  ) {
    const downloadHeaders = {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="upstream-document"',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    };
    for (const [key, value] of Object.entries(downloadHeaders)) {
      reply.raw.setHeader(key, value);
    }
    if (!upstream.body) {
      reply.status(upstream.status).send();
      return;
    }
    await sendUpstreamStream(request, reply, upstream, {
      appId: context.appId,
      routePath: context.routePath,
      slugPath,
      streamKind: 'media',
      requestStartedAt: upstreamRequestStartedAt,
      responseHeaderElapsedMs,
      targetHost: target.host,
      targetOrigin: target.origin,
      allow: () => false,
      defaultHeaders: downloadHeaders,
    });
    return;
  }

  const successfulFilePreview = upstream.ok && isDifyFilePreviewPath(slugPath);

  if (
    upstream.body &&
    !successfulFilePreview &&
    responseContentType.includes('text/event-stream')
  ) {
    await sendUpstreamStream(request, reply, upstream, {
      appId: context.appId,
      routePath: context.routePath,
      slugPath,
      streamKind: 'sse',
      requestStartedAt: upstreamRequestStartedAt,
      responseHeaderElapsedMs,
      targetHost: target.host,
      targetOrigin: target.origin,
      allow: key => {
        return key === 'content-type' || key === 'cache-control';
      },
      defaultHeaders: {
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
    return;
  }

  if (
    upstream.body &&
    (successfulFilePreview || isMediaContentType(responseContentType))
  ) {
    await sendUpstreamStream(request, reply, upstream, {
      appId: context.appId,
      routePath: context.routePath,
      slugPath,
      streamKind: 'media',
      requestStartedAt: upstreamRequestStartedAt,
      responseHeaderElapsedMs,
      targetHost: target.host,
      targetOrigin: target.origin,
      allow: key => {
        return (
          key.startsWith('content-') ||
          key === 'accept-ranges' ||
          key === 'vary'
        );
      },
      defaultHeaders: {
        'Content-Type': 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
      },
    });
    return;
  }

  const responseData = await upstream.text();

  try {
    const jsonData = JSON.parse(responseData);
    if (!upstream.ok) {
      logDifyProxyFailure(request, {
        appId: context.appId,
        routePath: context.routePath,
        slugPath,
        agentSource,
        failureKind: 'upstream-json-error',
        upstreamStatus: upstream.status,
        upstreamContentType: responseContentType,
        upstreamErrorCode:
          typeof jsonData?.code === 'string' ? jsonData.code : null,
        responseBody: responseData,
      });
    }
    const normalizedPayload = await withAgentErrorEnvelope(jsonData, {
      source: agentSource,
      status: upstream.status,
      locale: context.requestLocale,
      requestId: request.id,
      route: context.routePath,
      method: request.method,
      actorUserId: context.actor.userId,
    });
    reply
      .type('application/json')
      .status(upstream.status)
      .send(normalizedPayload);
    return;
  } catch {
    if (upstream.ok) {
      reply
        .header('X-Content-Type-Options', 'nosniff')
        .type('text/plain; charset=utf-8')
        .status(upstream.status)
        .send(responseData);
      return;
    }

    logDifyProxyFailure(request, {
      appId: context.appId,
      routePath: context.routePath,
      slugPath,
      agentSource,
      failureKind: 'upstream-text-error',
      upstreamStatus: upstream.status,
      upstreamContentType: responseContentType,
      responseBody: responseData,
    });

    const normalizedPayload = await withAgentErrorEnvelope(responseData, {
      source: agentSource,
      status: upstream.status,
      locale: context.requestLocale,
      requestId: request.id,
      route: context.routePath,
      method: request.method,
      actorUserId: context.actor.userId,
    });
    reply
      .type('application/json')
      .status(upstream.status)
      .send(normalizedPayload);
  }
}

export async function dispatchDifyUpstreamRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  context: DifyProxyRequestContext,
  targetConfig: DifyProxyTargetConfig
): Promise<void> {
  const slugPath = adjustApiPathByAppType(context.slug, targetConfig.appType);
  if (!isValidDifyPath(slugPath.split('/'))) {
    reply.status(400).send(
      buildRouteErrorPayload({
        request,
        statusCode: 400,
        code: 'DIFY_PROXY_PATH_INVALID',
        userMessage: 'Invalid Dify request path',
      })
    );
    return;
  }
  const agentSource = inferAgentSource(slugPath);
  const rawQuery = extractRawQuery(request.raw.url);
  const scopedQuery = buildScopedUpstreamQuery({
    rawQuery,
    slugPath,
    actorUserId: context.actor.userId,
  });
  const targetUrl = `${targetConfig.difyApiUrl.replace(/\/+$/, '')}/${slugPath}${scopedQuery}`;
  const target = new URL(targetUrl);
  const upstreamRequestStartedAt = Date.now();
  const proxyTimeoutMs = resolveDifyProxyTimeoutMs();
  const circuitKey = `${context.appId}:${targetConfig.difyApiUrl}`;

  request.log.info(
    {
      appId: context.appId,
      route: context.routePath,
      slugPath,
      method: request.method,
      agentSource,
      targetHost: target.host,
      targetOrigin: target.origin,
      targetPath: target.pathname,
      queryPresent: scopedQuery.length > 0,
      proxyTimeoutMs,
      circuit: getDifyProxyCircuitSnapshot(circuitKey),
    },
    '[FastifyDifyProxy] dispatch upstream request'
  );

  const upstreamHeaders = new Headers();
  const originalContentType =
    typeof request.headers['content-type'] === 'string'
      ? request.headers['content-type']
      : undefined;
  const acceptHeader =
    typeof request.headers.accept === 'string'
      ? request.headers.accept
      : undefined;

  if (originalContentType) {
    upstreamHeaders.set('Content-Type', originalContentType);
  }
  if (acceptHeader) {
    upstreamHeaders.set('Accept', acceptHeader);
  }
  upstreamHeaders.set('Authorization', `Bearer ${targetConfig.difyApiKey}`);

  const actualMethod = targetConfig.tempConfigUsed ? 'GET' : request.method;
  let upstreamPayload = targetConfig.rawBody;
  if (targetConfig.messageEdit && isObjectRecord(upstreamPayload)) {
    const {
      editSourceId: _source,
      editMessageId: _message,
      ...body
    } = upstreamPayload;
    upstreamPayload = {
      ...body,
      query: targetConfig.messageEdit.upstreamContent,
    };
  }

  if (actualMethod !== 'GET' && actualMethod !== 'HEAD') {
    try {
      upstreamPayload = await bindDifyRequestUser(
        upstreamPayload,
        originalContentType,
        context.actor.userId
      );
    } catch {
      reply.status(400).send(
        buildRouteErrorPayload({
          request,
          statusCode: 400,
          code: 'DIFY_PROXY_BODY_INVALID',
          userMessage: 'Invalid Dify request body',
        })
      );
      return;
    }
  }

  if (shouldInjectTrustedUserContext(actualMethod, slugPath)) {
    if (
      !isObjectRecord(upstreamPayload) ||
      upstreamPayload instanceof FormData
    ) {
      reply.status(400).send(
        buildRouteErrorPayload({
          request,
          statusCode: 400,
          code: 'DIFY_PROXY_GENERATION_BODY_INVALID',
          userMessage: 'Generation requires a JSON object',
        })
      );
      return;
    }
    let trustedProfile = null;

    try {
      trustedProfile = await loadTrustedUserProfile(context.actor.userId);
    } catch (error) {
      request.log.warn(
        {
          appId: context.appId,
          route: context.routePath,
          slugPath,
          actorUserId: context.actor.userId,
          err: error,
        },
        '[FastifyDifyProxy] trusted user profile lookup failed, falling back to minimal actor context'
      );
    }

    upstreamPayload = injectTrustedUserContext(
      upstreamPayload,
      context.actor,
      trustedProfile
    );
  }

  if (upstreamPayload instanceof FormData) {
    if (slugPath === 'files/upload' && !targetConfig.tempConfigUsed)
      await validateDifyInputUpload(upstreamPayload, targetConfig);
    upstreamHeaders.delete('Content-Type');
  } else if (actualMethod !== 'GET' && actualMethod !== 'HEAD') {
    upstreamHeaders.set('Content-Type', 'application/json');
  }

  const finalBody =
    actualMethod === 'GET' || actualMethod === 'HEAD'
      ? null
      : normalizeRequestBody(upstreamPayload);

  if (
    finalBody &&
    typeof finalBody === 'string' &&
    !upstreamHeaders.has('Content-Type')
  ) {
    upstreamHeaders.set('Content-Type', 'application/json');
  }

  const downstream = new AbortController();
  const recoveryRequested =
    targetConfig.rootTaskId &&
    process.env.DIFY_BACKGROUND_WORKFLOW_APP_ID &&
    targetConfig.serviceInstanceId ===
      process.env.DIFY_BACKGROUND_WORKFLOW_APP_ID &&
    actualMethod === 'POST' &&
    slugPath === 'workflows/run' &&
    request.headers['x-agentifui-workflow-recovery'] === '1' &&
    isObjectRecord(targetConfig.rawBody) &&
    targetConfig.rawBody.response_mode === 'streaming';
  let recovery: ReturnType<typeof workflowRecovery> | undefined;
  let finalizationDelegated = false;
  const logRecoveryFailure = () =>
    request.log.error(
      { requestId: request.id },
      'Workflow recovery persistence failed'
    );
  if (
    actualMethod === 'POST' &&
    slugPath === 'files/upload' &&
    targetConfig.appType?.trim().toLowerCase() === 'workflow'
  ) {
    try {
      assertDifyUploadStorage();
    } catch {
      throw new AgentPolicyError(503, 'DIFY_UPLOAD_STORAGE_UNAVAILABLE');
    }
  }
  const abortDownstream = () => downstream.abort();
  const onResponseClose = () => {
    if (!reply.raw.writableEnded) abortDownstream();
  };
  request.raw.once('aborted', abortDownstream);
  reply.raw.once('close', onResponseClose);
  if (request.raw.aborted || reply.raw.destroyed) abortDownstream();

  let dispatched = false;
  let claimed = false;
  let editAccepted = false;
  let editMessageBound = false;
  try {
    const resilienceResult = await fetchWithDifyProxyResilience({
      circuitKey,
      requestSignal: recoveryRequested
        ? AbortSignal.timeout(600_000)
        : downstream.signal,
      execute: async signal => {
        if (targetConfig.rootTaskId)
          await markSubmissionSubmitting(targetConfig.rootTaskId);
        claimed = true;
        if (signal.aborted && targetConfig.rootTaskId)
          await rejectUnacceptedSubmission(
            targetConfig.rootTaskId,
            'AGENT_NOT_DISPATCHED'
          );
        signal.throwIfAborted();
        if (recoveryRequested && targetConfig.rootTaskId) {
          const execution = await claimWorkflowRecovery(
            targetConfig.rootTaskId
          );
          if (!execution)
            throw new AgentPolicyError(
              409,
              'AGENT_WORKFLOW_RESERVATION_REQUIRED'
            );
          recovery = workflowRecovery(execution);
          reply.header('x-agentifui-workflow-recovery', '1');
        }
        dispatched = true;
        const requestInit: RequestInit = {
          method: actualMethod,
          headers: upstreamHeaders,
          redirect: 'manual',
          cache: 'no-store',
          signal,
        };
        if (finalBody) {
          requestInit.body = finalBody;
        }
        return fetch(targetUrl, requestInit);
      },
    });

    if (!resilienceResult.ok) {
      await recovery?.ended().catch(logRecoveryFailure);
      if (targetConfig.rootTaskId) {
        if (dispatched)
          await confirmSubmission(targetConfig.rootTaskId, 'unknown');
        else if (claimed)
          await rejectUnacceptedSubmission(
            targetConfig.rootTaskId,
            'AGENT_NOT_DISPATCHED'
          );
        else
          await rejectSubmission(
            targetConfig.rootTaskId,
            'AGENT_NOT_DISPATCHED'
          );
      }
      await handleResilienceFailure({
        request,
        reply,
        context,
        targetConfig,
        slugPath,
        agentSource,
        routePath: context.routePath,
        resilienceResult,
      });
      if (reply.sent || reply.raw.headersSent) {
        return;
      }
    }

    if (!resilienceResult.ok) {
      return;
    }

    if (
      resilienceResult.response.ok &&
      actualMethod === 'POST' &&
      slugPath === 'files/upload' &&
      upstreamPayload instanceof FormData
    ) {
      resilienceResult.response = await archiveDifyUploadResponse(
        resilienceResult.response,
        upstreamPayload,
        context,
        targetConfig
      );
    }

    const nativeRefusal =
      !resilienceResult.response.ok &&
      [400, 401, 403, 404, 405, 413, 415, 422].includes(
        resilienceResult.response.status
      );
    if (
      nativeRefusal &&
      actualMethod === 'POST' &&
      (slugPath === 'files/upload' || targetConfig.rootTaskId)
    )
      clearDifyInputCapabilitiesCache();
    if (nativeRefusal && targetConfig.rootTaskId)
      await rejectUnacceptedSubmission(targetConfig.rootTaskId);
    if (nativeRefusal) await recovery?.refused().catch(logRecoveryFailure);
    let persistenceFailed = false;
    const observed =
      targetConfig.rootTaskId && !nativeRefusal
        ? observeDifyResponse(
            resilienceResult.response,
            targetConfig.rootTaskId,
            slugPath,
            targetConfig.messageEdit
              ? async event => {
                  const hasMessageId =
                    typeof event.message_id === 'string' && !!event.message_id;
                  if (editAccepted && (!hasMessageId || editMessageBound))
                    return;
                  await acceptDifyMessageEdit(targetConfig.messageEdit!, event);
                  editAccepted = true;
                  if (hasMessageId) editMessageBound = true;
                }
              : undefined,
            recovery
              ? async event => {
                  try {
                    await recovery!.event(event);
                  } catch {
                    persistenceFailed = true;
                    logRecoveryFailure();
                  }
                }
              : undefined
          )
        : resilienceResult.response;
    finalizationDelegated = Boolean(
      recovery && !nativeRefusal && observed.body
    );
    const response = finalizationDelegated
      ? detachWorkflowResponse(
          observed,
          () =>
            persistenceFailed ? recovery!.saveFailed() : recovery!.ended(),
          logRecoveryFailure
        )
      : observed;
    if (!finalizationDelegated && !nativeRefusal)
      await recovery?.ended().catch(logRecoveryFailure);
    if (recovery && (reply.raw.destroyed || request.raw.aborted)) {
      await response.body?.cancel().catch(() => undefined);
      return;
    }
    await sendUpstreamResponse({
      request,
      reply,
      context,
      targetConfig,
      slugPath,
      target,
      targetUrl,
      upstream: response,
      upstreamRequestStartedAt,
      resilienceElapsedMs: resilienceResult.elapsedMs,
      loadHistoryPage: async firstId => {
        const pageUrl = new URL(target);
        pageUrl.searchParams.set('first_id', firstId);
        const page = await fetchWithDifyProxyResilience({
          circuitKey,
          requestSignal: downstream.signal,
          execute: signal =>
            fetch(pageUrl, {
              method: 'GET',
              headers: upstreamHeaders,
              redirect: 'manual',
              cache: 'no-store',
              signal,
            }),
        });
        if (!page.ok || !page.response.ok)
          throw new AgentPolicyError(503, 'DIFY_HISTORY_UNAVAILABLE');
        try {
          return await page.response.json();
        } catch {
          throw new AgentPolicyError(503, 'DIFY_HISTORY_UNAVAILABLE');
        }
      },
    });
    if (targetConfig.rootTaskId && !finalizationDelegated)
      await confirmSubmission(targetConfig.rootTaskId, 'unknown');
  } catch (error) {
    if (!finalizationDelegated)
      await recovery?.ended().catch(logRecoveryFailure);
    if (targetConfig.rootTaskId && dispatched && !finalizationDelegated)
      await confirmSubmission(targetConfig.rootTaskId, 'unknown').catch(
        () => undefined
      );
    if (targetConfig.rootTaskId && !dispatched) {
      if (claimed)
        await rejectUnacceptedSubmission(
          targetConfig.rootTaskId,
          'AGENT_NOT_DISPATCHED'
        ).catch(() => undefined);
      else
        await rejectSubmission(
          targetConfig.rootTaskId,
          'AGENT_NOT_DISPATCHED'
        ).catch(() => undefined);
    }
    if (error instanceof AgentPolicyError) throw error;
    if (
      error instanceof DifyProxyRequestError &&
      error.reason !== 'network-error' &&
      !isReplyCommitted(reply)
    ) {
      await handleResilienceFailure({
        request,
        reply,
        context,
        targetConfig,
        slugPath,
        agentSource,
        routePath: context.routePath,
        resilienceResult: {
          ok: false,
          reason: error.reason,
          error,
          elapsedMs: Date.now() - upstreamRequestStartedAt,
          circuitStatus: getDifyProxyCircuitSnapshot(circuitKey).status,
        },
      });
      return;
    }
    logDifyProxyFailure(request, {
      appId: context.appId,
      routePath: context.routePath,
      slugPath,
      agentSource,
      failureKind: 'request-failed',
      level: 'error',
      error,
    });

    if (isReplyCommitted(reply)) {
      request.log.warn(
        {
          requestId: request.id,
          appId: context.appId,
          route: context.routePath,
          slugPath,
        },
        '[FastifyDifyProxy] reply already committed, skip fallback error payload'
      );
      return;
    }

    const payload = await withAgentErrorEnvelope(
      {
        code: 'DIFY_PROXY_UPSTREAM_ERROR',
        error: `Failed to connect or process response from Dify service for app '${context.appId}'`,
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      {
        source: 'agent-generic',
        status: 502,
        locale: context.requestLocale,
        requestId: request.id,
        route: context.routePath,
        method: request.method,
        actorUserId: context.actor.userId,
      }
    );

    reply.status(502).send(payload);
  } finally {
    request.raw.removeListener('aborted', abortDownstream);
    reply.raw.removeListener('close', onResponseClose);
  }
}
