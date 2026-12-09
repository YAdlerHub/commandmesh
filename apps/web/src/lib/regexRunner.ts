import type { RegexOutcome } from './regexCore.ts';
import type { RegexRequest, RegexResponse } from './regexWorker.ts';

export const REGEX_TIMEOUT_MS = 1_500;

/** Runs a regex in a throwaway Worker and kills it if it exceeds the time limit. */
export function runRegexSandboxed(
  req: RegexRequest,
  timeoutMs = REGEX_TIMEOUT_MS,
): Promise<RegexOutcome> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./regexWorker.ts', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(
        new Error(
          `Stopped after ${timeoutMs} ms. This pattern is too slow on this input (possible catastrophic backtracking).`,
        ),
      );
    }, timeoutMs);
    worker.onmessage = (event: MessageEvent<RegexResponse>) => {
      clearTimeout(timer);
      worker.terminate();
      if (event.data.ok) resolve(event.data.outcome);
      else reject(new Error(event.data.message));
    };
    worker.onerror = (event) => {
      clearTimeout(timer);
      worker.terminate();
      reject(new Error(event.message || 'The regex worker failed.'));
    };
    worker.postMessage(req);
  });
}
