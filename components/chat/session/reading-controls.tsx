'use client';

import { useTranslations } from 'next-intl';

import type { useReadingPosition } from './use-reading-position';

export function ReadingControls({
  reading,
  after = false,
}: {
  reading: ReturnType<typeof useReadingPosition>;
  after?: boolean;
}) {
  const t = useTranslations('history.readingPosition');
  const adjacent = after ? reading.loadNewer : reading.loadOlder;
  if (after ? !reading.page : !reading.showLatest) return null;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-center gap-3 px-4 py-2 text-sm">
      {adjacent && (
        <button
          type="button"
          className="underline"
          onClick={adjacent}
          disabled={reading.pending}
        >
          {t(after ? 'newer' : 'older')}
        </button>
      )}
      {(!after || !adjacent) && (
        <button
          type="button"
          className="underline"
          onClick={reading.returnToLatest}
        >
          {t('latest')}
        </button>
      )}
      {!after && reading.failed && (
        <span role="status">
          {t('failed')}{' '}
          <button type="button" className="underline" onClick={reading.retry}>
            {t('retry')}
          </button>
        </span>
      )}
    </div>
  );
}
