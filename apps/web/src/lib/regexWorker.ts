import { runRegex, type RegexOutcome } from './regexCore.ts';

export interface RegexRequest {
  pattern: string;
  flags: string;
  input: string;
}
export type RegexResponse = { ok: true; outcome: RegexOutcome } | { ok: false; message: string };

self.onmessage = (event: MessageEvent<RegexRequest>) => {
  const { pattern, flags, input } = event.data;
  try {
    const response: RegexResponse = { ok: true, outcome: runRegex(pattern, flags, input) };
    self.postMessage(response);
  } catch (e) {
    const response: RegexResponse = {
      ok: false,
      message: e instanceof Error ? e.message : 'Failed',
    };
    self.postMessage(response);
  }
};
