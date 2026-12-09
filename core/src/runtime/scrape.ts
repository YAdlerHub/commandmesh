import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { convert } from 'html-to-text';
import ipaddr from 'ipaddr.js';
import { ControlError } from '../control-errors.js';

const limit = 384 * 1024;
const denied = () =>
  new ControlError(
    400,
    'unsafe_url',
    'Only public HTTP(S) pages on their default ports are supported.',
  );
const unreadable = () =>
  new ControlError(
    422,
    'unreadable_page',
    'The page is not readable HTML or plain text, or exceeds the size limit.',
  );
const failed = () =>
  new ControlError(502, 'fetch_failed', 'The public page could not be retrieved.');
type Page = { location: string } | { body: string; html: boolean };
type Resolver = (host: string) => Promise<string[]>;
type Transport = (url: URL, address: string, signal: AbortSignal) => Promise<Page>;
const resolve: Resolver = async (host) =>
  (await lookup(host, { all: true, family: 4 })).map((row) => row.address);
function checkedUrl(input: string, base?: URL) {
  if (input.length > 3000) throw denied();
  let url: URL;
  try {
    url = new URL(input, base);
  } catch {
    throw denied();
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    (base?.protocol === 'https:' && url.protocol !== 'https:') ||
    host.includes(':') ||
    !host.includes('.') ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  )
    throw denied();
  url.hash = '';
  return url;
}
async function bounded<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw failed();
  let stop = () => {};
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        stop = () => reject(failed());
        signal.addEventListener('abort', stop, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
async function checkedAddress(url: URL, resolveHost: Resolver, signal: AbortSignal) {
  const local = new Set(
    Object.values(networkInterfaces())
      .flat()
      .map((i) => i?.address),
  );
  const addrs =
    isIP(url.hostname) === 4 ? [url.hostname] : await bounded(resolveHost(url.hostname), signal);
  if (
    !addrs.length ||
    addrs.some(
      (ip) =>
        isIP(ip) !== 4 ||
        ipaddr.parse(ip).range() !== 'unicast' ||
        local.has(ip) ||
        ip === '168.63.129.16',
    )
  )
    throw denied();
  return addrs[0]!;
}
const fetchPinned: Transport = (url, address, signal) =>
  new Promise((resolvePage, reject) => {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    // Keep the original URL for Host, SNI and normal certificate verification. No proxy, cookies,
    // pooled sockets or second DNS resolution: connect only to the exact address just checked.
    const req = request(
      url,
      {
        method: 'GET',
        agent: false,
        family: 4,
        signal,
        maxHeaderSize: 16 * 1024,
        lookup: (_hostname, options, cb) =>
          options.all ? cb(null, [{ address, family: 4 }]) : cb(null, address, 4),
        headers: {
          accept: 'text/html,text/plain;q=0.9',
          'accept-encoding': 'identity',
          'user-agent': 'CommandMesh-TextReader/1',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0,
          location = res.headers.location;
        if ([301, 302, 303, 307, 308].includes(status) && location) {
          res.destroy();
          resolvePage({ location });
          return;
        }
        if (status < 200 || status >= 300) {
          res.destroy();
          reject(failed());
          return;
        }
        const type = (res.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
        const encoding = res.headers['content-encoding'];
        if (
          (type !== 'text/html' && type !== 'text/plain') ||
          (encoding && encoding !== 'identity') ||
          Number(res.headers['content-length'] ?? 0) > limit
        ) {
          res.destroy();
          reject(unreadable());
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        res.on('data', (part: Buffer) => {
          bytes += part.byteLength;
          if (bytes > limit) {
            res.destroy();
            reject(unreadable());
            return;
          }
          chunks.push(part);
        });
        res.on('error', () => reject(failed()));
        res.on('aborted', () => reject(failed()));
        res.on('end', () =>
          resolvePage({ body: Buffer.concat(chunks).toString('utf8'), html: type === 'text/html' }),
        );
      },
    );
    req.on('error', () => reject(failed()));
    req.end();
  });
const toText = (body: string) =>
  convert(body, {
    wordwrap: false,
    limits: { maxDepth: 35, maxChildNodes: 1500, maxInputLength: limit },
    selectors: [
      ...['script', 'style', 'noscript', 'iframe', 'svg', 'form', 'img', 'template', 'head'].map(
        (selector) => ({ selector, format: 'skip' }),
      ),
      { selector: 'a', options: { ignoreHref: true } },
    ],
  });

export function createScraper(resolveHost: Resolver = resolve, transport: Transport = fetchPinned) {
  return async (input: string) => {
    const signal = AbortSignal.timeout(10_000);
    let url = checkedUrl(input);
    try {
      for (let hop = 0; hop <= 3; hop++) {
        const address = await checkedAddress(url, resolveHost, signal);
        const page = await bounded(transport(url, address, signal), signal);
        if ('location' in page) {
          url = checkedUrl(page.location, url);
          continue;
        }
        const titleHtml = page.html
          ? /<title(?:\s[^>]{0,200})?>([^<]{0,800})<\/title\s*>/i.exec(page.body)?.[1]
          : undefined;
        const title = titleHtml ? toText(titleHtml).replace(/\s+/g, ' ').trim().slice(0, 160) : '';
        const text = (page.html ? toText(page.body) : page.body).trim().slice(0, 28_000);
        if (!text) throw unreadable();
        return { url: url.href, title: title || url.hostname, text };
      }
      throw new ControlError(422, 'redirect_limit', 'Too many page redirects.');
    } catch (error) {
      if (error instanceof ControlError) throw error;
      throw failed();
    }
  };
}
export const scrape = createScraper();
