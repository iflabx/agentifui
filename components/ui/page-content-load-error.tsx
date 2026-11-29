'use client';

import { useTranslations } from 'next-intl';

import { Button } from './button';

export function PageContentLoadError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('loading');

  return (
    <div
      role="alert"
      className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-sm"
    >
      <p>{t('failed')}</p>
      <Button variant="outline" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  );
}
