import type { NodeInfo } from '@aetheros/shared';
import { z } from 'zod';

const TagsSchema = z.object({
  models: z.array(z.object({ name: z.string(), size: z.number().int().nonnegative().optional() })),
});

export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

/** Asks a running Ollama for its models. Unreachable is reported as such, never as "0 models". */
export async function discoverOllama(
  baseUrl: string = DEFAULT_OLLAMA_URL,
  timeoutMs = 1500,
): Promise<NodeInfo['ollama']> {
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { reachable: false, models: [] };
    const parsed = TagsSchema.safeParse(await res.json());
    if (!parsed.success) return { reachable: false, models: [] };
    return {
      reachable: true,
      models: parsed.data.models.map((m) => ({ name: m.name, sizeBytes: m.size ?? null })),
    };
  } catch {
    return { reachable: false, models: [] };
  }
}
