'use client';

import { AlertTriangle, RefreshCw } from 'lucide-react';

import { useEffect } from 'react';

import { useTranslations } from 'next-intl';

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations();
  useEffect(() => {
    console.error('[AppErrorBoundary] route error:', error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="w-full max-w-lg rounded-lg border border-red-200 bg-red-50 p-6 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-100">
        <div className="mb-3 flex items-center gap-2">
          <AlertTriangle className="h-5 w-5" />
          <h2 className="text-lg font-semibold">{t('errors.serverError')}</h2>
        </div>
        <p className="text-sm">{t('errors.pageLoadFailed')}</p>
        <button
          type="button"
          onClick={reset}
          className="mt-4 inline-flex items-center gap-2 rounded-md border border-red-300 bg-white px-3 py-2 text-sm text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-red-900 dark:hover:bg-red-800"
        >
          <RefreshCw className="h-4 w-4" />
          {t('common.ui.retry')}
        </button>
      </div>
    </div>
  );
}
