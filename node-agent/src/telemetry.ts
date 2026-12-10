import { cpus, freemem, loadavg, totalmem } from 'node:os';
import type { Telemetry } from '@aetheros/shared';
import { probe, type Probe } from './discovery/exec.js';
import { parseNvidiaLive } from './discovery/gpu.js';

interface CpuTimes {
  idle: number;
  total: number;
}

function snapshot(): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

/** CPU utilisation between two snapshots, as a percentage. */
export function cpuPercent(prev: CpuTimes, next: CpuTimes): number {
  const total = next.total - prev.total;
  const idle = next.idle - prev.idle;
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, (1 - idle / total) * 100));
}

export class TelemetrySampler {
  private previous = snapshot();
  constructor(
    private readonly run: Probe = probe,
    private readonly hasNvidia: boolean = false,
  ) {}

  async sample(now: Date = new Date()): Promise<Telemetry> {
    const current = snapshot();
    const percent = cpuPercent(this.previous, current);
    this.previous = current;
    const total = totalmem();
    let gpus: Telemetry['gpus'] = [];
    if (this.hasNvidia) {
      const res = await this.run('nvidia-smi', [
        '--query-gpu=name,utilization.gpu,memory.used',
        '--format=csv,noheader,nounits',
      ]);
      if (res.ok) gpus = parseNvidiaLive(res.stdout);
    }
    return {
      at: now.toISOString(),
      cpuPercent: Math.round(percent * 10) / 10,
      memoryUsedBytes: Math.max(0, total - freemem()),
      memoryTotalBytes: total,
      loadAvg1m: process.platform === 'win32' ? null : (loadavg()[0] ?? null),
      gpus,
    };
  }
}
