import type { Pairing } from './contract.ts';

/** Exact QR payload the mobile client scans. Field order is part of the contract. */
export function pairingPayload(p: Pick<Pairing, 'url' | 'code' | 'fingerprint'>): string {
  return JSON.stringify({ url: p.url, code: p.code, fingerprint: p.fingerprint });
}

/** True when a phone on the LAN could not reach this address (loopback host). */
export function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '::1' || /^127\./.test(host) || host === '0.0.0.0';
  } catch {
    return false;
  }
}

/** Groups a SHA-256 fingerprint into readable 4-hex-char blocks for visual comparison. */
export function groupFingerprint(fp: string): string {
  return fp.replace(/(.{4})/g, '$1 ').trim();
}
