import { app, session, shell, type WebContents } from 'electron';
import type { Logger } from './logger.js';
import {
  buildCoreCsp,
  isPermissionAllowed,
  isSafeExternalUrl,
  isTrustedAppUrl,
  originOf,
  type NavigationPolicy,
} from './security.js';

/** Mutable so the policy follows the core if it restarts on a different port. */
export interface LivePolicy extends NavigationPolicy {
  coreOrigin: string | undefined;
}

/**
 * Locks down every web contents the app creates:
 * - navigation only to the bundled core origin or the app's own renderer pages;
 * - window.open / target=_blank go to the default browser (http/https only), never a new window;
 * - <webview> attachment, unexpected permissions and downloads are refused;
 * - a strict CSP is added to core-served documents.
 */
export function installSecurityPolicy(policy: LivePolicy, log: Logger): void {
  const ses = session.defaultSession;

  ses.setPermissionRequestHandler((contents, permission, callback) => {
    const allowed = isPermissionAllowed(permission, contents.getURL(), policy.coreOrigin);
    if (!allowed) log.warn(`denied permission "${permission}" for ${contents.getURL()}`);
    callback(allowed);
  });
  ses.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    isPermissionAllowed(permission, requestingOrigin, policy.coreOrigin),
  );
  ses.on('will-download', (event, item) => {
    log.warn(`blocked download of ${item.getURL()}`);
    event.preventDefault();
  });

  ses.webRequest.onHeadersReceived((details, callback) => {
    const isCoreDocument =
      policy.coreOrigin !== undefined &&
      originOf(details.url) === policy.coreOrigin &&
      (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame');
    if (!isCoreDocument || !policy.coreOrigin) {
      callback({});
      return;
    }
    const headers = { ...details.responseHeaders };
    const hasCsp = Object.keys(headers).some((k) => k.toLowerCase() === 'content-security-policy');
    if (!hasCsp) headers['Content-Security-Policy'] = [buildCoreCsp(policy.coreOrigin)];
    callback({ responseHeaders: headers });
  });

  app.on('web-contents-created', (_event, contents) => hardenContents(contents, policy, log));
}

function hardenContents(contents: WebContents, policy: LivePolicy, log: Logger): void {
  contents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url) && !isTrustedAppUrl(url, policy)) {
      void shell.openExternal(url);
    } else {
      log.warn(`blocked window.open to ${url}`);
    }
    return { action: 'deny' };
  });

  const guard = (event: { preventDefault(): void }, url: string): void => {
    if (isTrustedAppUrl(url, policy)) return;
    event.preventDefault();
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    } else {
      log.warn(`blocked navigation to ${url}`);
    }
  };
  contents.on('will-navigate', (event, url) => guard(event, url));
  contents.on('will-redirect', (event, url) => guard(event, url));
  contents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !isTrustedAppUrl(event.url, policy)) {
      log.warn(`blocked subframe navigation to ${event.url}`);
      event.preventDefault();
    }
  });
  contents.on('will-attach-webview', (event) => {
    log.warn('blocked <webview> attachment');
    event.preventDefault();
  });
}
