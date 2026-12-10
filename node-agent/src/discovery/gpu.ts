import type { Telemetry } from '@aetheros/shared';
import { z } from 'zod';
import type { Probe } from './exec.js';

export interface GpuDiscovered {
  name: string;
  vramBytes: number | null;
  driver: string | null;
}

const MIB = 1024 * 1024;

/** `nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits` */
export function parseNvidiaStatic(csv: string): GpuDiscovered[] {
  return csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const [name, mem, driver] = line.split(',').map((p) => p.trim());
      if (!name) return [];
      const mib = Number(mem);
      return [
        {
          name,
          vramBytes: Number.isFinite(mib) && mib > 0 ? Math.round(mib * MIB) : null,
          driver: driver || null,
        },
      ];
    });
}

/** `nvidia-smi --query-gpu=name,utilization.gpu,memory.used --format=csv,noheader,nounits` */
export function parseNvidiaLive(csv: string): Telemetry['gpus'] {
  return csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const [name, util, used] = line.split(',').map((p) => p.trim());
      if (!name) return [];
      const u = Number(util);
      const m = Number(used);
      return [
        {
          name,
          utilizationPercent: Number.isFinite(u) ? Math.min(100, Math.max(0, u)) : null,
          memoryUsedBytes: Number.isFinite(m) ? Math.round(m * MIB) : null,
        },
      ];
    });
}

const WinVideo = z.union([
  z.object({
    Name: z.string(),
    AdapterRAM: z.number().nullable().optional(),
    DriverVersion: z.string().nullable().optional(),
  }),
  z.array(
    z.object({
      Name: z.string(),
      AdapterRAM: z.number().nullable().optional(),
      DriverVersion: z.string().nullable().optional(),
    }),
  ),
]);

/** PowerShell: `Get-CimInstance Win32_VideoController | Select Name,AdapterRAM,DriverVersion | ConvertTo-Json` */
export function parseWindowsVideo(json: string): GpuDiscovered[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  const parsed = WinVideo.safeParse(raw);
  if (!parsed.success) return [];
  const rows = Array.isArray(parsed.data) ? parsed.data : [parsed.data];
  return rows.map((r) => ({
    name: r.Name,
    // AdapterRAM is a 32-bit field: values at the cap mean "4 GiB or more", i.e. unknown, not 4 GiB.
    vramBytes:
      r.AdapterRAM && r.AdapterRAM > 0 && r.AdapterRAM < 4_294_967_295 ? r.AdapterRAM : null,
    driver: r.DriverVersion ?? null,
  }));
}

const MacDisplays = z.object({
  SPDisplaysDataType: z.array(
    z.object({
      sppci_model: z.string().optional(),
      spdisplays_vram: z.string().optional(),
      _name: z.string().optional(),
    }),
  ),
});

/** `system_profiler SPDisplaysDataType -json` (Apple Silicon reports unified memory, so VRAM is null). */
export function parseMacDisplays(json: string): GpuDiscovered[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  const parsed = MacDisplays.safeParse(raw);
  if (!parsed.success) return [];
  return parsed.data.SPDisplaysDataType.flatMap((d) => {
    const name = d.sppci_model ?? d._name;
    if (!name) return [];
    const m = /(\d+)\s*(GB|MB)/i.exec(d.spdisplays_vram ?? '');
    const bytes = m ? Number(m[1]) * (m[2]?.toUpperCase() === 'GB' ? 1024 * MIB : MIB) : null;
    return [{ name, vramBytes: bytes, driver: null }];
  });
}

/** `lspci -mm` lines for VGA / 3D / Display controllers (Linux without nvidia-smi). */
export function parseLspci(text: string): GpuDiscovered[] {
  return text
    .split(/\r?\n/)
    .filter((l) => /"(VGA compatible controller|3D controller|Display controller)"/.test(l))
    .flatMap((l) => {
      const quoted = [...l.matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? '');
      // lspci -mm quoted fields: [0]=class, [1]=vendor, [2]=device, then subsystem vendor/device.
      const vendor = quoted[1];
      const device = quoted[2];
      return vendor && device
        ? [{ name: `${vendor} ${device}`, vramBytes: null, driver: null }]
        : [];
    });
}

export async function discoverGpus(
  run: Probe,
  platform: NodeJS.Platform = process.platform,
): Promise<GpuDiscovered[]> {
  const nv = await run('nvidia-smi', [
    '--query-gpu=name,memory.total,driver_version',
    '--format=csv,noheader,nounits',
  ]);
  if (nv.ok) {
    const found = parseNvidiaStatic(nv.stdout);
    if (found.length > 0) return found;
  }
  if (platform === 'win32') {
    const r = await run('powershell.exe', [
      '-NoProfile',
      '-Command',
      'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json',
    ]);
    return r.ok ? parseWindowsVideo(r.stdout) : [];
  }
  if (platform === 'darwin') {
    const r = await run('system_profiler', ['SPDisplaysDataType', '-json'], 10_000);
    return r.ok ? parseMacDisplays(r.stdout) : [];
  }
  const r = await run('lspci', ['-mm']);
  return r.ok ? parseLspci(r.stdout) : [];
}
