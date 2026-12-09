import { describe, expect, it } from 'vitest';
import {
  AttemptLimiter,
  createHostPolicy,
  newDeviceToken,
  parseBearer,
  safeEqual,
  sessionCookieValue,
  sha256Hex,
} from './security.js';

describe('host policy (DNS-rebinding defence)', () => {
  const policy = createHostPolicy(['mypc.tailnet.ts.net']);
  it('allows loopback names with any port and configured extras', () => {
    for (const h of ['127.0.0.1:4317', 'localhost:1', '[::1]:9', 'MyPC.tailnet.ts.net:4317']) {
      expect(policy.isAllowedHost(h), h).toBe(true);
    }
  });
  it('rejects foreign or missing hosts', () => {
    for (const h of ['evil.example:4317', '127.0.0.1.evil.example', undefined, '']) {
      expect(policy.isAllowedHost(h), String(h)).toBe(false);
    }
  });
  it('requires a browser Origin to be the same origin as Host', () => {
    expect(policy.isSameAllowedOrigin('http://127.0.0.1:4317', '127.0.0.1:4317')).toBe(true);
    expect(policy.isSameAllowedOrigin(undefined, '127.0.0.1:4317')).toBe(true);
    expect(policy.isSameAllowedOrigin('http://evil.example', '127.0.0.1:4317')).toBe(false);
    expect(policy.isSameAllowedOrigin('http://localhost:1', '127.0.0.1:4317')).toBe(false);
    expect(policy.isSameAllowedOrigin('not a url', '127.0.0.1:4317')).toBe(false);
  });
});

describe('tokens', () => {
  it('device tokens are unique, prefixed and hash deterministically', () => {
    const a = newDeviceToken();
    expect(a).toMatch(/^aeos_[\w-]{43}$/);
    expect(newDeviceToken()).not.toBe(a);
    expect(sha256Hex(a)).toBe(sha256Hex(a));
    expect(sha256Hex(a)).not.toContain(a);
  });
  it('safeEqual is length-safe', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
  it('parses bearer headers strictly', () => {
    expect(parseBearer('Bearer tok')).toBe('tok');
    expect(parseBearer('bearer tok')).toBe('tok');
    expect(parseBearer('Basic tok')).toBeUndefined();
    expect(parseBearer(undefined)).toBeUndefined();
  });
  it('session cookie is stable per owner token and differs across tokens', () => {
    expect(sessionCookieValue('a')).toBe(sessionCookieValue('a'));
    expect(sessionCookieValue('a')).not.toBe(sessionCookieValue('b'));
  });
});

describe('AttemptLimiter', () => {
  it('blocks after N failures inside the window and recovers after it', () => {
    let t = 0;
    const limiter = new AttemptLimiter(3, 1000, () => t);
    for (let i = 0; i < 3; i += 1) limiter.recordFailure('ip');
    expect(limiter.isBlocked('ip')).toBe(true);
    expect(limiter.isBlocked('other')).toBe(false);
    t = 1001;
    expect(limiter.isBlocked('ip')).toBe(false);
  });
});
