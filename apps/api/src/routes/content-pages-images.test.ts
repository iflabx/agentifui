/** @jest-environment node */
import Fastify from 'fastify';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ApiRuntimeConfig } from '../config';
import { getObject, headObject } from '../lib/storage/minio-s3';
import { contentPagesRoutes } from './content-pages';

jest.mock('../lib/storage/minio-s3', () => ({
  ...jest.requireActual('../lib/storage/minio-s3'),
  getObject: jest.fn(),
  headObject: jest.fn(),
}));

const objectPath = 'user-fixture/cover.png';
const storageUrl =
  'https://assets.example.test/fixture/content-images/' + objectPath;
const externalUrl =
  'https://external.example.test/fixture/content-images/' + objectPath;
const publishedUrl = '/api/content/pages/home/images/cover';
const image = Buffer.from([137, 80, 78, 71]);

describe('published content image routes', () => {
  const originalEnv = process.env;
  let runtime: string;
  let app: ReturnType<typeof Fastify>;

  async function writeHome(cover?: string) {
    const directory = path.join(runtime, 'content/pages/home');
    await mkdir(directory, { recursive: true });
    const components = [
      { id: 'external', type: 'image', props: { src: externalUrl } },
      ...(cover ? [{ id: 'cover', type: 'image', props: { src: cover } }] : []),
    ];
    await writeFile(
      path.join(directory, 'structure.json'),
      JSON.stringify({
        page: 'home',
        sourceLocale: 'en-US',
        sections: [
          { id: 'hero', layout: 'single-column', columns: [components] },
        ],
      })
    );
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    runtime = await mkdtemp(
      path.join(os.tmpdir(), 'published-content-images-')
    );
    process.env = {
      ...originalEnv,
      AGENTIF_RUNTIME_DIR: runtime,
      S3_ENDPOINT: 'http://minio.example.test',
      S3_BUCKET: 'fixture',
      S3_PUBLIC_BASE_URL: 'https://assets.example.test/fixture',
      S3_PUBLIC_READ_ENABLED: '0',
      S3_ACCESS_KEY_ID: 'fixture',
      S3_SECRET_ACCESS_KEY: 'fixture',
    };
    await writeHome(storageUrl);
    app = Fastify();
    await app.register(contentPagesRoutes, { config: {} as ApiRuntimeConfig });
    jest.mocked(headObject).mockResolvedValue({
      exists: true,
      status: 200,
      contentType: 'image/png',
      contentLength: image.length,
      eTag: null,
      lastModified: null,
    });
    jest.mocked(getObject).mockResolvedValue(image);
  });

  afterEach(async () => {
    await app.close();
    process.env = originalEnv;
    await rm(runtime, { recursive: true, force: true });
  });

  it('rewrites only managed published images and serves them without a session', async () => {
    const page = await app.inject('/api/content/pages/home?locale=zh-CN');
    expect(page.statusCode).toBe(200);
    expect(
      page
        .json()
        .sections[0].columns[0].map(
          (component: { props: { src: string } }) => component.props.src
        )
    ).toEqual([externalUrl, publishedUrl]);
    const response = await app.inject(publishedUrl);
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      'cache-control': 'no-store',
      'content-type': 'image/png',
      'x-content-type-options': 'nosniff',
    });
    expect(response.rawPayload).toEqual(image);
    expect(getObject).toHaveBeenCalledWith('content-images', objectPath);
  });

  it('rejects unreferenced IDs, external URLs, and removed references without accessing storage', async () => {
    for (const id of ['unpublished', 'external']) {
      expect(
        (await app.inject('/api/content/pages/home/images/' + id)).statusCode
      ).toBe(404);
    }
    await writeHome();
    expect((await app.inject(publishedUrl)).statusCode).toBe(404);
    expect(headObject).not.toHaveBeenCalled();
  });

  it('does not relay an object with a disallowed MIME type', async () => {
    jest.mocked(headObject).mockResolvedValueOnce({
      exists: true,
      status: 200,
      contentType: 'text/html',
      contentLength: 20,
      eTag: null,
      lastModified: null,
    });
    expect((await app.inject(publishedUrl)).statusCode).toBe(404);
    expect(getObject).not.toHaveBeenCalled();
  });
});
