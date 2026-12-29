// Test support for the security sweeps: requests written to a socket exactly as given. `app.inject` and `fetch` parse the URL
// first and so resolve dot segments, drop fragments and re-encode; a sweep of URL spellings has to send them as an attacker can.
import { connect } from 'node:net';

export interface RawResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface RawRequest {
  method?: string;
  /** The request target, sent as written. */
  target: string;
  headers?: Record<string, string>;
  body?: string;
}

export function parseRaw(text: string): RawResponse {
  const split = text.indexOf('\r\n\r\n');
  const head = split === -1 ? text : text.slice(0, split);
  const lines = head.split('\r\n');
  const headers: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const at = line.indexOf(':');
    if (at > 0) headers[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  return { status: Number(/^HTTP\/1\.1 (\d{3})/.exec(lines[0] ?? '')?.[1] ?? 0), headers, body: split === -1 ? '' : text.slice(split + 4) };
}

/** Writes `text` to a new connection and resolves with everything the server sent before it closed. */
export function rawExchange(port: number, text: string): Promise<RawResponse> {
  return new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    let out = '';
    socket.on('data', (chunk) => (out += chunk.toString('latin1')));
    socket.on('close', () => resolve(parseRaw(out)));
    socket.on('error', () => undefined);
    socket.setTimeout(10_000, () => socket.destroy());
    socket.write(text, 'latin1');
  });
}

export function rawRequest(port: number, request: RawRequest): Promise<RawResponse> {
  const headers: Record<string, string> = { host: 'localhost:3100', connection: 'close', ...(request.headers ?? {}) };
  if (request.body !== undefined) {
    headers['content-type'] ??= 'application/json';
    headers['content-length'] = String(Buffer.byteLength(request.body));
  }
  const head = [`${request.method ?? 'GET'} ${request.target} HTTP/1.1`, ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`)].join('\r\n');
  return rawExchange(port, `${head}\r\n\r\n${request.body ?? ''}`);
}

/** Runs `tasks` with at most `width` in flight, keeping their order. */
export async function inBatches<T>(tasks: readonly (() => Promise<T>)[], width = 16): Promise<T[]> {
  const out: T[] = [];
  for (let at = 0; at < tasks.length; at += width) out.push(...(await Promise.all(tasks.slice(at, at + width).map((task) => task()))));
  return out;
}
