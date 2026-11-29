'use client';

import { useDifyEditControls } from '@components/chat-input/edit-resend';
import { TypingDots } from '@components/ui/typing-dots';
import { useChatBottomSpacing, useChatWidth } from '@lib/hooks';
import { useChatScrollStore } from '@lib/stores/chat-scroll-store';
import { ChatMessage } from '@lib/stores/chat-store';
import { cn } from '@lib/utils';

import React, { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { MessageSkeleton } from './message-skeleton';
import { useAppChatLayout } from './session/app-chat-layout';
import { ChatMessage as SessionMessage } from './session/chat-message';

/**
 * ChatLoader component props
 * @description Defines the props interface for the ChatLoader component
 */
interface ChatLoaderProps {
  /** List of chat messages */
  messages: ChatMessage[];
  /** Original conversation app context for historical attachment preview */
  conversationAppId?: string | null;
  /** Whether waiting for response */
  isWaitingForResponse?: boolean;
  /** Whether initial loading is in progress */
  isLoadingInitial?: boolean;
  /** Custom CSS class name */
  className?: string;
  renderProcess?: (message: ChatMessage) => ReactNode;
  pauseScroll?: boolean;
  readingHistory?: boolean;
}

/**
 * ChatLoader component
 * @description Responsible for rendering the chat message list, supports streaming updates and auto scroll management
 *
 * @features
 * - Auto scroll to latest message
 * - Supports streaming message updates
 * - Responsive layout
 * - Skeleton loading state
 * - Waiting for response animation
 *
 * @future planned features
 * - Rich text message rendering
 * - Message timestamp display
 * - Message status indicators (sending, delivered, read)
 * - Message actions (like, copy, regenerate)
 * - Support for images, files, and other media messages
 * - Message quoting and reply
 * - Message search and filtering
 */
export const ChatLoader = ({
  messages,
  conversationAppId,
  isWaitingForResponse = false,
  isLoadingInitial = false,
  className,
  renderProcess,
  pauseScroll = false,
  readingHistory = false,
}: ChatLoaderProps) => {
  const appLayout = useAppChatLayout();
  const { widthClass, paddingClass } = useChatWidth();
  const edit = useDifyEditControls();
  const pendingSource = edit?.pending
    ? messages.findIndex(
        message =>
          message.id === edit.pending!.sourceId ||
          message.db_id === edit.pending!.sourceId
      )
    : -1;
  const displayedMessages =
    pendingSource < 0 ? messages : messages.slice(0, pendingSource + 1);
  const { paddingBottomStyle } = useChatBottomSpacing();

  // Ref for the bottom of the message container, used for scroll-to-bottom
  const messagesEndRef = useRef<HTMLDivElement>(null);
  // Ref for the message container, used for scrollToBottom
  const containerRef = useRef<HTMLDivElement>(null);
  // Ref for previous message count, used to detect new messages
  const prevMessagesCountRef = useRef<number>(0);
  // Ref to mark initial load completion
  const initialLoadCompletedRef = useRef<boolean>(false);

  // Chat scroll store methods
  const scrollToBottom = useChatScrollStore(state => state.scrollToBottom);
  const resetScrollState = useChatScrollStore(state => state.resetScrollState);
  const setScrollRef = useChatScrollStore(state => state.setScrollRef);

  // Set scroll container ref
  useEffect(() => {
    if (containerRef.current) {
      setScrollRef({ current: containerRef.current });
    }
  }, [setScrollRef]);

  // On initial load complete
  useEffect(() => {
    if (
      !pauseScroll &&
      !isLoadingInitial &&
      messages.length > 0 &&
      !initialLoadCompletedRef.current
    ) {
      // Mark initial load as completed
      initialLoadCompletedRef.current = true;

      // Use multiple attempts to ensure scroll to bottom
      let child: number | undefined;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const frame = requestAnimationFrame(() => {
        // First try using store method
        resetScrollState();

        // Then directly manipulate DOM to ensure scroll to bottom
        child = requestAnimationFrame(() => {
          if (containerRef.current) {
            containerRef.current.scrollTop = containerRef.current.scrollHeight;

            // Try again after a short delay to ensure scroll to bottom
            timeout = setTimeout(() => {
              if (containerRef.current) {
                containerRef.current.scrollTop =
                  containerRef.current.scrollHeight;
              }
            }, 50);
          }
        });
      });
      return () => {
        cancelAnimationFrame(frame);
        if (child !== undefined) cancelAnimationFrame(child);
        clearTimeout(timeout);
      };
    }
  }, [isLoadingInitial, messages.length, pauseScroll, resetScrollState]);

  // When message count changes
  useEffect(() => {
    // If there are new messages, scroll to bottom
    if (
      !pauseScroll &&
      messages.length > prevMessagesCountRef.current &&
      !edit?.pending &&
      initialLoadCompletedRef.current
    ) {
      // Use smooth scroll effect
      scrollToBottom('smooth');
    }

    // Update previous message count ref
    prevMessagesCountRef.current = messages.length;
  }, [messages.length, scrollToBottom, edit?.pending, pauseScroll]);

  // Ensure scroll to bottom after loading is complete
  useEffect(() => {
    // Listen for loading state changing from true to false
    if (!pauseScroll && !isLoadingInitial && initialLoadCompletedRef.current) {
      let child: number | undefined;
      const frame = requestAnimationFrame(() => {
        resetScrollState();

        // Again, directly manipulate DOM to ensure scroll to bottom
        child = requestAnimationFrame(() => {
          if (containerRef.current) {
            containerRef.current.scrollTop = containerRef.current.scrollHeight;
          }
        });
      });
      return () => {
        cancelAnimationFrame(frame);
        if (child !== undefined) cancelAnimationFrame(child);
      };
    }
  }, [isLoadingInitial, pauseScroll, resetScrollState]);

  return (
    <div className={cn('mx-auto w-full', widthClass, paddingClass, className)}>
      <div
        className={cn('space-y-2 pt-4', appLayout && 'pb-4')}
        style={appLayout ? undefined : paddingBottomStyle}
      >
        {isLoadingInitial ? (
          // Show skeleton loading
          <MessageSkeleton />
        ) : (
          <>
            {displayedMessages.map(msg => (
              <div key={msg.id} data-reading-id={msg.db_id}>
                {!msg.isUser && renderProcess?.(msg)}
                {msg.isUser ? (
                  <SessionMessage
                    role="user"
                    key={msg.id}
                    content={msg.text}
                    attachments={
                      edit?.pending?.sourceId === (msg.db_id || msg.id)
                        ? undefined
                        : msg.attachments
                    }
                    conversationAppId={conversationAppId}
                    id={msg.id}
                    editor={
                      edit?.sourceId === msg.id || edit?.sourceId === msg.db_id
                        ? edit?.editor
                        : undefined
                    }
                    onEdit={
                      !readingHistory && edit && msg.text.trim()
                        ? () =>
                            edit.start({
                              id: msg.db_id || msg.id,
                              text: msg.text,
                              hasAttachments: Boolean(msg.attachments?.length),
                            })
                        : undefined
                    }
                    editDisabled={
                      edit?.disabled || isLoadingInitial || isWaitingForResponse
                    }
                  />
                ) : (
                  <SessionMessage
                    role="assistant"
                    key={msg.id}
                    content={msg.text}
                    isStreaming={msg.isStreaming ?? false}
                    wasManuallyStopped={msg.wasManuallyStopped ?? false}
                    metadata={msg.metadata}
                    id={msg.id}
                    resultFiles={msg.difyResultFiles}
                    resultAppId={conversationAppId ?? undefined}
                  />
                )}
                {msg.isUser && renderProcess?.(msg)}
              </div>
            ))}

            {isWaitingForResponse && (
              <div className="my-2 flex justify-start py-2">
                <TypingDots size="lg" />
              </div>
            )}
          </>
        )}

        {/* This div is used for scroll positioning, always stays at the bottom of the message list */}
        <div ref={messagesEndRef} className="h-0" />
      </div>
    </div>
  );
};
