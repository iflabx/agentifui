'use client';

import type { SupportedLocale } from '@lib/config/language-config';
import { useAboutEditorStore } from '@lib/stores/about-editor-store';
import { cn } from '@lib/utils';

import {
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useTranslations } from 'next-intl';

import { AboutEditorCanvas } from './about-editor/canvas';
import { AboutEditorHeader } from './about-editor/editor-header';
import { findComponentById } from './about-editor/helpers';
import ComponentPalette from './component-palette';
import { ContextMenu } from './context-menu';
import { DndContextWrapper } from './dnd-context';

interface AboutEditorProps {
  currentLocale: SupportedLocale;
  supportedLocales: SupportedLocale[];
  onLocaleChange: (newLocale: SupportedLocale) => void;
  isReadOnly: boolean;
}

export function AboutEditor({
  currentLocale,
  supportedLocales,
  onLocaleChange,
  isReadOnly,
}: AboutEditorProps) {
  const common = useTranslations('common.ui');
  const t = useTranslations('pages.admin.content.editor');
  const isStructureLocked = currentLocale !== 'en-US';

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    componentId: string;
  } | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);

  const {
    pageContent,
    selectedComponentId,
    undoStack,
    redoStack,
    inlineEdit,
    setInlineEdit,
    commitInlineEdit,
    setSelectedComponent,
    updateComponentProps,
    deleteComponent,
    deleteSection,
    handleDragEnd,
    addSection,
    undo,
    redo,
  } = useAboutEditorStore();

  const contextMenuComponent = useMemo(
    () => findComponentById(pageContent, contextMenu?.componentId),
    [pageContent, contextMenu?.componentId]
  );

  const handleDeleteComponent = useCallback(
    (componentId: string) => {
      if (isStructureLocked) {
        return;
      }
      deleteComponent(componentId);
      setContextMenu(null);
    },
    [deleteComponent, isStructureLocked]
  );

  const handleComponentClick = useCallback(
    (componentId: string) => {
      setSelectedComponent(componentId);
      editorRef.current?.focus();
    },
    [setSelectedComponent]
  );

  const handleContextMenu = useCallback(
    (event: MouseEvent, componentId: string) => {
      event.preventDefault();
      event.stopPropagation();

      const targetComponent = findComponentById(pageContent, componentId);
      if (!targetComponent) {
        return;
      }

      setSelectedComponent(componentId);
      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        componentId,
      });
    },
    [pageContent, setSelectedComponent]
  );

  const handleEditProperties = (
    event: MouseEvent<HTMLButtonElement>,
    componentId: string
  ) => {
    const anchor = event.currentTarget.getBoundingClientRect();
    setSelectedComponent(componentId);
    setContextMenu({ x: anchor.left, y: anchor.bottom, componentId });
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Delete' && selectedComponentId && !isStructureLocked) {
      event.preventDefault();
      handleDeleteComponent(selectedComponentId);
    }
    if (event.key === 'Escape' && inlineEdit) {
      event.preventDefault();
      setInlineEdit(null);
    }
  };

  const handleDoubleClick = useCallback(
    (componentId: string) => {
      const targetComponent = findComponentById(pageContent, componentId);
      if (typeof targetComponent?.props.content === 'string') {
        setInlineEdit({
          componentId,
          content: targetComponent.props.content,
        });
      }
    },
    [pageContent, setInlineEdit]
  );

  const handleEditInputChange = useCallback(
    (value: string) => {
      const { inlineEdit: currentEdit } = useAboutEditorStore.getState();
      if (currentEdit) {
        setInlineEdit({ ...currentEdit, content: value });
      }
    },
    [setInlineEdit]
  );

  const handleGlobalContextMenu = useCallback(
    (event: MouseEvent) => {
      if (contextMenu) {
        return;
      }

      const target = event.target as HTMLElement;
      const componentElement = target.closest(
        '[data-component-id]'
      ) as HTMLElement | null;
      const componentId = componentElement?.getAttribute('data-component-id');

      if (componentId) {
        event.preventDefault();
        event.stopPropagation();
        handleContextMenu(event, componentId);
      }
    },
    [contextMenu, handleContextMenu]
  );

  if (!pageContent) {
    return (
      <div className="flex h-64 items-center justify-center">
        <p className="text-muted-foreground">{common('loading')}</p>
      </div>
    );
  }

  return (
    <DndContextWrapper
      onDragEnd={isStructureLocked || isReadOnly ? () => false : handleDragEnd}
    >
      <div
        ref={editorRef}
        inert={isReadOnly}
        className="flex h-full flex-col focus:outline-none"
        tabIndex={0}
        onKeyDown={handleKeyDown}
      >
        <AboutEditorHeader
          canEditStructure={!isStructureLocked}
          currentLocale={currentLocale}
          onAddSection={() => addSection('single-column')}
          onLocaleChange={onLocaleChange}
          onRedo={redo}
          onUndo={undo}
          redoCount={redoStack.length}
          sectionCount={pageContent.sections.length}
          supportedLocales={supportedLocales}
          t={t}
          undoCount={undoStack.length}
        />

        <div className="flex min-h-0 flex-1">
          <div
            className={cn(
              'w-64 overflow-x-hidden overflow-y-auto border-r p-4',
              'border-stone-200 bg-stone-50 dark:border-stone-700 dark:bg-stone-900'
            )}
          >
            <ComponentPalette disabled={isStructureLocked} />
          </div>

          <AboutEditorCanvas
            editingComponentId={inlineEdit?.componentId ?? null}
            editingContent={inlineEdit?.content ?? null}
            isStructureLocked={isStructureLocked}
            onCancelEdit={() => setInlineEdit(null)}
            onComponentClick={handleComponentClick}
            onComponentContextMenu={handleContextMenu}
            onDeleteSection={deleteSection}
            onDoubleClick={handleDoubleClick}
            onEditChange={handleEditInputChange}
            onEditProperties={handleEditProperties}
            onGlobalContextMenu={handleGlobalContextMenu}
            onSaveEdit={commitInlineEdit}
            pageContent={pageContent}
            selectedComponentId={selectedComponentId}
          />
        </div>
      </div>

      {!isReadOnly && contextMenu && contextMenuComponent && (
        <ContextMenu
          key={contextMenuComponent.id}
          x={contextMenu.x}
          y={contextMenu.y}
          component={contextMenuComponent}
          isStructureLocked={isStructureLocked}
          onPropsChange={props =>
            updateComponentProps(contextMenuComponent.id, props)
          }
          onDelete={handleDeleteComponent}
          onClose={() => setContextMenu(null)}
        />
      )}
    </DndContextWrapper>
  );
}
