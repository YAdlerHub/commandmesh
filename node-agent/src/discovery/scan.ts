import { arch, cpus, hostname, platform as osPlatform, release, totalmem } from 'node:os';
import type { NodeInfo } from '@aetheros/shared';
import { probe, type Probe } from './exec.js';
import { discoverGpus } from './gpu.js';
import { discoverOllama } from './ollama.js';
import { detectTools } from './tools.js';

export const AGENT_VERSION = '0.1.0';

export interface ScanOptions {
  run?: Probe;
  allowedRoots: readonly string[];
  ollamaUrl?: string;
  dirs?: readonly string[];
}

/** Collects everything the control plane displays about this machine. Facts only; nothing invented. */
export async function scanNode(options: ScanOptions): Promise<NodeInfo> {
  const run = options.run ?? probe;
  const cpuList = cpus();
  const [gpus, tools, ollama] = await Promise.all([
    discoverGpus(run),
    detectTools({ run, ...(options.dirs ? { dirs: options.dirs } : {}) }),
    discoverOllama(options.ollamaUrl),
  ]);
  return {
    hostname: hostname() || 'unknown-host',
    platform: osPlatform(),
    arch: arch(),
    osRelease: release(),
    agentVersion: AGENT_VERSION,
    hardware: {
      cpuModel: cpuList[0]?.model.trim() || 'unknown CPU',
      cpuCores: Math.max(1, cpuList.length),
      memoryTotalBytes: totalmem(),
      gpus,
    },
    tools,
    ollama,
    allowedRoots: [...options.allowedRoots],
  };
}
