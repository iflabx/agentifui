'use client';

import {
  type ReadingPage,
  type ReadingPageRequest,
  readingErrorStatus,
} from '@lib/services/client/reading-window';

import {
  type RefObject,
  type UIEvent,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

type Position = { id: string; offset: number };
type ReadingState<Data> = {
  scope: string | null;
  target?: Position;
  page?: ReadingPage<Data>;
  loading?: boolean;
  retry?: ReadingPageRequest;
};

export const latestReadingFragment = '#latest';

export function readingPositionScope(
  actorId: string | null | undefined,
  conversationId: string | null | undefined,
  kind: 'message' | 'agent' | 'execution'
) {
  return actorId && conversationId
    ? 'agentifui:reading:' + JSON.stringify([actorId, conversationId, kind])
    : null;
}

function storedPosition(scope: string): Position | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(scope) ?? 'null');
    if (
      typeof value?.id === 'string' &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value.id) &&
      Number.isFinite(value.offset) &&
      value.offset >= 0
    )
      return { id: value.id, offset: value.offset };
  } catch {
    return undefined;
  }
}

function writePosition(scope: string, position?: Position) {
  try {
    if (position) localStorage.setItem(scope, JSON.stringify(position));
    else localStorage.removeItem(scope);
  } catch {
    return;
  }
}

function readingRows(area: HTMLElement) {
  return Array.from(area.querySelectorAll<HTMLElement>('[data-reading-id]'));
}

function visiblePosition(area: HTMLElement): Position | undefined {
  const { top, bottom } = area.getBoundingClientRect();
  const row = readingRows(area).find(item => {
    const rect = item.getBoundingClientRect();
    return rect.bottom > top && rect.top < bottom;
  });
  if (row?.dataset.readingId)
    return {
      id: row.dataset.readingId,
      offset: Math.max(0, top - row.getBoundingClientRect().top),
    };
}

export function useReadingPosition<Data>({
  scope,
  ready,
  area,
  load,
  merge,
}: {
  scope: string | null;
  ready: boolean;
  area: RefObject<HTMLDivElement | null>;
  load: (request: ReadingPageRequest) => Promise<ReadingPage<Data>>;
  merge: (older: Data, newer: Data) => Data;
}) {
  const [state, setState] = useState<ReadingState<Data>>({ scope: null });
  const [reading, setReading] = useState(false);
  const current = state.scope === scope ? state : undefined;
  const request = useRef(0);
  const userScrolled = useRef(false);
  const pending = useRef<{ position?: Position } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const frame = useRef<number>(undefined);

  useLayoutEffect(() => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    userScrolled.current = false;
    const target =
      scope && window.location.hash !== latestReadingFragment
        ? storedPosition(scope)
        : undefined;
    setState({ scope, target });
    setReading(Boolean(target));
    if (!scope) return;
    const flush = () => {
      clearTimeout(timer.current);
      if (pending.current) writePosition(scope, pending.current.position);
      pending.current = null;
    };
    window.addEventListener('pagehide', flush);
    return () => {
      request.current += 1;
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      flush();
      window.removeEventListener('pagehide', flush);
    };
  }, [scope]);

  const returnToLatest = () => {
    request.current += 1;
    pending.current = null;
    if (scope) writePosition(scope);
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    const version = request.current;
    setState({ scope });
    setReading(false);
    frame.current = requestAnimationFrame(() => {
      if (version === request.current && area.current)
        area.current.scrollTo({
          top: area.current.scrollHeight,
          behavior: 'instant',
        });
    });
  };

  const fetchPage = async (query: ReadingPageRequest) => {
    if (!scope || current?.loading) return;
    const version = ++request.current;
    const previous = current?.page;
    setState({ scope, page: previous, loading: true });
    try {
      const response = await load(query);
      if (version !== request.current) return;
      const older = 'olderId' in query;
      const page = previous
        ? {
            data: older
              ? merge(response.data, previous.data)
              : merge(previous.data, response.data),
            readingWindow: {
              older: older
                ? response.readingWindow.older
                : previous.readingWindow.older,
              newer: older
                ? previous.readingWindow.newer
                : response.readingWindow.newer,
            },
          }
        : response;
      const target = previous
        ? (area.current && visiblePosition(area.current)) || undefined
        : (current?.target ??
          ('anchorId' in query ? storedPosition(scope) : undefined));
      setState({ scope, page, target });
    } catch (error) {
      if (version !== request.current) return;
      if ([401, 403, 404].includes(readingErrorStatus(error) ?? 0))
        returnToLatest();
      else setState({ scope, page: previous, retry: query });
    }
  };

  const restore = useEffectEvent(() => {
    if (!ready || !scope || !area.current) return;
    if (window.location.hash === latestReadingFragment) {
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, '', pathname + search);
      returnToLatest();
      return;
    }
    if (!current?.target) return;
    const { id, offset } = current.target;
    const container = area.current;
    const row = readingRows(container).find(
      item => item.dataset.readingId === id
    );
    if (!row) {
      if (current.page) returnToLatest();
      else void fetchPage({ anchorId: id });
      return;
    }
    const align = () => {
      const rect = row.getBoundingClientRect();
      container.scrollTo({
        top:
          container.scrollTop +
          rect.top -
          container.getBoundingClientRect().top +
          Math.min(offset, Math.max(0, rect.height - 1)),
        behavior: 'instant',
      });
    };
    align();
    setState({ scope, page: current.page });
    frame.current = requestAnimationFrame(() => {
      if (row.isConnected) align();
    });
  });
  useLayoutEffect(() => {
    restore();
  }, [scope, ready, current?.target, current?.page]);

  const takeControl = () => {
    userScrolled.current = true;
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    if (current?.target || (!current?.page && current?.loading)) {
      request.current += 1;
      setState({ scope, page: current.page });
    }
  };

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    if (
      !scope ||
      !ready ||
      !userScrolled.current ||
      current?.target ||
      current?.loading
    )
      return;
    const container = event.currentTarget;
    const atBottom =
      !current?.page &&
      container.scrollHeight - container.scrollTop - container.clientHeight <
        80;
    const position = atBottom ? undefined : visiblePosition(container);
    if (!position && !atBottom) return;
    setReading(!atBottom);
    pending.current = { position };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (pending.current) writePosition(scope, pending.current.position);
      pending.current = null;
    }, 200);
  };

  const older = current?.page?.readingWindow.older;
  const newer = current?.page?.readingWindow.newer;
  return {
    page: current?.page?.data,
    paused: Boolean(
      scope &&
      (!current || reading || current.target || current.loading || current.page)
    ),
    pending: Boolean(current?.loading),
    failed: Boolean(current?.retry),
    showLatest: Boolean(scope && (reading || current?.page || current?.retry)),
    returnToLatest,
    loadOlder: older ? () => void fetchPage({ olderId: older }) : undefined,
    loadNewer: newer ? () => void fetchPage({ newerId: newer }) : undefined,
    retry: current?.retry ? () => void fetchPage(current.retry!) : undefined,
    scrollProps: {
      onScroll,
      onWheel: takeControl,
      onTouchMove: takeControl,
      onPointerDown: (event: {
        target: EventTarget;
        currentTarget: EventTarget;
      }) => {
        if (event.target === event.currentTarget) takeControl();
      },
      onKeyDown: (event: {
        key: string;
        target: EventTarget;
        currentTarget: EventTarget;
      }) => {
        if (
          event.target === event.currentTarget &&
          [
            'ArrowUp',
            'ArrowDown',
            'PageUp',
            'PageDown',
            'Home',
            'End',
            ' ',
          ].includes(event.key)
        )
          takeControl();
      },
    },
  };
}
