import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createGateway } from '../src/gateway.ts';

test('public demo settings restrict scenarios, reject cross-site calls and apply a bounded API budget', async () => {
  const server = createGateway(undefined, undefined, { publicDemo: true, requestsPerMinute: 3 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;
    const create = (scenario: string, headers?: Record<string, string>) => fetch(base + '/api/sessions', {
      method: 'POST', body: JSON.stringify({ scenario }), headers,
    });
    assert.equal((await create('baseline')).status, 400);
    assert.equal((await create('guided', { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    const created = await create('guided');
    assert.equal(created.status, 201);
    assert.equal(created.headers.get('cache-control'), 'no-store');
    assert.match(created.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.match(created.headers.get('permissions-policy') ?? '', /camera=\(\)/);
    assert.equal((await create('guided')).status, 201);
    const limited = await create('guided', { 'X-Forwarded-For': '198.51.100.5' });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60');
    assert.equal((await fetch(base + '/.data/datavoice.sqlite')).status, 404);
    assert.equal((await fetch(base + '/src/fixtures.ts')).status, 404);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
