/**
 * Pure navigation/CSP policy for the desktop shell. Electron wiring lives in `harden.ts`.
 *
 * Trust model: only the bundled core on loopback (exact origin) and the app's own packaged
 * `file://` pages may load in an AetherOS window. Everything else is either opened in the user's
 * default browser (http/https only) or refused.
 */

export function originOf(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') return 'file://';
    return parsed.origin === 'null' ? undefined : parsed.origin;
  } catch {
    return undefined;
  }
}

export interface NavigationPolicy {
  /** Exact origin of the bundled core, e.g. http://127.0.0.1:4317. */
  coreOrigin: string | undefined;
  /** Directory (as a file:// URL prefix) holding the app's own renderer pages. */
  rendererDirUrl: string;
}

export function isTrustedAppUrl(url: string, policy: NavigationPolicy): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === 'file:') {
    const prefix = policy.rendererDirUrl.endsWith('/')
      ? policy.rendererDirUrl
      : `${policy.rendererDirUrl}/`;
    // Normalised href defeats `..` tricks: new URL() resolves dot segments.
    return parsed.href.startsWith(prefix);
  }
  return policy.coreOrigin !== undefined && parsed.origin === policy.coreOrigin;
}

/** Links that may be handed to the OS default browser. Never file:, javascript:, custom schemes. */
export function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    return parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

/** Content-Security-Policy applied to core-served documents inside the desktop shell. */
export function buildCoreCsp(coreOrigin: string): string {
  const ws = coreOrigin.replace(/^http/, 'ws');
  return [
    "default-src 'self'",
    "script-src 'self'",
    // Component libraries (editors, terminals, graphs) inject <style> tags at runtime.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${ws}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
  ].join('; ');
}

/** Permissions the core UI may use. Everything else (camera, mic, geolocation, ...) is denied. */
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write']);

export function isPermissionAllowed(
  permission: string,
  requestingUrl: string,
  coreOrigin: string | undefined,
): boolean {
  return (
    ALLOWED_PERMISSIONS.has(permission) &&
    coreOrigin !== undefined &&
    originOf(requestingUrl) === coreOrigin
  );
}
