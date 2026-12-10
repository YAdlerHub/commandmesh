import { ApiErrorSchema } from '@aetheros/shared';
import type { ZodType } from 'zod';

/** A failed daemon request, with wording a person can act on. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

interface RequestOptions<T> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  schema?: ZodType<T>;
  signal?: AbortSignal;
}

/** Same-origin JSON request. The session cookie authenticates; nothing is stored in JS. */
export async function api<T = void>(path: string, options: RequestOptions<T> = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: options.body !== undefined ? { 'content-type': 'application/json' } : {},
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiRequestError(0, 'network', 'No response from the daemon. Is it still running?');
  }
  // Read the response to its end before returning, whatever its status. A caller that changes UI
  // state (or navigates) the moment this resolves must not do so while the browser still considers
  // the request in flight: Chromium reports such a request as net::ERR_ABORTED, which is noise at
  // best and hides real failures at worst.
  const raw = await response.text().catch(() => '');
  const json = (): unknown => {
    try {
      return raw ? (JSON.parse(raw) as unknown) : undefined;
    } catch {
      return undefined;
    }
  };
  if (!response.ok) {
    const parsed = ApiErrorSchema.safeParse(json());
    throw new ApiRequestError(
      response.status,
      parsed.success ? parsed.data.error : 'http_error',
      parsed.success ? parsed.data.message : `The daemon answered HTTP ${response.status}.`,
    );
  }
  if (response.status === 204 || !options.schema) return undefined as T;
  return options.schema.parse(json());
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}
