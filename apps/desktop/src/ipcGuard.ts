import {
  DesktopSettingsPatchSchema,
  isSafeAppPath,
  type DesktopSettingsPatch,
} from '@aetheros/shared';

/** The page may call us only if it is the app's own origin (the local daemon), nothing else. */
export function isTrustedSender(senderUrl: string | undefined, appOrigin: string): boolean {
  if (!senderUrl) return false;
  try {
    return new URL(senderUrl).origin === appOrigin;
  } catch {
    return false;
  }
}

/** Renderer input is untrusted: every payload is validated again here. */
export function parseSettingsPatch(input: unknown): DesktopSettingsPatch {
  return DesktopSettingsPatchSchema.parse(input);
}

export function parseAppPath(input: unknown): string {
  if (!isSafeAppPath(input)) throw new Error('Refused: not an in-app path.');
  return input;
}

export function parseListedRoot(input: unknown, listed: readonly string[]): string {
  if (typeof input !== 'string' || !listed.includes(input)) {
    throw new Error('Refused: that folder is not in the allowed list.');
  }
  return input;
}
