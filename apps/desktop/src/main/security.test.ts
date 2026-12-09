import { describe, expect, it } from 'vitest';
import {
  buildCoreCsp,
  isPermissionAllowed,
  isSafeExternalUrl,
  isTrustedAppUrl,
  originOf,
} from './security.js';

const policy = {
  coreOrigin: 'http://127.0.0.1:4317',
  rendererDirUrl: 'file:///C:/Users/me/AppData/Local/Programs/AetherOS/resources/app.asar/renderer',
};

describe('isTrustedAppUrl', () => {
  it('allows the exact core origin only', () => {
    expect(isTrustedAppUrl('http://127.0.0.1:4317/hub', policy)).toBe(true);
    expect(isTrustedAppUrl('http://127.0.0.1:4318/', policy)).toBe(false);
    expect(isTrustedAppUrl('http://localhost:4317/', policy)).toBe(false);
    expect(isTrustedAppUrl('https://127.0.0.1:4317/', policy)).toBe(false);
    expect(isTrustedAppUrl('https://evil.example/', policy)).toBe(false);
  });

  it('allows only the app renderer directory for file URLs, defeating traversal', () => {
    expect(isTrustedAppUrl(`${policy.rendererDirUrl}/quick.html`, policy)).toBe(true);
    expect(isTrustedAppUrl(`${policy.rendererDirUrl}/../../secret.html`, policy)).toBe(false);
    expect(isTrustedAppUrl(`${policy.rendererDirUrl}-evil/x.html`, policy)).toBe(false);
    expect(isTrustedAppUrl('file:///C:/Windows/System32/x.html', policy)).toBe(false);
  });

  it('trusts nothing on the network before the core is up', () => {
    expect(isTrustedAppUrl('http://127.0.0.1:4317/', { ...policy, coreOrigin: undefined })).toBe(
      false,
    );
    expect(isTrustedAppUrl('not a url', policy)).toBe(false);
  });
});

describe('isSafeExternalUrl', () => {
  it('permits http(s) only', () => {
    expect(isSafeExternalUrl('https://github.com/x')).toBe(true);
    expect(isSafeExternalUrl('http://example.com')).toBe(true);
    for (const bad of [
      'file:///C:/Windows/system32/calc.exe',
      'javascript:alert(1)',
      'ms-settings:privacy',
      'smb://host/share',
      'https://user:pass@example.com',
      '',
    ]) {
      expect(isSafeExternalUrl(bad)).toBe(false);
    }
  });
});

describe('permissions and CSP', () => {
  it('only grants clipboard writes to the core origin', () => {
    expect(
      isPermissionAllowed(
        'clipboard-sanitized-write',
        'http://127.0.0.1:4317/x',
        policy.coreOrigin,
      ),
    ).toBe(true);
    expect(isPermissionAllowed('media', 'http://127.0.0.1:4317/x', policy.coreOrigin)).toBe(false);
    expect(
      isPermissionAllowed('clipboard-sanitized-write', 'https://evil.example', policy.coreOrigin),
    ).toBe(false);
  });

  it('builds a strict CSP scoped to the core websocket', () => {
    const csp = buildCoreCsp('http://127.0.0.1:4317');
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("connect-src 'self' ws://127.0.0.1:4317");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('unsafe-eval');
  });

  it('originOf normalises file and invalid URLs', () => {
    expect(originOf('file:///x/y')).toBe('file://');
    expect(originOf('nope')).toBeUndefined();
    expect(originOf('http://127.0.0.1:4317/a?b')).toBe('http://127.0.0.1:4317');
  });
});
