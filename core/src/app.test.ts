import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_VERSION, HEALTH_PATH, HealthSchema } from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { buildApp as build, type BuildAppOptions } from './app.js';

const hermetic = (o: BuildAppOptions = {}) =>
  build({ dbFile: ':memory:', ownerToken: 'test-owner-token', dataDir: tmpdir(), ...o });
const buildApp = hermetic;

describe('GET /api/v1/health', () => {
  it('returns a schema-valid health document with real runtime values', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: HEALTH_PATH });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = HealthSchema.parse(res.json());
    expect(body.version).toBe(APP_VERSION);
    expect(body.platform).toBe(process.platform);
    expect(body.nodeVersion).toBe(process.versions.node);
    await app.close();
  });

  it('advertises exactly the modules that work here, and can be overridden', async () => {
    // Terminals are advertised only when a pseudo-terminal library loads (see terminal.test.ts), so
    // this test pins the modules that do not depend on the machine.
    const app = await buildApp({
      terminal: { pty: null },
      git: { gitCommand: 'tessera-no-such-git' },
    });
    const body = HealthSchema.parse((await app.inject({ url: HEALTH_PATH })).json());
    expect(body.capabilities).toEqual(['mesh', 'hub', 'agent']);
    await app.close();
    const bare = await buildApp({ capabilities: [] });
    expect(
      HealthSchema.parse((await bare.inject({ url: HEALTH_PATH })).json()).capabilities,
    ).toEqual([]);
    await bare.close();
    await app.close();
  });

  it('reports configured capabilities and a monotonic uptime from an injected clock', async () => {
    let t = Date.parse('2026-01-01T00:00:00.000Z');
    const app = await buildApp({
      now: () => new Date(t),
      terminal: { pty: null },
      git: { gitCommand: 'tessera-no-such-git' },
    });
    t += 5_000;
    const body = HealthSchema.parse((await app.inject({ url: HEALTH_PATH })).json());
    expect(body.capabilities).toEqual(['mesh', 'hub', 'agent']);
    expect(body.startedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(body.uptimeSeconds).toBe(5);
    await app.close();
  });
});

describe('static web hosting', () => {
  const webDir = mkdtempSync(join(tmpdir(), 'aetheros-web-'));
  writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>shell</title>');

  it('serves the SPA entry for client-side routes', async () => {
    const app = await buildApp({ webDir });
    const res = await app.inject({ method: 'GET', url: '/mesh' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<title>shell</title>');
    await app.close();
  });

  it('never serves the SPA entry for unknown API routes', async () => {
    const app = await buildApp({ webDir });
    const res = await app.inject({ method: 'GET', url: '/api/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'not_found' });
    await app.close();
  });

  it('serves only the API when no web build exists', async () => {
    const app = await buildApp({ webDir: join(webDir, 'missing') });
    expect((await app.inject({ url: '/' })).statusCode).toBe(404);
    expect((await app.inject({ url: HEALTH_PATH })).statusCode).toBe(200);
    await app.close();
  });
});
