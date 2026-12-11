import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createGateway } from '../src/gateway.ts';

test('guided handoff is role-scoped, expiring, single-use and revocable', async () => {
  let now = Date.UTC(2026, 11, 10);
  const server = createGateway(() => now);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;
    const call = (path: string, method: string, token?: string, body?: object) => fetch(base + '/api/' + path, {
      method, headers: token ? { Authorization: 'Bearer ' + token } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const created = await call('sessions', 'POST', undefined, { scenario: 'guided' });
    assert.equal(created.status, 201);
    const { sessionToken, custodianToken, communityToken, contributorToken } = await created.json();
    assert.equal(contributorToken, undefined);
    assert.equal((await call('governance/handoff', 'POST', communityToken)).status, 403);
    assert.equal((await call('governance/handoff', 'POST', sessionToken)).status, 403);
    assert.equal((await call('requests/academic/authorization', 'POST', sessionToken)).status, 403);

    async function prepare() {
      const response = await call('governance/handoff', 'POST', custodianToken);
      assert.equal(response.status, 201);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return (await response.json()).code as string;
    }
    const claim = (code: string) => call('contributor/handoff', 'POST', code);
    const expired = await prepare();
    now += 120_000;
    assert.equal((await claim(expired)).status, 401);
    const replaced = await prepare();
    const current = await prepare();
    assert.equal((await claim(replaced)).status, 401);
    assert.equal((await call('contributor/withdrawal', 'GET', current)).status, 401);
    const attempts = await Promise.all([claim(current), claim(current)]);
    assert.deepEqual(attempts.map(response => response.status).sort(), [200, 401]);
    const { contributorToken: scoped } = await attempts.find(response => response.ok)!.json();
    assert.equal((await call('governance', 'GET', scoped)).status, 401);
    assert.equal((await call('contributor/withdrawal', 'GET', scoped)).status, 200);
    assert.equal((await call('governance/handoff', 'POST', custodianToken)).status, 409);
    assert.equal((await call('contributor/session', 'DELETE', scoped)).status, 200);
    assert.equal((await call('contributor/withdrawal', 'GET', scoped)).status, 401);
    assert.equal((await call('governance/handoff', 'POST', custodianToken)).status, 409);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
