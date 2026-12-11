import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';

const source = new URL('../web/datavoice-explainer.mp4', import.meta.url);

function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return;
  const first = Number(match[1]);
  const last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return;
  const start = match[1] ? first : Math.max(0, size - last);
  const end = match[1] && match[2] ? Math.min(last, size - 1) : size - 1;
  if (start > end || start >= size) return;
  return { start, end };
}

export async function serveExplainer(request: IncomingMessage, response: ServerResponse) {
  const { size } = await stat(source);
  const headers = {
    'Content-Type': 'video/mp4',
    'Cache-Control': 'private, no-store',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  };
  const range = request.method === 'GET' && request.headers.range;
  const requested = range ? byteRange(range, size) : undefined;
  if (range && !requested) {
    response.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
    response.end();
    return;
  }
  response.writeHead(requested ? 206 : 200, requested ? {
    ...headers,
    'Content-Range': `bytes ${requested.start}-${requested.end}/${size}`,
    'Content-Length': requested.end - requested.start + 1,
  } : { ...headers, 'Content-Length': size });
  if (request.method === 'HEAD') response.end();
  else await pipeline(createReadStream(source, requested), response);
}
