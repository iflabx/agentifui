import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import { useRef } from 'react';

import {
  readingPositionScope,
  useReadingPosition,
} from './use-reading-position';

const first = '00000000-0000-4000-8000-000000000001';
const next = '00000000-0000-4000-8000-000000000002';
const last = '00000000-0000-4000-8000-000000000003';
const scope = readingPositionScope('reader', 'conversation', 'message')!;
const otherScope = readingPositionScope('other', 'conversation', 'message')!;

function geometry(top: number, height: number) {
  return { top, bottom: top + height, height } as DOMRect;
}

function View({
  storageKey = scope,
  load,
  latest = [last],
}: {
  storageKey?: string;
  load: jest.Mock;
  latest?: string[];
}) {
  const area = useRef<HTMLDivElement>(null);
  const reading = useReadingPosition<string[]>({
    scope: storageKey,
    ready: true,
    area,
    load,
    merge: (older, newer) => [...older, ...newer],
  });
  return (
    <>
      <div
        data-testid="area"
        data-paused={reading.paused}
        {...reading.scrollProps}
        ref={node => {
          area.current = node;
          if (!node) return;
          node.getBoundingClientRect = () => geometry(0, 200);
          Object.defineProperties(node, {
            scrollHeight: { configurable: true, value: 900 },
            clientHeight: { configurable: true, value: 200 },
          });
          node.scrollTo = options => {
            node.scrollTop = (options as ScrollToOptions).top ?? 0;
          };
        }}
      >
        {(reading.page ?? latest).map((id, index) => (
          <div
            key={id}
            data-reading-id={id}
            ref={node => {
              if (node)
                node.getBoundingClientRect = () =>
                  geometry(index * 200 - (area.current?.scrollTop ?? 0), 200);
            }}
          >
            {id}
          </div>
        ))}
      </div>
      <button onClick={reading.returnToLatest}>Latest</button>
      {reading.loadNewer && <button onClick={reading.loadNewer}>Newer</button>}
    </>
  );
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

it('remembers a reading row across remount without fetching if it is loaded', () => {
  const load = jest.fn();
  const latest = [first, next, last];
  const view = render(<View load={load} latest={latest} />);
  const area = screen.getByTestId('area');
  fireEvent.wheel(area, { deltaY: 230 });
  area.scrollTop = 230;
  fireEvent.scroll(area);
  view.unmount();
  expect(JSON.parse(localStorage.getItem(scope)!)).toEqual({
    id: next,
    offset: 30,
  });
  render(<View load={load} latest={latest} />);
  expect(screen.getByTestId('area').scrollTop).toBe(230);
  expect(screen.getByTestId('area')).toHaveAttribute('data-paused', 'true');
  expect(load).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Latest'));
  expect(localStorage.getItem(scope)).toBeNull();
});

it('consumes the latest link without restoring or fetching an old window', async () => {
  localStorage.setItem(scope, JSON.stringify({ id: first, offset: 0 }));
  localStorage.setItem(otherScope, JSON.stringify({ id: next, offset: 0 }));
  window.history.replaceState(null, '', '/chat/example#latest');
  const load = jest.fn();
  render(<View load={load} />);
  await waitFor(() => expect(screen.getByTestId('area').scrollTop).toBe(900));
  expect(localStorage.getItem(scope)).toBeNull();
  expect(localStorage.getItem(otherScope)).not.toBeNull();
  expect(window.location.hash).toBe('');
  expect(load).not.toHaveBeenCalled();
});

it('uses one old window and continues into newer history', async () => {
  localStorage.setItem(scope, JSON.stringify({ id: first, offset: 0 }));
  const load = jest
    .fn()
    .mockResolvedValueOnce({
      data: [first, next],
      readingWindow: { older: null, newer: next },
    })
    .mockResolvedValueOnce({
      data: [last],
      readingWindow: { older: last, newer: null },
    });
  render(<View load={load} />);
  await screen.findByText(first);
  expect(load).toHaveBeenCalledWith({ anchorId: first });
  expect(screen.queryByText(last)).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Newer'));
  await screen.findByText(last);
  expect(load).toHaveBeenLastCalledWith({ newerId: next });
  expect(screen.getByText(first)).toBeInTheDocument();
});

it('ignores a late window after the account scope changes', async () => {
  localStorage.setItem(scope, JSON.stringify({ id: first, offset: 0 }));
  let resolve!: (page: unknown) => void;
  const load = jest.fn(
    () =>
      new Promise(result => {
        resolve = result;
      })
  );
  const view = render(<View load={load} />);
  await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  view.rerender(<View load={load} storageKey={otherScope} />);
  await act(async () => {
    resolve({ data: [first], readingWindow: { older: null, newer: next } });
  });
  expect(screen.getByText(last)).toBeInTheDocument();
  expect(screen.queryByText(first)).not.toBeInTheDocument();
  expect(localStorage.getItem(otherScope)).toBeNull();
});
