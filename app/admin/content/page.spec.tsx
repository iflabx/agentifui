import { useAboutEditorStore } from '@lib/stores/about-editor-store';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { toast } from 'sonner';

import ContentManagementPage from './page';

jest.mock('next-intl', () => ({
  useLocale: () => 'en-US',
  useTranslations: () => (key: string, values?: { locale?: string }) =>
    values?.locale ? `${key}: ${values.locale}` : key,
}));

jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

jest.mock('sonner', () => ({
  toast: { success: jest.fn(), warning: jest.fn(), error: jest.fn() },
}));

jest.mock('@lib/auth/better-auth/http-client', () => ({
  getCurrentUser: async () => null,
}));

jest.mock('@lib/hooks/use-mobile', () => ({
  useMobile: () => false,
}));

jest.mock('@components/admin/content/image-upload-dialog', () => ({
  ImageUploadDialog: () => null,
}));

jest.mock('@components/admin/content/about-preview', () => ({
  AboutPreview: () => null,
}));

jest.mock('@components/admin/content/home-preview-dynamic', () => ({
  HomePreviewDynamic: () => null,
}));

const mockFetch = jest.fn();
const originalFetch = global.fetch;

const pages = {
  about: { initial: 'About text', image: '/images/about.png' },
  home: { initial: 'Home text', image: '/images/home.png' },
};

function response(body: unknown) {
  return { ok: true, json: async () => body };
}

function content(text: string, src: string) {
  return {
    sections: [
      {
        id: 'section',
        layout: 'single-column',
        columns: [
          [
            {
              id: 'heading',
              type: 'heading',
              props: { content: text, level: 2 },
            },
            { id: 'image', type: 'image', props: { src, alt: 'Test image' } },
          ],
        ],
      },
    ],
  };
}

describe('ContentManagementPage', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    global.fetch = mockFetch;
    document.cookie = 'NEXT_LOCALE=en-US; path=/';
    window.history.replaceState(null, '', '/admin/content');
    useAboutEditorStore.getState().reset();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it.each(['about', 'home'] as const)(
    'saves the latest %s inline text without a blur or any storage operations',
    async tab => {
      const { initial, image } = pages[tab];
      window.history.replaceState(null, '', `/admin/content?tab=${tab}`);
      const updated = content('Last keystroke', image);
      mockFetch
        .mockResolvedValueOnce(
          response({
            structureVersion: 1,
            translations: { 'en-US': content(initial, image) },
          })
        )
        .mockResolvedValueOnce(
          response({ structureVersion: 2, translations: { 'en-US': updated } })
        );
      render(<ContentManagementPage />);
      const heading = await screen.findByText(initial);
      act(() => {
        useAboutEditorStore.getState().updateComponentProps('image', {
          _imagePreviewUrl: 'https://assets.example.test/short-lived-image',
        });
      });
      expect(screen.getByRole('img', { name: 'Test image' })).toHaveAttribute(
        'src',
        'https://assets.example.test/short-lived-image'
      );
      fireEvent.doubleClick(heading);
      fireEvent.change(screen.getByRole('textbox'), {
        target: { value: 'Last keystroke' },
      });
      const save = screen.getByRole('button', { name: 'saveActions.save' });
      expect(save).toBeEnabled();
      fireEvent.click(save);

      await screen.findByRole('heading', { name: 'Last keystroke' });
      expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
        `/api/admin/content/pages/${tab}`,
        `/api/admin/content/pages/${tab}/structure`,
      ]);
      expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({
        content: updated,
        expectedStructureVersion: 1,
      });
      expect(
        screen.getByRole('button', { name: 'saveActions.save' })
      ).toBeDisabled();
    }
  );

  it('locks the editor and tab switch during a write and retains the draft after failure', async () => {
    const { initial, image } = pages.about;
    mockFetch.mockResolvedValueOnce(
      response({
        structureVersion: 1,
        translations: { 'en-US': content(initial, image) },
      })
    );
    let rejectWrite: (error: Error) => void = () => undefined;
    mockFetch.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectWrite = reject;
      })
    );
    const log = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    try {
      render(<ContentManagementPage />);
      fireEvent.doubleClick(await screen.findByText(initial));
      fireEvent.change(screen.getByRole('textbox'), {
        target: { value: 'Keep this draft' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'saveActions.save' }));

      expect(screen.getByRole('button', { name: 'home' })).toBeDisabled();
      expect(document.querySelector('[inert]')).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', { name: 'saveActions.saving_' })
      );
      expect(mockFetch).toHaveBeenCalledTimes(2);

      await act(async () => rejectWrite(new Error('temporary failure')));
      expect(screen.getByRole('textbox')).toHaveValue('Keep this draft');
      expect(
        screen.getByRole('button', { name: 'saveActions.save' })
      ).toBeEnabled();

      mockFetch.mockResolvedValueOnce(
        response({
          structureVersion: 2,
          translations: { 'en-US': content('Keep this draft', image) },
        })
      );
      fireEvent.click(screen.getByRole('button', { name: 'saveActions.save' }));
      expect(await screen.findByText('Keep this draft')).toBeInTheDocument();
    } finally {
      log.mockRestore();
    }
  });

  it('recovers from a failed load, exposes properties, and cancels an inline edit', async () => {
    const { initial, image } = pages.about;
    mockFetch
      .mockRejectedValueOnce(new Error('load failed'))
      .mockResolvedValueOnce(
        response({
          structureVersion: 1,
          translations: { 'en-US': content(initial, image) },
        })
      );
    const log = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    try {
      render(<ContentManagementPage />);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'messages.loadFailed'
      );
      expect(
        screen.queryByRole('button', { name: 'saveActions.save' })
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'retry' }));
      fireEvent.click(
        (await screen.findAllByRole('button', { name: 'editProperties' }))[0]
      );
      expect(
        screen.getByRole('dialog', { name: 'heading Properties' })
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));

      fireEvent.doubleClick(screen.getByText(initial));
      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Discard this edit' } });
      fireEvent.keyDown(input, { key: 'Escape' });
      await waitFor(() =>
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      );
      expect(screen.getByText(initial)).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'saveActions.save' })
      ).toBeDisabled();
      expect(mockFetch).toHaveBeenCalledTimes(2);
    } finally {
      log.mockRestore();
    }
  });

  it('asks before sending text to the translator and reports partial failure', async () => {
    const { initial, image } = pages.about;
    const translations = { 'en-US': content(initial, image) };
    mockFetch
      .mockResolvedValueOnce(response({ structureVersion: 1, translations }))
      .mockResolvedValueOnce(
        response({
          success: true,
          structureVersion: 1,
          translations,
          results: [
            { locale: 'zh-CN', status: 'success' },
            { locale: 'fr-FR', status: 'failed' },
          ],
        })
      );
    render(<ContentManagementPage />);
    const translate = await screen.findByRole('button', {
      name: 'saveActions.translateAll',
    });
    fireEvent.click(translate);
    expect(
      screen.getByText(/saveActions.translateExternalNotice/)
    ).toBeVisible();
    fireEvent.click(screen.getAllByRole('button', { name: 'cancel' })[0]);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    fireEvent.click(translate);
    fireEvent.click(
      screen.getAllByRole('button', {
        name: 'saveActions.confirmTranslateAll',
      })[0]
    );
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(
        'messages.translateAllPartial: fr-FR'
      )
    );
    expect(mockFetch.mock.calls[1][0]).toBe(
      '/api/admin/content/pages/about/translate-all'
    );
  });
});
