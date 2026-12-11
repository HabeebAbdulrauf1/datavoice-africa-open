import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const startedAt = Date.UTC(2026, 11, 10);
const entry = new URL('../src/gateway.ts', import.meta.url).href;
const persistence = new URL('../src/store.ts', import.meta.url).href;
const refusal = {
  eventId: '82b963ff-61af-4c90-9230-4c0d20c2e48d', baseVersion: 1,
  policyVersion: 1, decision: 'refuse',
};

async function launch(script: string, path: string, now = startedAt) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, path, String(now)], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = createInterface({ input: child.stdout });
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  const stopped = once(child, 'exit');
  const [line] = await Promise.race([
    once(lines, 'line'),
    stopped.then(() => { throw new Error('Child exited before ready: ' + errors); }),
  ]);
  return {
    line: String(line),
    async crash() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await stopped;
    },
  };
}

async function gateway(path: string, now = startedAt) {
  const child = await launch(`
    import { createGateway } from ${JSON.stringify(entry)};
    import { sqliteStore } from ${JSON.stringify(persistence)};
    const store = sqliteStore(process.argv[1]);
    const server = createGateway(() => Number(process.argv[2]), undefined, { store });
    server.listen(0, '127.0.0.1', () => console.log(server.address().port));
  `, path, now);
  return {
    ...child,
    async call(path: string, method = 'GET', token?: string, body?: object, passport?: string) {
      const response = await fetch(`http://127.0.0.1:${child.line}/api/${path}`, {
        method,
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(passport ? { 'X-Data-Passport': passport } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, body: await response.json() };
    },
  };
}

test('SQLite persists negotiated governance, passports, refusals and receipts across hard process restarts', { timeout: 30_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'datavoice-persistence-'));
  const path = join(dir, 'state.sqlite');
  const active: Awaited<ReturnType<typeof gateway>>[] = [];
  try {
    let demo = await gateway(path);
    active.push(demo);
    const created = await demo.call('sessions', 'POST', undefined, { scenario: 'guided' });
    assert.equal(created.status, 201);
    const { sessionToken, communityToken, custodianToken } = created.body;
    const { body: { code } } = await demo.call('governance/handoff', 'POST', custodianToken);
    const { body: { contributorToken } } = await demo.call('contributor/handoff', 'POST', code);
    const opened = await demo.call('governance/submit', 'POST', sessionToken, {
      datasetId: 'fictional-reference', purpose: 'academic', durationMinutes: 5, onwardSharing: false,
    });
    assert.equal(opened.status, 201);
    let current = opened.body;

    async function act(action: string, token: string, status = 200, extra = {}) {
      const result = await demo.call('governance/' + action, 'POST', token, {
        requestId: current.id, revision: current.revision, ...extra,
      });
      assert.equal(result.status, status, action);
      if (status === 200) current = result.body;
      if (status === 201) current = result.body.request;
      return result.body;
    }
    await act('approve', communityToken);
    await act('consult', communityToken, 200, { channels: ['open-meeting', 'offline-assisted'] });
    await act('clear', custodianToken);
    await act('evidence', sessionToken, 200, { phase: 'pre-access', artifactId: 'fictional-findings-plan' });
    await act('verify', communityToken, 200, { phase: 'pre-access' });
    const { passport } = await act('issue', custodianToken, 201);
    const retrieve = () => demo.call('repository/fictional-reference/records', 'GET', sessionToken, undefined, passport);

    await demo.crash();
    demo = await gateway(path, startedAt + 60_000);
    active.push(demo);
    assert.equal((await retrieve()).status, 200);
    const stored = await demo.call('governance', 'GET', communityToken);
    assert.deepEqual(stored.body.request, current);
    await act('renew', sessionToken);
    await act('issue', custodianToken, 403);
    assert((await demo.call('governance', 'GET', communityToken)).body.history.some(
      (event: { reason: string }) => event.reason === 'due_benefit_unverified'));
    await act('evidence', sessionToken, 200, { phase: 'renewal', artifactId: 'fictional-briefing-receipt' });
    await act('verify', communityToken, 200, { phase: 'renewal' });
    const renewed = await act('issue', custodianToken, 201);
    assert.equal((await retrieve()).status, 403);
    const retrieveRenewed = () => demo.call('repository/fictional-reference/records', 'GET', sessionToken, undefined, renewed.passport);
    assert.equal((await retrieveRenewed()).status, 200);

    const other = await gateway(path, startedAt + 60_000);
    active.push(other);
    const duplicate = await Promise.all([demo, other].map(instance =>
      instance.call('contributor/withdrawal', 'POST', contributorToken, refusal)));
    assert.deepEqual(duplicate.map(result => result.status), [200, 200]);
    assert.deepEqual(duplicate[0].body, { eventId: refusal.eventId, version: 2, outcome: 'applied' });
    assert.deepEqual(duplicate[1].body, duplicate[0].body);

    await demo.crash();
    await other.crash();
    demo = await gateway(path, startedAt + 61_000);
    active.push(demo);
    assert.equal((await retrieveRenewed()).status, 403);
    assert.deepEqual((await demo.call('contributor/withdrawal', 'POST', contributorToken, refusal)).body, duplicate[0].body);
    assert.equal((await demo.call('contributor/withdrawal', 'POST', contributorToken, { ...refusal, decision: 'permit' })).status, 400);
    await act('renew', sessionToken);
    await act('issue', custodianToken, 403);
    const second = await demo.call('sessions', 'POST', undefined, { scenario: 'guided' });
    assert.equal((await demo.call('repository/fictional-reference/records', 'GET', second.body.sessionToken, undefined, renewed.passport)).status, 403);
    assert.equal((await demo.call('governance', 'GET', second.body.communityToken)).body.request, null);

    const db = new DatabaseSync(path);
    try {
      const states = db.prepare('SELECT state FROM sessions').all().map(row => String(row.state));
      const state = states.find(value => value.includes(refusal.eventId));
      assert(state);
      const audit = JSON.parse(state).audit;
      assert.equal(audit.filter((event: { action: string }) => event.action === 'withdraw').length, 1);
      for (const credential of [sessionToken, communityToken, custodianToken, contributorToken, passport, renewed.passport]) {
        assert(!states.some(value => value.includes(credential)));
      }
    } finally {
      db.close();
    }

    await demo.call('contributor/session', 'DELETE', contributorToken);
    await demo.crash();
    demo = await gateway(path, startedAt + 62_000);
    active.push(demo);
    assert.equal((await demo.call('contributor/withdrawal', 'GET', contributorToken)).status, 401);
    assert.equal((await retrieveRenewed()).status, 403);
    await demo.crash();
    demo = await gateway(path, startedAt + 3_600_000);
    active.push(demo);
    assert.equal((await retrieveRenewed()).status, 401);
  } finally {
    await Promise.all(active.map(child => child.crash()));
    await rm(dir, { recursive: true, force: true });
  }
});

test('SQLite rolls back interrupted and rejected writes and fails closed on protected retrieval', { timeout: 25_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'datavoice-fault-'));
  const path = join(dir, 'state.sqlite');
  const demo = await gateway(path);
  try {
    const created = await demo.call('sessions', 'POST', undefined, { scenario: 'baseline' });
    const { sessionToken, contributorToken } = created.body;
    const { body: { passport } } = await demo.call('requests/academic/authorization', 'POST', sessionToken);
    const retrieve = () => demo.call('repository/fictional-reference/records', 'GET', sessionToken, undefined, passport);
    assert.equal((await retrieve()).status, 200);
    const interrupted = await launch(`
      import { DatabaseSync } from 'node:sqlite';
      const db = new DatabaseSync(process.argv[1]);
      db.exec("BEGIN IMMEDIATE; UPDATE sessions SET state = json_set(state, '$.withdrawal.version', 99)");
      console.log('uncommitted');
      setInterval(() => {}, 1000);
    `, path);
    try {
      assert.equal(interrupted.line, 'uncommitted');
      assert.deepEqual(await retrieve(), { status: 503, body: { error: 'state_unavailable' } });
    } finally {
      await interrupted.crash();
    }
    assert.equal((await demo.call('contributor/withdrawal', 'GET', contributorToken)).body.version, 1);

    const db = new DatabaseSync(path);
    try {
      db.exec(`CREATE TRIGGER fault AFTER UPDATE ON sessions
        WHEN json_extract(NEW.state, '$.withdrawal.applied') IS NOT NULL
        BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END`);
      assert.deepEqual(await demo.call('contributor/withdrawal', 'POST', contributorToken, refusal),
        { status: 503, body: { error: 'state_unavailable' } });
      assert.equal((await demo.call('contributor/withdrawal', 'GET', contributorToken)).body.withdrawn, false);
      const before = String(db.prepare('SELECT state FROM sessions').get()?.state);
      assert(!before.includes(refusal.eventId));
      assert.equal((await retrieve()).status, 200);
      db.exec('DROP TRIGGER fault');
      assert.equal((await demo.call('contributor/withdrawal', 'POST', contributorToken, refusal)).status, 200);
      assert.equal((await retrieve()).status, 403);
    } finally {
      db.close();
    }
  } finally {
    await demo.crash();
    await rm(dir, { recursive: true, force: true });
  }
});
