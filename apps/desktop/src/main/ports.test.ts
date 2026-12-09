import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { choosePort, findFreePort, isPortFree } from './ports.js';

function listen(port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

describe('ports', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
  });

  it('detects free and busy ports', async () => {
    const port = await findFreePort();
    expect(await isPortFree(port)).toBe(true);
    servers.push(await listen(port));
    expect(await isPortFree(port)).toBe(false);
  });

  it('keeps the preferred port when free', async () => {
    const port = await findFreePort();
    expect(await choosePort(port)).toEqual({ port, fallback: false });
  });

  it('falls back to another free port when the preferred one is taken', async () => {
    const port = await findFreePort();
    servers.push(await listen(port));
    const choice = await choosePort(port);
    expect(choice.fallback).toBe(true);
    expect(choice.port).not.toBe(port);
    expect(await isPortFree(choice.port)).toBe(true);
  });
});
