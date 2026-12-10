import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'aeos_session';

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** High-entropy bearer token for a paired device. Only its SHA-256 is ever stored. */
export function newDeviceToken(): string {
  return `aeos_${randomBytes(32).toString('base64url')}`;
}

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Cookie value derived from the owner token, so sessions survive a daemon restart. */
export function sessionCookieValue(ownerToken: string): string {
  return createHmac('sha256', ownerToken).update('aetheros-session-v1').digest('hex');
}

export function parseBearer(header: string | undefined): string | undefined {
  const match = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  return match?.[1];
}

/**
 * DNS-rebinding and CSRF defence. A request is only served if its `Host` names this machine (or an
 * explicitly allowed hostname), and a browser `Origin`, when present, is the same origin.
 */
export interface HostPolicy {
  isAllowedHost(hostHeader: string | undefined): boolean;
  isSameAllowedOrigin(originHeader: string | undefined, hostHeader: string | undefined): boolean;
}

function hostnameOf(hostHeader: string): string {
  if (hostHeader.startsWith('['))
    return hostHeader.slice(0, hostHeader.indexOf(']') + 1).toLowerCase();
  return (hostHeader.split(':')[0] ?? '').toLowerCase();
}

export function createHostPolicy(extraHostnames: readonly string[] = []): HostPolicy {
  const allowed = new Set(
    ['127.0.0.1', 'localhost', '[::1]', ...extraHostnames].map((h) => h.trim().toLowerCase()),
  );
  const isAllowedHost = (host: string | undefined): boolean =>
    host !== undefined && allowed.has(hostnameOf(host));
  return {
    isAllowedHost,
    isSameAllowedOrigin(origin, host) {
      if (origin === undefined) return true; // non-browser client (bearer-authenticated)
      try {
        const url = new URL(origin);
        return isAllowedHost(url.host) && url.host.toLowerCase() === (host ?? '').toLowerCase();
      } catch {
        return false;
      }
    },
  };
}

/** Sliding-window limiter for pairing attempts (brute-force defence on the public endpoint). */
export class AttemptLimiter {
  private readonly failures = new Map<string, number[]>();
  constructor(
    private readonly maxFailures: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  isBlocked(key: string): boolean {
    return this.recent(key).length >= this.maxFailures;
  }

  recordFailure(key: string): void {
    this.failures.set(key, [...this.recent(key), this.now()]);
  }

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const kept = (this.failures.get(key) ?? []).filter((t) => t > cutoff);
    this.failures.set(key, kept);
    return kept;
  }
}
