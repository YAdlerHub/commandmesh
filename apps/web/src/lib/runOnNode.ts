import { JobSchema, MESH_API, type Job } from '@aetheros/shared';
import { api } from './api.ts';
import type { QuickItem } from './quick.ts';

/** Dispatches one command to a node as a real job. Used by the palette and the quick-bar window. */
export function runOnNode(item: Extract<QuickItem, { kind: 'run' }>): Promise<Job> {
  return api(MESH_API.jobs, {
    method: 'POST',
    body: {
      nodeId: item.device.id,
      idempotencyKey: crypto.randomUUID(),
      spec: { kind: 'exec', command: item.command, args: item.args, cwd: item.cwd },
    },
    schema: JobSchema,
  });
}
