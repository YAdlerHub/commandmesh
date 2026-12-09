import type { ToolInfo } from '@aetheros/shared';
import { TOOL_CATALOG, type ToolDef } from '../registry.js';
import type { Probe } from './exec.js';
import { pathDirs, which } from './which.js';

const VERSION_RE = /\bv?(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)/;

export function parseVersion(output: string): string | null {
  const first = output.split(/\r?\n/).find((l) => VERSION_RE.test(l));
  return first ? (VERSION_RE.exec(first)?.[1] ?? null) : null;
}

export interface DetectOptions {
  run: Probe;
  platform?: NodeJS.Platform;
  /** Directories searched in order (defaults to PATH). */
  dirs?: readonly string[];
  catalog?: readonly ToolDef[];
}

/** Where `npm install -g` puts binaries; often not on the daemon's PATH, so we look there too. */
export async function npmGlobalBinDirs(
  run: Probe,
  platform: NodeJS.Platform = process.platform,
): Promise<string[]> {
  const result = await run(platform === 'win32' ? 'npm.cmd' : 'npm', ['prefix', '-g'], 8000);
  const prefix = result.ok ? result.stdout.trim() : '';
  if (!prefix) return [];
  return [platform === 'win32' ? prefix : `${prefix}/bin`];
}

export async function detectTools(options: DetectOptions): Promise<ToolInfo[]> {
  const platform = options.platform ?? process.platform;
  const catalog = options.catalog ?? TOOL_CATALOG;
  const dirs = options.dirs ?? [...pathDirs(), ...(await npmGlobalBinDirs(options.run, platform))];

  return Promise.all(
    catalog.map(async (tool): Promise<ToolInfo> => {
      let foundPath: string | null = null;
      for (const bin of tool.bins) {
        foundPath = which(bin, dirs, platform);
        if (foundPath) break;
      }
      let version: string | null = null;
      if (foundPath) {
        const res = await options.run(foundPath, tool.versionArgs);
        version = res.ok ? parseVersion(res.stdout || res.stderr) : null;
      }
      return {
        id: tool.id,
        name: tool.name,
        category: tool.category,
        status: foundPath ? 'installed' : 'missing',
        version,
        path: foundPath,
        methods: tool.methods(platform).map(({ id, label, command, requiresElevation }) => ({
          id,
          label,
          command,
          requiresElevation,
        })),
        note: tool.note ?? null,
      };
    }),
  );
}
