import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';

/**
 * The native realpath also expands Windows 8.3 short names (RUNNER~1) and fixes casing, so paths
 * from different sources (the config, git, the job spec) compare equal.
 */
export const realPath = (path: string): string => realpathSync.native(path);

export class SandboxError extends Error {
  constructor(
    readonly code:
      'not_absolute' | 'not_found' | 'not_directory' | 'outside_roots' | 'no_roots' | 'bad_ref',
    message: string,
  ) {
    super(message);
  }
}

/** Resolves configured roots once, dropping any that do not exist. */
export function resolveRoots(roots: readonly string[]): string[] {
  const resolved: string[] = [];
  for (const root of roots) {
    try {
      resolved.push(realPath(root));
    } catch {
      /* a missing root grants nothing */
    }
  }
  return resolved;
}

export function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Authoritative allowlist check. The target is resolved with realpath FIRST (so a symlink inside a
 * root that points outside is rejected) and only then compared against the real roots.
 */
export function resolveInsideRoots(target: string, realRoots: readonly string[]): string {
  if (realRoots.length === 0) {
    throw new SandboxError(
      'no_roots',
      'This node has no allowed directories configured (use --allow when pairing).',
    );
  }
  if (!isAbsolute(target))
    throw new SandboxError('not_absolute', `"${target}" must be an absolute path.`);
  let real: string;
  try {
    real = realPath(target);
  } catch {
    throw new SandboxError('not_found', `"${target}" does not exist.`);
  }
  if (!statSync(real).isDirectory())
    throw new SandboxError('not_directory', `"${target}" is not a directory.`);
  if (!realRoots.some((root) => isInside(root, real))) {
    throw new SandboxError(
      'outside_roots',
      `"${target}" is outside this node's allowed directories.`,
    );
  }
  return real;
}

/** Git refs are passed as argv (no shell), but a leading dash would still be parsed as an option. */
export function assertSafeRef(ref: string): void {
  if (!/^[\w./@^~+-]+$/.test(ref) || ref.startsWith('-')) {
    throw new SandboxError('bad_ref', `"${ref}" is not an acceptable git ref.`);
  }
}
