/** What a WebSocket library may hand back for a received frame (`ws`: Buffer | ArrayBuffer | Buffer[]). */
export type RawFrame = string | ArrayBuffer | Uint8Array | readonly Uint8Array[];

const decoder = new TextDecoder('utf-8');

/** Decodes a received text frame to a string without relying on `Object#toString`. */
export function decodeFrame(raw: RawFrame): string {
  if (typeof raw === 'string') return raw;
  if (raw instanceof ArrayBuffer || raw instanceof Uint8Array) return decoder.decode(raw);
  return raw.map((part) => decoder.decode(part, { stream: true })).join('') + decoder.decode();
}
