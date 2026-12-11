import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const cookieName = '__Host-datavoice-staging';
const loginPath = '/_staging/login';
const lifetimeSeconds = 12 * 60 * 60;
const hash = (value: string) => createHash('sha256').update(value).digest();

const headers = {
  'Cache-Control': 'no-store',
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
};

function loginPage(response: ServerResponse, status: number, message = '') {
  response.writeHead(status, headers);
  response.end(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Private staging · DataVoice Africa</title>
<main><h1>DataVoice Africa</h1><p>Private staging · Synthetic data</p>
<p role="status">${message}</p>
<form method="post" action="${loginPath}">
<label for="password">Staging password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required maxlength="128">
<button type="submit">Open walkthrough</button>
</form></main></html>`);
}

export function createStagingGate(password: string, now = Date.now) {
  if (password.length < 24 || password.length > 128) {
    throw new Error('STAGING_PASSWORD must contain 24 to 128 characters');
  }
  const passwordHash = hash(password);
  let minute = -1;
  let failures = 0;
  const signature = (expires: string) => createHmac('sha256', passwordHash)
    .update('datavoice-staging-v1:' + expires).digest('base64url');

  return async function allow(request: IncomingMessage, response: ServerResponse, path: string) {
    response.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (path === '/healthz' && request.method === 'GET') {
      response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' });
      response.end('ok');
      return false;
    }

    const time = Math.floor(now() / 1000);
    if (path === loginPath) {
      if (request.method === 'GET') {
        loginPage(response, 200);
        return false;
      }
      if (request.method !== 'POST' || request.headers['sec-fetch-site'] === 'cross-site'
        || !request.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) {
        loginPage(response, 403, 'Open the sign-in page and try again.');
        return false;
      }
      const currentMinute = Math.floor(time / 60);
      if (minute !== currentMinute) {
        minute = currentMinute;
        failures = 0;
      }
      if (failures >= 12) {
        response.setHeader('Retry-After', '60');
        loginPage(response, 429, 'Too many attempts. Try again in a minute.');
        return false;
      }
      failures++;
      let form = '';
      request.setEncoding('utf8');
      for await (const chunk of request) {
        form += chunk;
        if (Buffer.byteLength(form) > 1024) {
          loginPage(response, 413, 'The sign-in request was too large.');
          return false;
        }
      }
      const candidate = new URLSearchParams(form).get('password') ?? '';
      if (!timingSafeEqual(hash(candidate), passwordHash)) {
        loginPage(response, 401, 'That password did not match.');
        return false;
      }
      const expires = String(time + lifetimeSeconds);
      response.writeHead(303, {
        ...headers, Location: '/',
        'Set-Cookie': `${cookieName}=${expires}.${signature(expires)}; Path=/; Max-Age=${lifetimeSeconds}; HttpOnly; Secure; SameSite=Strict`,
      });
      response.end();
      return false;
    }

    const cookie = request.headers.cookie?.split(';').map(part => part.trim())
      .find(part => part.startsWith(cookieName + '='));
    const match = cookie && /^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(cookie.slice(cookieName.length + 1));
    if (match && Number(match[1]) > time
      && timingSafeEqual(Buffer.from(match[2]), Buffer.from(signature(match[1])))) return true;
    if (path.startsWith('/api/')) {
      response.writeHead(401, { ...headers, 'Content-Type': 'application/json' });
      response.end('{"error":"staging_login_required"}');
    } else {
      response.writeHead(303, { ...headers, Location: loginPath });
      response.end();
    }
    return false;
  };
}
