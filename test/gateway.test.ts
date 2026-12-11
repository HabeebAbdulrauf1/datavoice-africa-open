import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { createGateway } from '../src/gateway.ts';
import { createFixture } from '../src/fixtures.ts';
import type { Fixture, Scenario } from '../src/fixtures.ts';

let now = Date.UTC(2026, 11, 10);
let latestFixture: Fixture;
const server = createGateway(() => now, scenario => {
  latestFixture = createFixture(scenario);
  return latestFixture;
});
let origin: string;

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  origin = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  server.close();
  await once(server, 'close');
});

async function demo(scenario: Scenario = 'baseline') {
  const response = await fetch(origin + '/api/sessions', {
    method: 'POST', body: JSON.stringify({ scenario }),
  });
  assert.equal(response.status, 201);
  return await response.json() as { sessionToken: string; contributorToken: string };
}

async function session(scenario: Scenario = 'baseline') {
  return (await demo(scenario)).sessionToken;
}

function issue(secret: string, request = 'academic', body?: string) {
  return fetch(origin + `/api/requests/${request}/authorization`, {
    method: 'POST', headers: { Authorization: `Bearer ${secret}` }, body,
  });
}

async function passport(secret: string) {
  const response = await issue(secret);
  assert.equal(response.status, 201);
  return (await response.json()).passport as string;
}

function retrieve(secret: string, credential: string, dataset = 'fictional-reference') {
  return fetch(origin + `/api/repository/${dataset}/records`, {
    headers: { Authorization: `Bearer ${secret}`, 'X-Data-Passport': credential },
  });
}

async function denied(response: Response) {
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'access_denied' });
}

test('T01/T03: academic access returns the permitted record and excludes refusal and silence', async () => {
  const secret = await session();
  const response = await retrieve(secret, await passport(secret));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {
    records: [{ id: 'sample-1', sample: 'Synthetic example A' }],
  });
});

test('T02/T13: direct commercial request cannot override server policy with approval or role fields', async () => {
  await denied(await issue(await session(), 'commercial', '{"approved":true,"role":"custodian"}'));
  const response = await fetch(origin + '/api/sessions', {
    method: 'POST', body: '{"scenario":"baseline","role":"custodian"}',
  });
  assert.equal(response.status, 400);
  const fixture = await fetch(origin + '/src/fixtures.ts');
  assert.equal(fixture.status, 404);
});

const blockedScenarios = [
  ['T04: collective rejection', 'community-rejected'],
  ['T05: incomplete consultation', 'consultation-incomplete'],
  ['T06: missing institutional clearance', 'clearance-missing'],
  ['T07: unmet pre-access obligation', 'obligation-unmet'],
] as const;

for (const [label, scenario] of blockedScenarios) {
  test(label, async () => {
    await denied(await issue(await session(scenario)));
  });
}

test('T12: a passport issued in one session cannot be reused in another', async () => {
  const first = await session();
  const second = await session();
  await denied(await retrieve(second, await passport(first)));
  assert.equal((await retrieve(second, await passport(second))).status, 200);
});

test('T08: protects retrieval from missing, tampered, wrong-scope and expired passports', async () => {
  const secret = await session();
  const credential = await passport(secret);
  const changed = (credential[0] === 'A' ? 'B' : 'A') + credential.slice(1);
  await denied(await retrieve(secret, ''));
  await denied(await retrieve(secret, changed));
  await denied(await retrieve(secret, credential, 'another-dataset'));
  now += 5 * 60_000;
  await denied(await retrieve(secret, credential));
});

test('protected routes return 401 for missing, forged and expired researcher sessions', async () => {
  const secret = await session();
  const credential = await passport(secret);
  const response = await fetch(origin + '/api/repository/fictional-reference/records', {
    headers: { 'X-Data-Passport': credential },
  });
  assert.equal(response.status, 401);
  assert.equal((await retrieve('A'.repeat(43), credential)).status, 401);
  now += 60 * 60_000;
  assert.equal((await retrieve(secret, credential)).status, 401);
});

test('malformed and oversized scenario bodies receive 400', async () => {
  for (const body of ['{', JSON.stringify({ scenario: 'a'.repeat(1024) })]) {
    const response = await fetch(origin + '/api/sessions', { method: 'POST', body });
    assert.equal(response.status, 400);
  }
});

test('retrieval rechecks current consent, collective decision and charter version after issuance', async () => {
  const secret = await session();
  const credential = await passport(secret);
  assert.equal((await retrieve(secret, credential)).status, 200);

  const decision = latestFixture.contributors[0].decisions[0];
  decision.decision = 'refuse';
  await denied(await retrieve(secret, credential));

  decision.decision = 'permit';
  latestFixture.requests[0].collectiveDecision = 'rejected';
  await denied(await retrieve(secret, credential));

  latestFixture.requests[0].collectiveDecision = 'approved';
  latestFixture.charter.version++;
  decision.policyVersion = latestFixture.charter.version;
  assert.equal((await retrieve(secret, await passport(secret))).status, 200);
  await denied(await retrieve(secret, credential));
});

function withdrawal(token: string, body?: object) {
  return fetch(origin + '/api/contributor/withdrawal', {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
}

test('T11: withdrawal sync is atomic and idempotent; stale, future and mutated events cannot change it', async () => {
  const { sessionToken, contributorToken } = await demo();
  const credential = await passport(sessionToken);
  const event = { eventId: randomUUID(), baseVersion: 1, policyVersion: 1, decision: 'refuse' };
  for (const invalid of [
    { ...event, baseVersion: 2 }, { ...event, baseVersion: 0 }, { ...event, policyVersion: 2 },
  ]) {
    assert.equal((await withdrawal(contributorToken, invalid)).status, 409);
  }
  assert.equal((await retrieve(sessionToken, credential)).status, 200);
  const results = await Promise.all([
    withdrawal(contributorToken, event),
    withdrawal(contributorToken, event),
  ]);
  for (const response of results) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { eventId: event.eventId, version: 2, outcome: 'applied' });
  }
  assert.equal((await withdrawal(contributorToken, { ...event, baseVersion: 2 })).status, 409);
  for (const baseVersion of [1, 2]) {
    assert.equal((await withdrawal(contributorToken, { ...event, eventId: randomUUID(), baseVersion })).status, 409);
    assert.equal((await withdrawal(contributorToken, { ...event, baseVersion, decision: 'permit' })).status, 400);
  }
  await denied(await retrieve(sessionToken, credential));
  await denied(await issue(sessionToken));
  await denied(await issue(sessionToken, 'commercial'));
  assert.equal((await (await withdrawal(contributorToken)).json()).version, 2);
});

test('contributor and researcher credentials have separate roles and scopes', async () => {
  const first = await demo();
  const second = await demo();
  const credential = await passport(first.sessionToken);
  const event = { eventId: randomUUID(), baseVersion: 1, policyVersion: 1, decision: 'refuse' };
  assert.equal((await withdrawal(first.sessionToken, event)).status, 401);
  assert.equal((await issue(first.contributorToken)).status, 401);
  assert.equal((await withdrawal(second.contributorToken, { ...event, queueId: 'forged' })).status, 400);
  assert.equal((await withdrawal(second.contributorToken, event)).status, 200);
  assert.equal((await retrieve(first.sessionToken, credential)).status, 200);
});
