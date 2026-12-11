import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFixture } from '../src/fixtures.ts';
import { evaluate } from '../src/policy.ts';

test('individual refusal or a conflicting current decision removes a previously eligible record', () => {
  const fixture = createFixture('baseline');
  const request = fixture.requests[0];
  assert.equal(evaluate(fixture, request).records?.length, 1);
  fixture.contributors[0].decisions.push({ purpose: 'academic', policyVersion: 1, decision: 'refuse' });
  assert.deepEqual(evaluate(fixture, request), { denied: 'no_eligible_records' });
  fixture.contributors[0].decisions.shift();
  assert.deepEqual(evaluate(fixture, request), { denied: 'no_eligible_records' });
});

test('prior versions and different purposes do not supply current permission', () => {
  const fixture = createFixture('baseline');
  fixture.charter.version++;
  assert.deepEqual(evaluate(fixture, fixture.requests[0]), { denied: 'no_eligible_records' });
  fixture.requests[1].collectiveDecision = 'approved';
  fixture.requests[1].consultationComplete = true;
  fixture.requests[1].institutionalClearance = true;
  fixture.charter.version--;
  assert.deepEqual(evaluate(fixture, fixture.requests[1]), { denied: 'no_eligible_records' });
});
