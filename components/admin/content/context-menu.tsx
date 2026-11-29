'use client';

import { PropertyField } from '@components/admin/content/context-menu/property-field';
import { ImageUploadDialog } from '@components/admin/content/image-upload-dialog';
import { getCurrentUser } from '@lib/auth/better-auth/http-client';
import type { ComponentInstance } from '@lib/types/about-page-components';
import { cn } from '@lib/utils';
import { Trash2, X } from 'lucide-react';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

interface ContextMenuProps {
  x: number;
  y: number;
  component: ComponentInstance | null;
  isStructureLocked: boolean;
  onPropsChange: (newProps: Record<string, unknown>) => void;
  onDelete: (componentId: string) => void;
  onClose: () => void;
}

function getEditablePropertyEntries(
  component: ComponentInstance,
  isStructureLocked: boolean
): Array<[string, unknown]> {
  if (!isStructureLocked) {
    return Object.entries(component.props).filter(
      ([key]) => !key.startsWith('_')
    );
  }

  switch (component.type) {
    case 'heading':
    case 'paragraph':
      return [['content', component.props.content]];
    case 'cards':
      return [['items', component.props.items]];
    case 'button':
      return Object.entries(component.props).filter(
        ([key]) => key === 'text' || key === 'secondaryButton'
      );
    case 'image':
      return Object.entries(component.props).filter(
        ([key]) => key === 'alt' || key === 'caption'
      );
    default:
      return [];
  }
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  x,
  y,
  component,
  isStructureLocked,
  onPropsChange,
  onDelete,
  onClose,
}) => {
  const modalRef = useRef<HTMLDivElement>(null);
  const active = useRef(false);
  const [position, setPosition] = useState({ x, y });
  const [isUploadDialogOpen, setIsUploadDialogOpen] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  useLayoutEffect(() => {
    active.current = true;
    const trigger = document.activeElement;
    modalRef.current?.focus();
    return () => {
      active.current = false;
      if (trigger instanceof HTMLElement) {
        trigger.focus();
      }
    };
  }, []);

  useLayoutEffect(() => {
    const modal = modalRef.current;
    if (!modal) return;

    const margin = 16;
    const adjustPosition = () => {
      const { width, height } = modal.getBoundingClientRect();
      setPosition({
        x: Math.max(margin, Math.min(x, window.innerWidth - width - margin)),
        y: Math.max(margin, Math.min(y, window.innerHeight - height - margin)),
      });
    };
    adjustPosition();
    const observer = new ResizeObserver(adjustPosition);
    observer.observe(modal);
    window.addEventListener('resize', adjustPosition);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', adjustPosition);
    };
  }, [x, y]);

  useEffect(() => {
    const handleEscapeKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('keydown', handleEscapeKey);
    return () => {
      document.removeEventListener('keydown', handleEscapeKey);
    };
  }, [onClose]);

  useEffect(() => {
    let isMounted = true;

    const fetchUserId = async () => {
      const user = await getCurrentUser();
      if (isMounted && user) {
        setUserId(user.id);
      }
    };

    void fetchUserId();

    return () => {
      isMounted = false;
    };
  }, []);

  const handleDelete = () => {
    if (!component) {
      return;
    }

    onDelete(component.id);
    onClose();
  };

  const editablePropertyEntries = component
    ? getEditablePropertyEntries(component, isStructureLocked)
    : [];

  if (!component) {
    return null;
  }

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/20" onClick={onClose} />

      <div
        ref={modalRef}
        tabIndex={-1}
        role="dialog"
        aria-labelledby="content-component-properties-title"
        className={cn(
          'fixed z-50 max-h-[min(80dvh,calc(100dvh-2rem))] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto',
          'rounded-lg border shadow-lg',
          'border-stone-200 bg-white dark:border-stone-700 dark:bg-stone-800'
        )}
        style={{
          left: position.x,
          top: position.y,
        }}
      >
        <div className="border-b border-stone-200 p-3 dark:border-stone-700">
          <div className="flex items-center justify-between">
            <h3
              id="content-component-properties-title"
              className="text-sm font-medium text-stone-900 capitalize dark:text-stone-100"
            >
              {component.type} Properties
            </h3>
            <div className="flex items-center gap-2">
              {!isStructureLocked && (
                <button
                  type="button"
                  onClick={handleDelete}
                  className="flex h-6 w-6 items-center justify-center rounded p-0 text-red-500 transition-colors hover:bg-red-100 dark:hover:bg-red-900/50"
                  title="Delete Component"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="flex h-6 w-6 items-center justify-center rounded p-0 text-stone-500 transition-colors hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-700"
                title="Close"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
        <div className="space-y-3 p-3">
          {editablePropertyEntries.map(([key, value]) => (
            <PropertyField
              key={key}
              component={component}
              propertyKey={key}
              structureLocked={isStructureLocked}
              value={value}
              userId={userId}
              onOpenUpload={() => setIsUploadDialogOpen(true)}
              onPropsChange={onPropsChange}
            />
          ))}
          {!isStructureLocked &&
            component.type === 'button' &&
            !component.props.secondaryButton && (
              <PropertyField
                component={component}
                propertyKey="secondaryButton"
                structureLocked={isStructureLocked}
                value={undefined}
                userId={userId}
                onOpenUpload={() => setIsUploadDialogOpen(true)}
                onPropsChange={onPropsChange}
              />
            )}
          {editablePropertyEntries.length === 0 && (
            <p className="text-xs text-stone-500 dark:text-stone-400">
              This component has no translatable fields in non-English locales.
            </p>
          )}
        </div>
      </div>

      {userId && (
        <ImageUploadDialog
          isOpen={isUploadDialogOpen}
          onClose={() => setIsUploadDialogOpen(false)}
          onUploadSuccess={(url, path, previewUrl) => {
            if (active.current) {
              onPropsChange({
                src: url,
                _imagePath: path,
                _imagePreviewUrl: previewUrl,
              });
            }
          }}
          userId={userId}
        />
      )}
    </>
  );
};
