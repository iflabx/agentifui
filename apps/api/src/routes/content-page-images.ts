import {
  buildPublicObjectUrl,
  extractPathFromPublicUrl,
} from '../lib/storage/minio-s3';
import type { MergedPageContent, PageName } from './content-pages-lib';

export function getManagedContentImagePath(src: unknown): string | null {
  if (typeof src !== 'string' || !src) return null;
  const path = extractPathFromPublicUrl(src, 'content-images');
  if (!path || !/^user-[\w-]+\/[\w.-]+$/.test(path) || path.includes('..')) {
    return null;
  }
  try {
    return new URL(src).href ===
      new URL(buildPublicObjectUrl('content-images', path)).href
      ? path
      : null;
  } catch {
    return null;
  }
}

export function mapContentImageUrls(
  page: PageName,
  content: MergedPageContent,
  mode: 'public' | 'editor'
): MergedPageContent {
  return {
    ...content,
    sections: content.sections.map(section => ({
      ...section,
      columns: section.columns.map(column =>
        column.map(component => {
          if (
            component.type !== 'image' ||
            !getManagedContentImagePath(component.props.src)
          ) {
            return component;
          }

          const url = `/api/content/pages/${page}/images/${encodeURIComponent(component.id)}`;
          return {
            ...component,
            props: {
              ...component.props,
              ...(mode === 'public' ? { src: url } : { _imagePreviewUrl: url }),
            },
          };
        })
      ),
    })),
  };
}
