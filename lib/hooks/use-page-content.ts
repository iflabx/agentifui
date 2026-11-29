'use client';

import type { PageContent } from '@lib/types/about-page-components';

import { useCallback, useEffect, useState } from 'react';

import { useLocale } from 'next-intl';

interface CacheEntry {
  data: PageContent;
  timestamp: number;
}

interface UsePageContentOptions {
  page: 'home' | 'about';
  cacheTTL?: number;
  requestTimeoutMs?: number;
}

const pageContentCache = new Map<string, CacheEntry>();

export function clearPageContentCache(
  page?: 'home' | 'about',
  locale?: string
): void {
  if (!page && !locale) {
    pageContentCache.clear();
    return;
  }

  for (const key of pageContentCache.keys()) {
    if (page && !key.includes(`:${page}`)) {
      continue;
    }
    if (locale && !key.startsWith(`${locale}:`)) {
      continue;
    }
    pageContentCache.delete(key);
  }
}

export function usePageContent(options: UsePageContentOptions) {
  const { page, cacheTTL = 5 * 60 * 1000, requestTimeoutMs = 3000 } = options;
  const locale = useLocale();
  const [attempt, setAttempt] = useState(0);
  const cacheKey = `${locale}:${page}`;
  const requestKey = `${cacheKey}:${attempt}`;
  const [result, setResult] = useState<{
    requestKey: string;
    pageContent: PageContent | null;
    error: string | null;
  } | null>(null);
  const retry = useCallback(() => setAttempt(value => value + 1), []);

  useEffect(() => {
    let isCurrent = true;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      controller.abort();
    }, requestTimeoutMs);

    const loadPageContent = async () => {
      try {
        const cached = pageContentCache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < cacheTTL) {
          setResult({ requestKey, pageContent: cached.data, error: null });
          return;
        }

        const response = await fetch(
          `/api/content/pages/${page}?locale=${locale}`,
          {
            cache: 'no-store',
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error(`Failed to load content page: ${response.status}`);
        }

        const data = (await response.json()) as PageContent;
        if (isCurrent) {
          pageContentCache.set(cacheKey, {
            data,
            timestamp: Date.now(),
          });
          setResult({ requestKey, pageContent: data, error: null });
        }
      } catch (loadError) {
        if (isCurrent) {
          setResult({
            requestKey,
            pageContent: null,
            error:
              loadError instanceof Error
                ? loadError.message
                : 'Failed to load page content',
          });
        }
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    void loadPageContent();

    return () => {
      isCurrent = false;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [cacheKey, cacheTTL, locale, page, requestKey, requestTimeoutMs]);

  const current = result?.requestKey === requestKey ? result : null;
  return {
    pageContent: current?.pageContent ?? null,
    isLoading: current === null,
    error: current?.error ?? null,
    retry,
  };
}
