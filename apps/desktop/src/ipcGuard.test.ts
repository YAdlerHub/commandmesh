import { describe, expect, it } from 'vitest';
import { isTrustedSender, parseAppPath, parseListedRoot, parseSettingsPatch } from './ipcGuard.js';

const ORIGIN = 'http://127.0.0.1:4317';

describe('IPC guards', () => {
  it('trusts only the daemon origin as a sender', () => {
    expect(isTrustedSender('http://127.0.0.1:4317/mesh?x=1', ORIGIN)).toBe(true);
    expect(isTrustedSender('http://127.0.0.1:4318/', ORIGIN)).toBe(false); // other port
    expect(isTrustedSender('https://127.0.0.1:4317/', ORIGIN)).toBe(false);
    expect(isTrustedSender('http://localhost:4317/', ORIGIN)).toBe(false);
    expect(isTrustedSender('http://127.0.0.1:4317.evil.example/', ORIGIN)).toBe(false);
    expect(isTrustedSender('file:///etc/passwd', ORIGIN)).toBe(false);
    expect(isTrustedSender('not a url', ORIGIN)).toBe(false);
    expect(isTrustedSender(undefined, ORIGIN)).toBe(false);
  });

  it('accepts only the two toggles in a settings patch', () => {
    expect(parseSettingsPatch({ launchAtLogin: true })).toEqual({ launchAtLogin: true });
    expect(() => parseSettingsPatch({ allowedRoots: ['/'] })).toThrow();
    expect(() => parseSettingsPatch('x')).toThrow();
    expect(() => parseSettingsPatch(null)).toThrow();
  });

  it('opens only in-app paths', () => {
    expect(parseAppPath('/mesh?device=1')).toBe('/mesh?device=1');
    expect(() => parseAppPath('https://evil.example')).toThrow(/in-app/);
    expect(() => parseAppPath('//evil.example')).toThrow();
    expect(() => parseAppPath({ toString: () => '/mesh' })).toThrow();
  });

  it('removes only folders that are actually listed', () => {
    expect(parseListedRoot('/a', ['/a', '/b'])).toBe('/a');
    expect(() => parseListedRoot('/etc', ['/a'])).toThrow(/not in the allowed list/);
    expect(() => parseListedRoot(7, ['/a'])).toThrow();
  });
});
