import {
  arch,
  availableParallelism,
  cpus,
  freemem,
  hostname,
  platform,
  totalmem,
  uptime,
} from 'node:os';
import type { NodeInfo, ToolInfo } from '@aetheros/shared';
import { resolveCommand, runCommand } from './commands.js';

export const tools = [
  { id: 'codex', name: 'Codex CLI', args: ['--version'] },
  { id: 'claude', name: 'Claude Code', args: ['--version'] },
  { id: 'agy', name: 'Antigravity CLI', args: ['--version'] },
  { id: 'gemini', name: 'Gemini CLI', args: ['--version'] },
  { id: 'ollama', name: 'Ollama', args: ['--version'] },
  { id: 'docker', name: 'Docker CLI', args: ['--version'] },
  { id: 'node', name: 'Node.js', args: ['--version'] },
  { id: 'npm', name: 'npm', args: ['--version'] },
  { id: 'git', name: 'Git', args: ['--version'] },
  { id: 'winget', name: 'Windows Package Manager', args: ['--version'] },
  { id: 'gws', name: 'Google Workspace CLI', args: ['--version'] },
  { id: 'firebase', name: 'Firebase CLI', args: ['--version'] },
] as const;

export function ollamaOrigin(): string {
  const override = process.env['AETHEROS_OLLAMA_URL'];
  if (override) {
    try {
      const url = new URL(override);
      if (
        url.protocol === 'http:' &&
        url.hostname === '127.0.0.1' &&
        !url.username &&
        !url.password
      ) {
        return url.origin;
      }
    } catch {
      // Do not turn Ollama into a generic network proxy.
    }
  }
  return 'http://127.0.0.1:11434';
}

export async function ollamaModels(): Promise<string[] | null> {
  try {
    const res = await fetch(ollamaOrigin() + '/api/tags', {
      signal: AbortSignal.timeout(1300),
      redirect: 'error',
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (
      typeof data !== 'object' ||
      data === null ||
      !('models' in data) ||
      !Array.isArray(data.models)
    ) {
      return null;
    }
    return (data.models as unknown[])
      .flatMap((item) => {
        if (typeof item !== 'object' || item === null || !('name' in item)) return [];
        return typeof item.name === 'string' && item.name.length <= 200 ? [item.name] : [];
      })
      .slice(0, 150);
  } catch {
    return null;
  }
}

async function detectedTools(): Promise<ToolInfo[]> {
  return Promise.all(
    tools.map(async (tool) => {
      const cmd = await resolveCommand(tool.id);
      if (!cmd) return { id: tool.id, name: tool.name, installed: false };
      let version: string | undefined;
      try {
        const result = await runCommand(cmd, tool.args, { timeout: 2200, maxBytes: 16_000 });
        if (result.code === 0) {
          version = result.stdout
            .split(/\r?\n/)
            .find((line) => /\d+\.\d+/.test(line))
            ?.trim()
            .slice(0, 120);
        }
      } catch {
        // The executable exists even if version probing is unavailable.
      }
      return { id: tool.id, name: tool.name, installed: true, version };
    }),
  );
}

async function gpuInventory(): Promise<NodeInfo['gpus']> {
  const nvidia = await resolveCommand('nvidia-smi');
  if (!nvidia) return undefined;
  try {
    const result = await runCommand(
      nvidia,
      ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 1800 },
    );
    if (result.code !== 0) return undefined;
    const gpus = result.stdout
      .trim()
      .split(/\r?\n/)
      .flatMap((line) => {
        const result = /^(.*),\s*(\d+)\s*$/.exec(line);
        if (!result) return [];
        const name = result[1]?.trim().slice(0, 160);
        if (!name) return [];
        return [{ name, memoryBytes: Number(result[2]) * 1024 * 1024 }];
      })
      .slice(0, 16);
    return gpus.length ? gpus : undefined;
  } catch {
    return undefined;
  }
}

let cache:
  { last: number; pending: Promise<Pick<NodeInfo, 'tools' | 'gpus' | 'models'>> } | undefined;
export async function scanInventory(force = false): Promise<NodeInfo> {
  if (force || !cache || Date.now() - cache.last > 12_000) {
    cache = {
      last: Date.now(),
      pending: Promise.all([detectedTools(), gpuInventory(), ollamaModels()]).then(
        ([tools, gpus, models]) => ({ tools, gpus, models: models ?? undefined }),
      ),
    };
  }
  return {
    id: 'local',
    name: hostname().slice(0, 120) || 'Local machine',
    platform: platform(),
    arch: arch(),
    cpu: cpus()[0]?.model.slice(0, 160) ?? '',
    cores: availableParallelism(),
    ramTotal: totalmem(),
    ramFree: freemem(),
    uptimeSeconds: uptime(),
    online: true,
    ...(await cache.pending),
  };
}
