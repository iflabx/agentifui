import {
  parseHistoryWindow,
  readHistoryWindow,
} from '../../lib/history-window';
import {
  lockMessageEditConversation,
  stripMessageEditMetadata,
} from '../../lib/message-edits';
import {
  queryRowsWithPgSystemContext,
  runWithPgSystemContext,
} from '../../lib/pg-context';
import { loadConversationOwnedByActor } from './auth';
import {
  buildAssistantPreview,
  parseMessageRole,
  parseMessageStatus,
  parsePositiveInt,
  readObject,
  readString,
  sanitizeMessage,
  toErrorResponse,
  toSuccessResponse,
} from './helpers';
import { getHistoryMatch, searchHistory } from './message-history';
import {
  type ApiActionResponse,
  LOCAL_MESSAGE_ACTIONS,
  type MessageRow,
} from './types';

export async function handleMessageAction(
  action: string,
  payload: Record<string, unknown> | undefined,
  actorUserId: string | undefined
): Promise<ApiActionResponse | null> {
  if (!LOCAL_MESSAGE_ACTIONS.has(action)) {
    return null;
  }

  if (!actorUserId) {
    return toErrorResponse('Unauthorized', 401);
  }

  if (action === 'messages.searchHistory')
    return searchHistory(actorUserId, payload);
  if (action === 'messages.getHistoryMatch')
    return getHistoryMatch(actorUserId, payload);

  if (action === 'messages.getChatflowInitialInputs') {
    const conversationId = readString(payload?.conversationId);
    if (!conversationId) return toErrorResponse('Missing conversationId', 400);
    if (
      !(await loadConversationOwnedByActor(
        conversationId,
        actorUserId,
        'chatflow-inputs'
      ))
    )
      return toErrorResponse('Conversation not found', 404);
    const rows = await queryRowsWithPgSystemContext<{
      inputs: Record<string, unknown>;
    }>(
      `SELECT metadata -> 'chatflow_initial_inputs' AS inputs
       FROM messages
       WHERE conversation_id = $1::uuid AND role = 'user'
         AND jsonb_typeof(metadata -> 'chatflow_initial_inputs') = 'object'
         AND COALESCE(metadata ->> 'edit_pending', 'false') <> 'true'
       ORDER BY created_at ASC, COALESCE(sequence_index, 0) ASC, id ASC
       LIMIT 1`,
      [conversationId]
    );
    return toSuccessResponse(
      rows[0]
        ? Object.fromEntries(
            Object.entries(rows[0].inputs).filter(
              ([, value]) =>
                typeof value === 'string' ||
                typeof value === 'number' ||
                typeof value === 'boolean'
            )
          )
        : null
    );
  }

  if (action === 'messages.getLatest' || action === 'messages.getPage') {
    const conversationId = readString(payload?.conversationId);
    const paginated = action === 'messages.getPage';
    const limit = Math.min(
      parsePositiveInt(payload?.limit, paginated ? 20 : 1000),
      paginated ? 100 : 5000
    );
    const beforeMessageId = paginated
      ? readString(payload?.beforeMessageId)
      : '';
    const boundary = paginated ? parseHistoryWindow(payload ?? {}) : undefined;
    if (
      boundary === null ||
      (boundary && payload?.beforeMessageId !== undefined)
    )
      return toErrorResponse('Invalid history window', 400);
    if (!conversationId) {
      return toErrorResponse('Missing conversationId', 400);
    }
    if (
      paginated &&
      payload?.beforeMessageId !== undefined &&
      !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
        beforeMessageId
      )
    ) {
      return toErrorResponse('Invalid message cursor', 400);
    }

    const owned = await loadConversationOwnedByActor(
      conversationId,
      actorUserId
    );
    if (!owned) {
      return toErrorResponse('Conversation not found', 404);
    }

    const columns = `
          id::text,
          conversation_id::text,
          user_id::text,
          role::text,
          content,
          metadata,
          created_at::text,
          status::text,
          external_id,
          token_count,
          is_synced,
          sequence_index`;
    if (boundary) {
      const page = await readHistoryWindow<MessageRow>({
        boundary,
        limit,
        table: 'messages',
        columns,
        filter: `conversation_id = $1::uuid
          AND COALESCE(metadata->>'edit_hidden', 'false') <> 'true'
          AND COALESCE(metadata->>'edit_pending', 'false') <> 'true'`,
        order: [
          'messages.created_at',
          'COALESCE(messages.sequence_index, 0)',
          'messages.id',
        ],
        read: (sql, id, count) =>
          queryRowsWithPgSystemContext(sql, [conversationId, id, count], {
            statementTimeoutMs: 5000,
          }),
      });
      if (!page.rows.length && boundary.direction === 'anchorId')
        return toErrorResponse('History position not found', 404);
      return toSuccessResponse({
        messages: page.rows.map(sanitizeMessage),
        hasMore: Boolean(page.cursors.older),
        nextCursor: page.cursors.older,
        readingWindow: page.cursors,
      });
    }
    const rows = await queryRowsWithPgSystemContext<MessageRow>(
      `
        SELECT ${columns}
        FROM messages
        WHERE conversation_id = $1::uuid
          AND COALESCE(metadata ->> 'edit_hidden', 'false') <> 'true'
          AND COALESCE(metadata ->> 'edit_pending', 'false') <> 'true'
          AND (
            $3::uuid IS NULL
            OR (created_at, COALESCE(sequence_index, 0), id) < (
              SELECT created_at, COALESCE(sequence_index, 0), id
              FROM messages
              WHERE conversation_id = $1::uuid AND id = $3::uuid
            )
          )
        ORDER BY created_at DESC, COALESCE(sequence_index, 0) DESC, id DESC
        LIMIT $2
      `,
      [conversationId, paginated ? limit + 1 : limit, beforeMessageId || null]
    );

    const hasMore = paginated && rows.length > limit;
    const messages = rows.slice(0, limit).reverse().map(sanitizeMessage);
    return toSuccessResponse(
      paginated
        ? {
            messages,
            hasMore,
            nextCursor: hasMore ? messages[0]?.id : null,
          }
        : messages
    );
  }

  if (action === 'messages.findDuplicate') {
    const conversationId = readString(payload?.conversationId);
    const content = readString(payload?.content);
    const role = parseMessageRole(payload?.role);
    const clientMessageId = readString(payload?.clientMessageId) || null;

    if (!conversationId || !content || !role) {
      return toErrorResponse('Missing required fields', 400);
    }

    const owned = await loadConversationOwnedByActor(
      conversationId,
      actorUserId
    );
    if (!owned) {
      return toErrorResponse('Conversation not found', 404);
    }

    const rows = await queryRowsWithPgSystemContext<MessageRow>(
      `
        SELECT
          id::text,
          conversation_id::text,
          user_id::text,
          role::text,
          content,
          metadata,
          created_at::text,
          status::text,
          external_id,
          token_count,
          is_synced,
          sequence_index
        FROM messages
        WHERE conversation_id = $1::uuid
          AND role = $2::message_role
          AND (
            ($4::text IS NOT NULL AND metadata ->> 'client_message_id' = $4)
            OR ($4::text IS NULL AND content = $3)
          )
        ORDER BY created_at DESC, sequence_index DESC, id DESC
        LIMIT 1
      `,
      [conversationId, role, content, clientMessageId]
    );

    return toSuccessResponse(rows[0] ? sanitizeMessage(rows[0]) : null);
  }

  if (action === 'messages.save') {
    const message =
      payload?.message &&
      typeof payload.message === 'object' &&
      !Array.isArray(payload.message)
        ? (payload.message as Record<string, unknown>)
        : {};

    const conversationId = readString(message.conversation_id);
    const role = parseMessageRole(message.role);
    const content = readString(message.content);

    if (!conversationId || !role || !content) {
      return toErrorResponse('Missing required fields', 400);
    }

    const owned = await loadConversationOwnedByActor(
      conversationId,
      actorUserId,
      'write'
    );
    if (!owned) {
      return toErrorResponse('Conversation not found', 404);
    }

    const statusRaw = message.status;
    const status =
      statusRaw === undefined ? null : parseMessageStatus(statusRaw);
    if (statusRaw !== undefined && !status) {
      return toErrorResponse('Invalid status', 400);
    }

    const metadata = stripMessageEditMetadata(
      message.metadata &&
        typeof message.metadata === 'object' &&
        !Array.isArray(message.metadata)
        ? (message.metadata as Record<string, unknown>)
        : {}
    );

    const sequenceIndex =
      typeof message.sequence_index === 'number' &&
      Number.isFinite(message.sequence_index)
        ? Math.floor(message.sequence_index)
        : role === 'user'
          ? 0
          : 1;

    const result = await runWithPgSystemContext(async client => {
      await lockMessageEditConversation(client, conversationId);
      if (
        !(await loadConversationOwnedByActor(
          conversationId,
          actorUserId,
          'write',
          client
        ))
      )
        return null;
      const clientMessageId =
        typeof metadata.client_message_id === 'string'
          ? metadata.client_message_id
          : '';
      if (clientMessageId) {
        const existing = await client.query<MessageRow>(
          `SELECT * FROM messages WHERE conversation_id = $1::uuid AND role = $2::message_role
             AND metadata ->> 'client_message_id' = $3
             AND NOT EXISTS (SELECT 1 FROM backend_conversations binding WHERE binding.conversation_id = $1::uuid)
             ORDER BY created_at, id LIMIT 1`,
          [conversationId, role, clientMessageId]
        );
        if (existing.rows[0]) {
          const merged = await client.query<MessageRow>(
            `UPDATE messages SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
             WHERE id = $1::uuid RETURNING *`,
            [existing.rows[0].id, JSON.stringify(metadata)]
          );
          return { message: merged.rows[0], inserted: false };
        }
      }
      const inserted = await client.query<MessageRow>(
        `
        INSERT INTO messages (
          conversation_id,
          user_id,
          role,
          content,
          metadata,
          status,
          external_id,
          token_count,
          is_synced,
          sequence_index,
          created_at
        )
        SELECT
          $1::uuid,
          $2::uuid,
          $3::message_role,
          $4,
          $5::jsonb,
          $6::message_status,
          $7,
          $8,
          TRUE,
          $9,
          NOW()
        WHERE NOT EXISTS (
          SELECT 1 FROM backend_conversations binding
          WHERE binding.conversation_id = $1::uuid
        )
        RETURNING
          id::text,
          conversation_id::text,
          user_id::text,
          role::text,
          content,
          metadata,
          created_at::text,
          status::text,
          external_id,
          token_count,
          is_synced,
          sequence_index
      `,
        [
          conversationId,
          role === 'user' ? actorUserId : null,
          role,
          content,
          JSON.stringify(metadata),
          status || 'sent',
          readString(message.external_id) || null,
          typeof message.token_count === 'number' &&
          Number.isFinite(message.token_count)
            ? Math.floor(message.token_count)
            : null,
          sequenceIndex,
        ]
      );
      return { message: inserted.rows[0], inserted: true };
    });

    if (!result) return toErrorResponse('Conversation not found', 404);
    const saved = result.message ? sanitizeMessage(result.message) : null;

    if (result.inserted && saved && role === 'assistant') {
      const preview = buildAssistantPreview(saved.content);
      try {
        await queryRowsWithPgSystemContext(
          `
            UPDATE conversations
            SET
              last_message_preview = $2,
              updated_at = NOW()
            WHERE id = $1::uuid AND status = 'active'
          `,
          [conversationId, preview]
        );
      } catch {
        // Best-effort parity with legacy logic: message save should not fail because preview update failed.
      }
    }
    return toSuccessResponse(saved);
  }

  if (action === 'messages.updateMetadata') {
    const conversationId = readString(payload?.conversationId);
    const messageId = readString(payload?.messageId);
    const metadata = stripMessageEditMetadata(
      readObject(payload?.metadata) || {}
    );

    if (!conversationId || !messageId) {
      return toErrorResponse('Missing required fields', 400);
    }

    const owned = await loadConversationOwnedByActor(
      conversationId,
      actorUserId,
      'write'
    );
    if (!owned) {
      return toErrorResponse('Conversation not found', 404);
    }

    const rows = await queryRowsWithPgSystemContext<MessageRow>(
      `
        UPDATE messages
        SET metadata = $3::jsonb || COALESCE((
          SELECT jsonb_object_agg(entry.key, entry.value)
          FROM jsonb_each(COALESCE(messages.metadata, '{}'::jsonb)) entry
          WHERE left(entry.key, 5) = 'edit_' OR entry.key = 'client_message_id'
        ), '{}'::jsonb)
        WHERE id = $1::uuid
          AND conversation_id = $2::uuid
          AND NOT EXISTS (
            SELECT 1 FROM backend_conversations binding
            WHERE binding.conversation_id = $2::uuid
          )
        RETURNING
          id::text,
          conversation_id::text,
          user_id::text,
          role::text,
          content,
          metadata,
          created_at::text,
          status::text,
          external_id,
          token_count,
          is_synced,
          sequence_index
      `,
      [messageId, conversationId, JSON.stringify(metadata)]
    );

    if (!rows[0]) {
      return toErrorResponse('Message not found', 404);
    }
    return toSuccessResponse(sanitizeMessage(rows[0]));
  }

  if (action === 'messages.createPlaceholder') {
    const conversationId = readString(payload?.conversationId);
    const statusRaw = payload?.status;
    const status =
      statusRaw === undefined ? 'error' : parseMessageStatus(statusRaw);
    const errorMessage = readString(payload?.errorMessage) || null;

    if (!conversationId) {
      return toErrorResponse('Missing conversationId', 400);
    }

    const owned = await loadConversationOwnedByActor(
      conversationId,
      actorUserId,
      'write'
    );
    if (!owned) {
      return toErrorResponse('Conversation not found', 404);
    }

    if (!status) {
      return toErrorResponse('Invalid status', 400);
    }

    const placeholderContent =
      errorMessage || 'Failed to generate assistant message';
    const placeholderMetadata = {
      error: true,
      errorMessage,
    };

    const rows = await queryRowsWithPgSystemContext<MessageRow>(
      `
        INSERT INTO messages (
          conversation_id,
          user_id,
          role,
          content,
          metadata,
          status,
          external_id,
          token_count,
          is_synced,
          sequence_index,
          created_at
        )
        SELECT
          $1::uuid,
          NULL,
          'assistant'::message_role,
          $2,
          $3::jsonb,
          $4::message_status,
          NULL,
          NULL,
          TRUE,
          1,
          NOW()
        WHERE NOT EXISTS (
          SELECT 1 FROM backend_conversations binding
          WHERE binding.conversation_id = $1::uuid
        )
        RETURNING
          id::text,
          conversation_id::text,
          user_id::text,
          role::text,
          content,
          metadata,
          created_at::text,
          status::text,
          external_id,
          token_count,
          is_synced,
          sequence_index
      `,
      [
        conversationId,
        placeholderContent,
        JSON.stringify(placeholderMetadata),
        status,
      ]
    );
    return toSuccessResponse(rows[0] ? sanitizeMessage(rows[0]) : null);
  }

  return null;
}
