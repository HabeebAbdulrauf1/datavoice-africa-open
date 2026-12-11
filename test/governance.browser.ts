import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { createGateway } from '../src/gateway.ts';
import { sqliteStore } from '../src/store.ts';
import { createStagingGate } from '../src/staging.ts';

test('facilitator negotiates conditions and renews only after community verifies due evidence', { timeout: 90_000 }, async () => {
  let now = Date.UTC(2026, 11, 10);
  const hosted = process.env.DATAVOICE_STAGING_URL;
  const password = hosted ? process.env.DATAVOICE_STAGING_PASSWORD : 'synthetic-browser-test-password';
  assert(password, 'Set DATAVOICE_STAGING_PASSWORD for the remote browser check');
  if (hosted) assert.equal(new URL(hosted).protocol, 'https:');
  const store = hosted ? undefined : sqliteStore(':memory:');
  const server = store && createGateway(() => now, undefined, {
    store, publicDemo: true, stagingGate: createStagingGate(password),
  });
  if (server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }
  try {
    const address = server?.address();
    assert(hosted || (address && typeof address === 'object'));
    const origin = hosted ? new URL(hosted).origin : `http://127.0.0.1:${typeof address === 'object' && address?.port}`;
    assert.equal((await fetch(origin + '/api/sessions')).status, 401);
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
    try {
      const page = await browser.newPage();
      await page.goto(origin + '/governance');
      await page.getByLabel('Staging password').fill(password);
      await page.getByRole('button', { name: 'Open walkthrough' }).click();
      await Promise.all([
        page.waitForURL('**/governance', { waitUntil: 'load' }),
        page.getByRole('link', { name: 'Advanced governance console' }).click(),
      ]);
      await page.getByRole('button', { name: 'Start isolated demo' }).click();
      const status = page.getByRole('status');
      await status.getByText('Isolated demo started.').waitFor();
      async function click(name: string, action: string, code = 200) {
        const response = page.waitForResponse(response => response.url().endsWith('/api/governance/' + action)
          && response.request().method() === 'POST');
        await page.getByRole('button', { name, exact: true }).click();
        assert.equal((await response).status(), code, name);
      }
      await click('Submit academic request', 'submit', 201);
      if (hosted) await page.getByLabel('Briefing deadline (seconds from counterproposal)').fill('1');
      await click('Counterpropose deadline', 'counter');
      await click('Accept proposed terms', 'accept');
      await click('Approve agreed terms', 'approve');
      await click('Attest both consultation channels', 'consult');
      await click('Record independent clearance', 'clear');
      await click('Issue or renew passport', 'issue', 403);
      await click('Submit findings plan', 'evidence');
      await click('Verify findings plan', 'verify');
      await click('Issue or renew passport', 'issue', 201);
      await page.getByRole('button', { name: 'Retrieve using current passport' }).click();
      await status.getByText('HTTP 200 · Synthetic example A').waitFor();

      if (hosted) await page.getByText('Community briefing is due.', { exact: true }).waitFor();
      else now += 15_000;
      await click('Request renewal', 'renew');
      await click('Issue or renew passport', 'issue', 403);
      await page.getByRole('listitem').filter({ hasText: 'renewal · due benefit unverified' }).waitFor();
      await click('Submit briefing receipt', 'evidence');
      await click('Reject briefing receipt', 'refuseEvidence');
      await click('Issue or renew passport', 'issue', 403);
      await click('Submit briefing receipt', 'evidence');
      await click('Verify briefing receipt', 'verify');
      await click('Issue or renew passport', 'issue', 201);
      await page.getByRole('listitem').filter({ hasText: 'renewal · passport issued' }).waitFor();

      const retrieved = page.waitForResponse(response => response.url().includes('/api/repository/'));
      await page.getByRole('button', { name: 'Retrieve using current passport' }).click();
      const beforeWithdrawal = await retrieved;
      assert.equal(beforeWithdrawal.status(), 200);
      const passport = await beforeWithdrawal.request().headerValue('x-data-passport');
      assert(passport);
      await click('Prepare contributor handoff', 'handoff', 201);
      const popup = page.waitForEvent('popup');
      await page.getByRole('link', { name: 'Open contributor decision in a new tab' }).click();
      const contributor = await popup;
      await contributor.getByText('Ready. You can save a refusal').waitFor();
      await contributor.waitForFunction(() => navigator.serviceWorker.controller !== null);
      await contributor.context().setOffline(true);
      await contributor.getByRole('button', { name: 'Withdraw academic permission' }).click();
      await contributor.getByText('Delivery: pending').waitFor();
      await contributor.getByText('Acknowledged: no').waitFor();
      await contributor.context().setOffline(false);
      await contributor.getByText('Acknowledged: yes').waitFor();
      const denied = page.waitForResponse(response => response.url().includes('/api/repository/'));
      await page.getByRole('button', { name: 'Retrieve using current passport' }).click();
      const afterWithdrawal = await denied;
      assert.equal(afterWithdrawal.status(), 403);
      assert.equal(await afterWithdrawal.request().headerValue('x-data-passport'), passport);
      await status.getByText('HTTP 403 · access_denied').waitFor();
      await click('Request renewal', 'renew');
      await click('Issue or renew passport', 'issue', 403);
      await page.getByRole('listitem').filter({ hasText: 'renewal · release unavailable' }).waitFor();
    } finally {
      await browser.close();
    }
  } finally {
    if (server) {
      server.close();
      await once(server, 'close');
    }
    store?.close();
  }
});
