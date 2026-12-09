import { createServer } from 'node:net';

export const LOOPBACK_HOST = '127.0.0.1';

/** Resolves true when nothing is listening on `host:port` (we could bind it ourselves). */
export function isPortFree(port: number, host = LOOPBACK_HOST): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

/** Asks the OS for a currently unused loopback port. */
export function findFreePort(host = LOOPBACK_HOST): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen({ port: 0, host, exclusive: true }, () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => (port > 0 ? resolve(port) : reject(new Error('no port assigned'))));
    });
  });
}

export interface PortChoice {
  port: number;
  /** True when the preferred port was busy and an ephemeral one was chosen instead. */
  fallback: boolean;
}

export async function choosePort(preferred: number, host = LOOPBACK_HOST): Promise<PortChoice> {
  if (await isPortFree(preferred, host)) return { port: preferred, fallback: false };
  return { port: await findFreePort(host), fallback: true };
}
