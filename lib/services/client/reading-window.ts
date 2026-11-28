import { AppRequestError } from '@lib/errors/app-error';

export type ReadingPageRequest =
  { anchorId: string } | { olderId: string } | { newerId: string };

export interface ReadingCursors {
  older: string | null;
  newer: string | null;
}

export interface ReadingPage<Data> {
  data: Data;
  readingWindow: ReadingCursors;
}

export function readingErrorStatus(error: unknown) {
  return error instanceof AppRequestError ? error.status : undefined;
}
