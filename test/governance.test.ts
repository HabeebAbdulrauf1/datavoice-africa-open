import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createGateway } from '../src/gateway.ts';
import { dueBenefitUnverified } from '../src/governance.ts';

test('benefit deadline policy is inclusive and depends on community verification', () => {
  const benefit = { phase: 'renewal', dueAt: 100, evidence: 'submitted' } as const;
  assert.equal(dueBenefitUnverified([benefit], 99), false);
  assert.equal(dueBenefitUnverified([benefit], 100), true);
  assert.equal(dueBenefitUnverified([{ ...benefit, evidence: 'rejected' }], 101), true);
  assert.equal(dueBenefitUnverified([{ ...benefit, evidence: 'verified' }], 101), false);
  assert.equal(dueBenefitUnverified([{ ...benefit, phase: 'pre-access', dueAt: null }], 101), false);
});

test('negotiation enforces agreement revisions, role boundaries, renewal deadlines and offline refusals', async () => {
  let time = Date.UTC(2026, 11, 10);
  const server = createGateway(() => time);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address === 'object');
    const origin = `http://127.0.0.1:${address.port}`;

    async function api(path: string, token?: string, body?: object) {
      const response = await fetch(origin + path, {
        method: body ? 'POST' : 'GET',
        headers: token ? { Authorization: 'Bearer ' + token } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, payload: await response.json() };
    }
    const { payload: demo } = await api('/api/sessions', undefined, { scenario: 'negotiation' });
    const { payload: other } = await api('/api/sessions', undefined, { scenario: 'negotiation' });
    const scope = { datasetId: 'fictional-reference', purpose: 'academic', durationMinutes: 1, onwardSharing: false };
    const legacy = await api('/api/requests/academic/authorization', demo.sessionToken, {});
    assert.equal(legacy.status, 403);
    assert.equal((await api('/api/governance', demo.contributorToken)).status, 401);
    assert.equal((await api('/api/governance/submit', demo.communityToken, scope)).status, 403);
    assert.equal((await api('/api/governance/submit', demo.sessionToken, { ...scope, onwardSharing: true })).status, 400);

    const created = await api('/api/governance/submit', demo.sessionToken, scope);
    assert.equal(created.status, 201);
    let current = created.payload;
    async function act(action: string, token: string, status = 200, fields = {}) {
      const result = await api('/api/governance/' + action, token, {
        requestId: current.id, revision: current.revision, ...fields,
      });
      assert.equal(result.status, status, action + ': ' + JSON.stringify(result.payload));
      if (status === 200) current = result.payload;
      if (status === 201) current = result.payload.request;
      return result.payload;
    }

    const startRevision = current.revision;
    await act('issue', demo.custodianToken, 403);
    await act('counter', other.communityToken, 404, { dueInSeconds: 10 });
    await act('counter', demo.communityToken, 200, { dueInSeconds: 10 });
    await act('accept', demo.sessionToken, 409, { revision: startRevision });
    await act('approve', demo.communityToken, 409);
    await act('accept', demo.sessionToken);
    await act('approve', demo.communityToken);
    await act('consult', demo.communityToken, 400, { channels: ['open-meeting'] });
    await act('issue', demo.custodianToken, 403);
    await act('consult', demo.communityToken, 200, { channels: ['open-meeting', 'offline-assisted'] });
    await act('issue', demo.custodianToken, 403);
    await act('clear', demo.communityToken, 403);
    await act('clear', demo.custodianToken);
    await act('issue', demo.custodianToken, 403);
    await act('evidence', demo.sessionToken, 400, { phase: 'pre-access', artifactId: 'unknown' });
    await act('evidence', demo.sessionToken, 200, { phase: 'pre-access', artifactId: 'fictional-findings-plan' });
    await act('verify', demo.sessionToken, 403, { phase: 'pre-access' });
    await act('verify', demo.communityToken, 200, { phase: 'pre-access' });

    const original = await act('issue', demo.custodianToken, 201);
    function retrieve(passport: string, token = demo.sessionToken) {
      return fetch(origin + '/api/repository/fictional-reference/records', {
        headers: { Authorization: 'Bearer ' + token, 'X-Data-Passport': passport },
      });
    }
    const records = await retrieve(original.passport);
    assert.equal(records.status, 200);
    assert.deepEqual(await records.json(), { records: [{ id: 'sample-1', sample: 'Synthetic example A' }] });
    assert.equal((await retrieve(original.passport, other.sessionToken)).status, 403);
    await act('issue', demo.sessionToken, 403);
    await act('issue', demo.custodianToken, 403);

    await act('renew', demo.sessionToken);
    const early = await act('issue', demo.custodianToken, 201);
    assert.equal(Date.parse(early.expiresAt), time + 10_000);
    time += 10_000;
    assert.equal((await retrieve(early.passport)).status, 403);
    await act('renew', demo.sessionToken);
    await act('issue', demo.custodianToken, 403);
    await act('evidence', demo.sessionToken, 200, { phase: 'renewal', artifactId: 'fictional-briefing-receipt' });
    await act('verify', demo.custodianToken, 403, { phase: 'renewal' });
    await act('refuseEvidence', demo.communityToken, 200, { phase: 'renewal' });
    await act('issue', demo.custodianToken, 403);
    await act('evidence', demo.sessionToken, 200, { phase: 'renewal', artifactId: 'fictional-briefing-receipt' });
    await act('issue', demo.custodianToken, 403);
    await act('verify', demo.communityToken, 200, { phase: 'renewal' });
    const renewed = await act('issue', demo.custodianToken, 201);
    assert.equal((await retrieve(renewed.passport)).status, 200);
    assert.equal((await retrieve(original.passport)).status, 403);

    await act('renew', demo.sessionToken);
    const next = await act('issue', demo.custodianToken, 201);
    time += 60_000;
    assert.equal((await retrieve(next.passport)).status, 403);
    await act('renew', demo.sessionToken);
    const newest = await act('issue', demo.custodianToken, 201);
    await act('revoke', demo.custodianToken);
    assert.equal((await retrieve(newest.passport)).status, 403);
    await act('renew', demo.sessionToken);
    const restored = await act('issue', demo.custodianToken, 201);
    await act('reject', demo.communityToken);
    assert.equal((await retrieve(restored.passport)).status, 403);

    await act('renew', demo.sessionToken);
    await act('issue', demo.custodianToken, 403);
    const agreedRevision = current.revision;
    await act('counter', demo.communityToken, 200, { dueInSeconds: 180 });
    await act('verify', demo.communityToken, 409, { phase: 'renewal', revision: agreedRevision });
    await act('accept', demo.sessionToken);
    await act('approve', demo.communityToken);
    await act('consult', demo.communityToken, 200, { channels: ['open-meeting', 'offline-assisted'] });
    await act('clear', demo.custodianToken);
    await act('issue', demo.custodianToken, 403);
    await act('evidence', demo.sessionToken, 200, { phase: 'pre-access', artifactId: 'fictional-findings-plan' });
    await act('verify', demo.communityToken, 200, { phase: 'pre-access' });
    const newTerms = await act('issue', demo.custodianToken, 201);
    assert.equal((await retrieve(newTerms.passport)).status, 200);

    const refused = await api('/api/contributor/withdrawal', demo.contributorToken, {
      eventId: 'ec894e91-a45a-454b-8f17-7a5284fab411', baseVersion: 1, policyVersion: 1, decision: 'refuse',
    });
    assert.equal(refused.payload.outcome, 'applied');
    assert.equal((await retrieve(newTerms.passport)).status, 403);
    await act('renew', demo.sessionToken);
    await act('issue', demo.custodianToken, 403);

    const { payload: view } = await api('/api/governance', demo.communityToken);
    const reasons = view.history.map((entry: { reason: string }) => entry.reason);
    for (const reason of ['consultation_incomplete', 'clearance_missing', 'obligation_unmet',
      'due_benefit_unverified', 'passport_issued', 'release_unavailable']) assert(reasons.includes(reason));
    assert.doesNotMatch(JSON.stringify(view), /demo-1|sample-1|Synthetic example|ec894e91|no_eligible_records/);
    assert.equal((await api('/api/governance', other.communityToken)).payload.request, null);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
