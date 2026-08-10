import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { registerStaticUi } from './static.js';

async function createUiFixture(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentboard-ui-'));
  await fs.mkdir(path.join(root, 'assets'));
  await fs.writeFile(
    path.join(root, 'index.html'),
    '<!doctype html><html><body><div id="root"></div></body></html>',
  );
  await fs.writeFile(path.join(root, 'assets', 'index-a1b2c3d4.js'), 'console.log("ui");');
  return root;
}

describe('static control-plane UI', () => {
  const apps: Array<Awaited<ReturnType<typeof Fastify>>> = [];
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map(app => app.close()));
    await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true })));
  });

  async function buildUiApp() {
    const root = await createUiFixture();
    roots.push(root);
    const app = Fastify({ logger: false });
    await registerStaticUi(app, { uiRoot: root });
    await app.ready();
    apps.push(app);
    return app;
  }

  it('redirects /ui and serves the SPA entry point without caching it', async () => {
    const app = await buildUiApp();

    const redirect = await app.inject({ method: 'GET', url: '/ui' });
    expect(redirect.statusCode).toBe(302);
    expect(redirect.headers.location).toBe('/ui/');

    const index = await app.inject({ method: 'GET', url: '/ui/' });
    expect(index.statusCode).toBe(200);
    expect(index.headers['content-type']).toContain('text/html');
    expect(index.headers['cache-control']).toBe('no-store');
    expect(index.body).toContain('<div id="root">');
  });

  it('serves hashed assets with immutable caching', async () => {
    const app = await buildUiApp();

    const asset = await app.inject({ method: 'GET', url: '/ui/assets/index-a1b2c3d4.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['content-type']).toContain('javascript');
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('falls back to index.html for UI deep links', async () => {
    const app = await buildUiApp();

    const deepLink = await app.inject({
      method: 'GET',
      url: '/ui/projects/project-1/collaborative-edits/session-1',
    });
    expect(deepLink.statusCode).toBe(200);
    expect(deepLink.headers['cache-control']).toBe('no-store');
    expect(deepLink.body).toContain('<div id="root">');
  });

  it('does not turn missing assets or traversal attempts into SPA responses', async () => {
    const app = await buildUiApp();

    const missingAsset = await app.inject({ method: 'GET', url: '/ui/assets/missing.js' });
    expect(missingAsset.statusCode).toBe(404);

    const traversal = await app.inject({ method: 'GET', url: '/ui/%2e%2e/%2e%2e/package.json' });
    expect(traversal.statusCode).toBe(404);
  });

  it('leaves API paths outside the UI route', async () => {
    const root = await createUiFixture();
    roots.push(root);
    const app = Fastify({ logger: false });
    app.get('/v1/health-test', async () => ({ ok: true }));
    await registerStaticUi(app, { uiRoot: root });
    await app.ready();
    apps.push(app);

    const api = await app.inject({ method: 'GET', url: '/v1/health-test' });
    expect(api.statusCode).toBe(200);
    expect(api.json()).toEqual({ ok: true });
  });

  it('fails explicitly when the build root or entry point is missing', async () => {
    const app = Fastify({ logger: false });
    await expect(registerStaticUi(app, { uiRoot: '/tmp/agentboard-ui-does-not-exist' }))
      .rejects.toThrow('web build is missing or invalid');

    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentboard-ui-no-index-'));
    roots.push(root);
    await expect(registerStaticUi(app, { uiRoot: root }))
      .rejects.toThrow('web build is missing or invalid');
  });
});
