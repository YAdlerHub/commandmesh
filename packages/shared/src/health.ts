import { z } from 'zod';
import { CapabilitySchema } from './views.js';

export const HEALTH_PATH = '/api/v1/health';

export const HealthSchema = z.object({
  status: z.literal('ok'),
  name: z.literal('aetheros-core'),
  version: z.string().min(1),
  startedAt: z.iso.datetime(),
  uptimeSeconds: z.number().nonnegative(),
  platform: z.string().min(1),
  arch: z.string().min(1),
  nodeVersion: z.string().min(1),
  /** Views the running daemon can actually serve. Empty means none are built yet. */
  capabilities: z.array(CapabilitySchema),
});
export type Health = z.infer<typeof HealthSchema>;
