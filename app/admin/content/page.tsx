'use client';

import { AboutEditor } from '@components/admin/content/about-editor';
import { AboutPreview } from '@components/admin/content/about-preview';
import { EditorSkeleton } from '@components/admin/content/editor-skeleton';
import { HomePreviewDynamic } from '@components/admin/content/home-preview-dynamic';
import { PreviewToolbar } from '@components/admin/content/preview-toolbar';
import { Button } from '@components/ui/button';
import { ConfirmDialog } from '@components/ui/confirm-dialog';
import { ResizableSplitPane } from '@components/ui/resizable-split-pane';
import {
  type SupportedLocale,
  getCurrentLocaleFromCookie,
  getLanguageInfo,
} from '@lib/config/language-config';
import { formatUiErrorMessage, toUiError } from '@lib/errors/ui-error';
import { clearPageContentCache } from '@lib/hooks/use-page-content';
import { ContentPageService } from '@lib/services/admin/content/translation-service';
import {
  getAboutEditorDraft,
  useAboutEditorStore,
} from '@lib/stores/about-editor-store';
import type { AboutTranslationData } from '@lib/types/about-page-components';
import { cn } from '@lib/utils';
import { toast } from 'sonner';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';

import { ContentFullscreenPreview } from '@/admin/content/fullscreen-preview';
import { ContentManagementHeader } from '@/admin/content/page-header';
import {
  createPageContentFromAboutTranslation,
  createPageContentFromHomeTranslation,
  withoutImagePreviews,
} from '@/admin/content/page-helpers';
import { ContentSaveActions } from '@/admin/content/page-save-actions';

type ContentTab = 'about' | 'home';
type SavedContent = {
  structureVersion: number;
  translations: Record<SupportedLocale, AboutTranslationData>;
};
type LoadResult = {
  tab: ContentTab;
  attempt: number;
  content: SavedContent | null;
};

function setTabInUrl(tab: ContentTab) {
  const url = new URL(window.location.href);
  url.searchParams.set('tab', tab);
  window.history.replaceState(null, '', url);
}

export default function ContentManagementPage() {
  const searchParams = useSearchParams();
  const requestedTab = searchParams?.get('tab') === 'home' ? 'home' : 'about';
  const t = useTranslations('pages.admin.content.page');
  const loadingText = useTranslations('loading');

  const [activeTab, setActiveTab] = useState<ContentTab>(requestedTab);
  const [showPreview, setShowPreview] = useState(true);
  const [previewDevice, setPreviewDevice] = useState<
    'desktop' | 'tablet' | 'mobile'
  >('desktop');
  const [writeKind, setWriteKind] = useState<'save' | 'translate' | null>(null);
  const writing = useRef(false);
  const [showFullscreenPreview, setShowFullscreenPreview] = useState(false);
  const [isTranslateConfirmOpen, setIsTranslateConfirmOpen] = useState(false);
  const [isStructureConflictOpen, setIsStructureConflictOpen] = useState(false);
  const [currentLocale, setCurrentLocale] = useState(
    getCurrentLocaleFromCookie
  );
  const [attempt, setAttempt] = useState(0);
  const [loadResult, setLoadResult] = useState<LoadResult | null>(null);

  const pageContent = useAboutEditorStore(state => state.pageContent);
  const inlineEdit = useAboutEditorStore(state => state.inlineEdit);
  const currentResult =
    loadResult?.tab === activeTab && loadResult.attempt === attempt
      ? loadResult
      : null;
  const saved = currentResult?.content;
  const translation = saved?.translations[currentLocale];
  const baseline = useMemo(() => {
    if (!translation) {
      return null;
    }
    return activeTab === 'home'
      ? createPageContentFromHomeTranslation(translation)
      : createPageContentFromAboutTranslation(translation);
  }, [activeTab, translation]);
  const draft = useMemo(
    () => getAboutEditorDraft(pageContent, inlineEdit),
    [pageContent, inlineEdit]
  );
  const hasChanges =
    Boolean(baseline && draft) &&
    JSON.stringify(baseline?.sections) !== JSON.stringify(draft?.sections);
  const isWriting = writeKind !== null;
  const canWrite = Boolean(saved && baseline);
  const translateDisabledReason = hasChanges
    ? t('messages.translateAllRequiresSavedChanges')
    : undefined;

  useLayoutEffect(() => {
    const store = useAboutEditorStore.getState();
    store.reset();
    if (baseline) {
      store.setPageContent(baseline);
      store.setCurrentLanguage(currentLocale);
    }
  }, [baseline, currentLocale]);

  useEffect(() => {
    let current = true;
    const load =
      activeTab === 'home'
        ? ContentPageService.getHomePageTranslations<AboutTranslationData>()
        : ContentPageService.getAboutPageTranslations<AboutTranslationData>();

    void load.then(
      content => {
        if (current) {
          setLoadResult({ tab: activeTab, attempt, content });
        }
      },
      error => {
        if (current) {
          console.error(`Failed to load ${activeTab} translations:`, error);
          setLoadResult({ tab: activeTab, attempt, content: null });
        }
      }
    );

    return () => {
      current = false;
    };
  }, [activeTab, attempt]);

  useEffect(() => {
    if (requestedTab !== activeTab) {
      if (hasChanges || writing.current) {
        setTabInUrl(activeTab);
      } else {
        setActiveTab(requestedTab);
        setAttempt(count => count + 1);
      }
    }
  }, [activeTab, hasChanges, requestedTab]);

  useEffect(() => {
    if (!hasChanges && !isWriting) {
      return;
    }
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [hasChanges, isWriting]);

  const canSwitch = () => {
    if (writing.current) {
      return false;
    }
    if (hasChanges) {
      toast.warning(t('messages.saveOrResetBeforeSwitch'));
      return false;
    }
    return true;
  };

  const handleTabChange = (tab: ContentTab) => {
    if (tab !== activeTab && canSwitch()) {
      setTabInUrl(tab);
    }
  };

  const handleLocaleChange = (locale: SupportedLocale) => {
    if (locale !== currentLocale && canSwitch()) {
      setCurrentLocale(locale);
    }
  };

  const resetDraft = () => {
    if (!baseline || writing.current) {
      return;
    }
    const store = useAboutEditorStore.getState();
    store.reset();
    store.setPageContent(baseline);
    store.setCurrentLanguage(currentLocale);
  };

  const runWrite = async (
    kind: 'save' | 'translate',
    write: () => Promise<SavedContent | null>
  ) => {
    if (writing.current) {
      return;
    }
    writing.current = true;
    setWriteKind(kind);
    try {
      const result = await write();
      if (result) {
        setLoadResult({ tab: activeTab, attempt, content: result });
        clearPageContentCache(activeTab);
      }
    } catch (error) {
      console.error('Content write failed:', error);
      const uiError = toUiError(
        error,
        t(
          kind === 'save'
            ? 'messages.saveFailed'
            : 'messages.translateAllFailed'
        )
      );
      if (uiError.code === 'ADMIN_CONTENT_STRUCTURE_CONFLICT') {
        setIsStructureConflictOpen(true);
      } else {
        toast.error(formatUiErrorMessage(uiError));
      }
    } finally {
      writing.current = false;
      setWriteKind(null);
    }
  };

  const handleSave = async () => {
    const latest = useAboutEditorStore.getState();
    const draft = getAboutEditorDraft(latest.pageContent, latest.inlineEdit);
    if (!saved || !draft) {
      return;
    }
    await runWrite('save', async () => {
      const content = withoutImagePreviews(draft);
      const version = saved.structureVersion;
      const result =
        activeTab === 'home'
          ? currentLocale === 'en-US'
            ? await ContentPageService.updateHomePageStructure(content, version)
            : await ContentPageService.updateHomePageLocale(
                currentLocale,
                content,
                version
              )
          : currentLocale === 'en-US'
            ? await ContentPageService.updateAboutPageStructure(
                content,
                version
              )
            : await ContentPageService.updateAboutPageLocale(
                currentLocale,
                content,
                version
              );
      toast.success(t('messages.saveSuccess'));
      return result;
    });
  };

  const executeTranslateAllLanguages = async () => {
    setIsTranslateConfirmOpen(false);
    if (!saved || !translation || !baseline || hasChanges) {
      return;
    }
    await runWrite('translate', async () => {
      const result =
        await ContentPageService.translateAllPageTranslations<AboutTranslationData>(
          {
            section: activeTab === 'about' ? 'pages.about' : 'pages.home',
            sourceLocale: currentLocale,
            sourceData: { ...translation, ...withoutImagePreviews(baseline) },
            basedOnStructureVersion: saved.structureVersion,
            mode: 'overwrite',
          }
        );
      const failed = result.results.filter(item => item.status === 'failed');
      const failedLocales = failed.map(item => item.locale).join(', ');
      if (failed.length === 0 && result.success) {
        toast.success(t('messages.translateAllSuccess'));
      } else if (result.success) {
        toast.warning(
          `${t('messages.translateAllPartial', {
            successCount: result.results.length - failed.length,
            failedCount: failed.length,
          })}: ${failedLocales}`
        );
      } else {
        toast.error(`${t('messages.translateAllFailed')}: ${failedLocales}`);
        return null;
      }
      return result;
    });
  };

  const preview =
    !canWrite || !draft ? null : activeTab === 'about' ? (
      <AboutPreview translation={draft} previewDevice={previewDevice} />
    ) : (
      <HomePreviewDynamic translation={draft} previewDevice={previewDevice} />
    );

  const editorPane = (
    <div className={cn('flex h-full flex-col', 'bg-white dark:bg-stone-900')}>
      <div className="flex-1 overflow-auto px-6">
        {!currentResult ? (
          <EditorSkeleton />
        ) : !canWrite ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-3 p-6 text-sm"
          >
            <p>{t('messages.loadFailed')}</p>
            <Button
              variant="outline"
              onClick={() => setAttempt(count => count + 1)}
            >
              {loadingText('retry')}
            </Button>
          </div>
        ) : (
          <AboutEditor
            key={`${activeTab}:${currentLocale}`}
            currentLocale={currentLocale}
            supportedLocales={ContentPageService.getSupportedLanguages()}
            onLocaleChange={handleLocaleChange}
            isReadOnly={isWriting}
          />
        )}
      </div>
      {canWrite && (
        <ContentSaveActions
          hasChanges={hasChanges}
          isSaving={writeKind === 'save'}
          isTranslating={writeKind === 'translate'}
          isTranslateDisabled={hasChanges}
          translateDisabledReason={translateDisabledReason}
          onReset={resetDraft}
          onSave={handleSave}
          onTranslateAll={() => setIsTranslateConfirmOpen(true)}
        />
      )}
    </div>
  );

  const translateConfirmMessage = t('saveActions.translateAllConfirmMessage', {
    locale: `${getLanguageInfo(currentLocale).nativeName} (${currentLocale})`,
  });

  return (
    <div
      className={cn(
        'flex h-[calc(100vh-3rem)] flex-col overflow-hidden',
        'bg-stone-100 dark:bg-stone-950'
      )}
    >
      <ContentManagementHeader
        activeTab={activeTab}
        showPreview={showPreview}
        tabsDisabled={isWriting}
        onShowPreview={() => setShowPreview(true)}
        onTabChange={handleTabChange}
      />

      <div className="flex min-h-0 flex-1 flex-col">
        {showPreview ? (
          <ResizableSplitPane
            storageKey="content-management-split-pane"
            defaultLeftWidth={50}
            minLeftWidth={30}
            maxLeftWidth={70}
            left={editorPane}
            right={
              <div className="flex h-full min-w-0 flex-col">
                <PreviewToolbar
                  activeTab={activeTab}
                  previewDevice={previewDevice}
                  onDeviceChange={setPreviewDevice}
                  showPreview={showPreview}
                  onPreviewToggle={() => setShowPreview(!showPreview)}
                  onFullscreenPreview={() => setShowFullscreenPreview(true)}
                />
                <div className="min-h-0 flex-1 overflow-hidden">{preview}</div>
              </div>
            }
          />
        ) : (
          editorPane
        )}
      </div>

      <ContentFullscreenPreview
        activeTab={activeTab}
        isOpen={showFullscreenPreview}
        title={translation?.title}
        onClose={() => setShowFullscreenPreview(false)}
      >
        {preview}
      </ContentFullscreenPreview>

      <ConfirmDialog
        isOpen={isTranslateConfirmOpen}
        onClose={() => setIsTranslateConfirmOpen(false)}
        onConfirm={executeTranslateAllLanguages}
        title={t('saveActions.translateAllConfirmTitle')}
        message={`${translateConfirmMessage} ${t('saveActions.translateExternalNotice')}`}
        confirmText={t('saveActions.confirmTranslateAll')}
      />

      <ConfirmDialog
        isOpen={isStructureConflictOpen}
        onClose={() => setIsStructureConflictOpen(false)}
        onConfirm={() => {
          window.location.reload();
        }}
        title={t('messages.structureConflictTitle')}
        message={t('messages.structureConflictMessage')}
        confirmText={t('messages.structureConflictReload')}
      />
    </div>
  );
}
