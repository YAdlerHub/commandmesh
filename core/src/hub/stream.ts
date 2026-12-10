/** One server-sent event: its `event:` name (if any) and the joined `data:` lines. */
export interface SseMessage {
  event: string | undefined;
  data: string;
}

/** Decodes a byte stream into text without breaking a multi-byte character across chunks. */
async function* textChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8');
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      if (text) yield text;
    }
    const rest = decoder.decode();
    if (rest) yield rest;
  } finally {
    // Cancelling also tells the server we stopped listening, which ends a paid generation early.
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * Parses text/event-stream per the HTML spec: events end at a blank line; `data:` lines are joined
 * with newlines; lines starting with `:` are comments; CR, LF and CRLF all end a line.
 */
export async function* parseSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseMessage> {
  let buffer = '';
  let event: string | undefined;
  let data: string[] = [];
  const flush = (): SseMessage | undefined => {
    if (data.length === 0) {
      event = undefined;
      return undefined;
    }
    const message = { event, data: data.join('\n') };
    event = undefined;
    data = [];
    return message;
  };
  const handleLine = (line: string): SseMessage | undefined => {
    if (line === '') return flush();
    if (line.startsWith(':')) return undefined;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') data.push(value);
    else if (field === 'event') event = value;
    return undefined;
  };

  for await (const chunk of textChunks(body)) {
    buffer += chunk;
    // A trailing CR may be the first half of a CRLF split across chunks: keep it for the next read.
    const held = buffer.endsWith('\r') ? '\r' : '';
    const lines = (held ? buffer.slice(0, -1) : buffer).split(/\r\n|\r|\n/);
    buffer = (lines.pop() ?? '') + held;
    for (const line of lines) {
      const message = handleLine(line);
      if (message) yield message;
    }
  }
  if (buffer) {
    const message = handleLine(buffer.replace(/\r$/, ''));
    if (message) yield message;
  }
  const last = flush();
  if (last) yield last;
}

/** Newline-delimited JSON (Ollama): one JSON document per line. Invalid lines throw. */
export async function* parseNdjson(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  let buffer = '';
  for await (const chunk of textChunks(body)) {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim()) yield JSON.parse(line) as unknown;
    }
  }
  if (buffer.trim()) yield JSON.parse(buffer) as unknown;
}
