import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { createGateway } from '../src/gateway.ts';
import { createStagingGate } from '../src/staging.ts';
import { sqliteStore } from '../src/store.ts';

test('new guide leads a first-time visitor through real decisions and offline denial', { timeout: 105_000 }, async () => {
  let time = Date.now();
  const hosted = process.env.DATAVOICE_STAGING_URL;
  const password = hosted ? process.env.DATAVOICE_STAGING_PASSWORD : 'synthetic-browser-test-password';
  assert(password);
  const store = hosted ? undefined : sqliteStore(':memory:');
  const server = store && createGateway(() => time, undefined, { store, publicDemo: true, stagingGate: createStagingGate(password) });
  if (server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }

  try {
    const address = server?.address();
    assert(hosted || (address && typeof address === 'object'));
    const origin = hosted ? new URL(hosted).origin : `http://127.0.0.1:${typeof address === 'object' && address?.port}`;
    if (hosted) assert.equal(new URL(origin).protocol, 'https:');
    assert.equal((await fetch(origin + '/api/sessions')).status, 401);
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.goto(origin);
      await page.getByLabel('Staging password').fill(password);
      await page.getByRole('button', { name: 'Open walkthrough' }).click();
      await Promise.all([
        page.waitForURL('**/demo', { waitUntil: 'load' }),
        page.getByRole('link', { name: 'Start the guided walkthrough' }).click(),
      ]);
      const access = page.locator('#result-label');
      const action = page.locator('#advance');
      const chapter = page.locator('[aria-current=step]');
      const visibleTitle = page.locator('#step-title');
      assert.equal(await visibleTitle.textContent(), 'Meet Amina');
      assert.equal(await chapter.textContent(), '1Meet Amina');
      await page.getByText('Who decides how her information can be used?').waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.getByRole('button').count(), 1);

      async function step(path: string, code: number, next: string) {
        const method = path.includes('/repository/') ? 'GET' : 'POST';
        const response = page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === method);
        await action.click();
        const result = await response;
        assert.equal(result.status(), code);
        await page.getByRole('button', { name: next, exact: true }).waitFor();
        return result;
      }

      await step('/api/sessions', 201, 'Send the academic request');
      await page.getByRole('button', { name: 'Review previous step' }).click();
      await page.getByRole('heading', { name: 'Meet Amina' }).waitFor();
      await page.getByRole('button', { name: 'Return to current step' }).click();
      assert.equal(await chapter.textContent(), '2The request');
      const endpoint = '/api/governance/';
      await step(endpoint + 'submit', 201, 'Propose the community terms');
      await step(endpoint + 'counter', 200, 'Accept the community terms');
      await step(endpoint + 'accept', 200, 'Record consultation');
      await step(endpoint + 'consult', 200, 'Approve the agreed terms');
      await step(endpoint + 'approve', 200, 'Record independent clearance');
      await page.getByText('Approval and consultation recorded', { exact: true }).waitFor();
      await step(endpoint + 'clear', 200, 'Submit the findings plan');
      await page.getByText('Clearance recorded', { exact: true }).waitFor();
      await step(endpoint + 'evidence', 200, 'Verify the findings plan');
      await step(endpoint + 'verify', 200, 'Issue the temporary key');
      await step(endpoint + 'issue', 201, 'Try the temporary key');
      const repository = '/api/repository/fictional-reference/records';
      await step(repository, 200, 'Request more access');
      await access.getByText('Access allowed', { exact: true }).waitFor();
      await step(endpoint + 'renew', 200, 'Check whether access can be renewed');
      if (!hosted) time += 16_000;
      // The browser's display clock progresses between server responses.
      await step(endpoint + 'issue', 403, 'Submit the briefing receipt');
      await access.getByText('Key withheld', { exact: true }).waitFor();
      await step(endpoint + 'evidence', 200, 'Verify the briefing receipt');
      await step(endpoint + 'verify', 200, 'Issue the renewed key');
      await step(endpoint + 'issue', 201, 'Try the renewed key');
      const renewed = await step(repository, 200, 'Prepare the private screen');
      await action.click();
      const online = page.getByRole('radio', { name: 'Withdraw online instead' });
      await online.check();
      await page.getByText('Keep your connection on.', { exact: false }).waitFor();
      await page.getByRole('radio', { name: 'Try withdrawing offline' }).check();
      await page.getByText('Go offline.', { exact: true }).waitFor();
      const popup = page.waitForEvent('popup');
      await page.getByRole('link', { name: 'Open private screen (new tab)' }).click();
      const contributor = await popup;
      await contributor.getByText('Ready. You can save a refusal').waitFor();
      await contributor.waitForFunction(() => navigator.serviceWorker.controller !== null);
      await contributor.context().setOffline(true);
      assert.equal(await contributor.evaluate(() => navigator.onLine), false);
      await contributor.getByRole('button', { name: 'Withdraw academic permission' }).click();
      await contributor.getByText('Delivery: pending').waitFor();
      await contributor.getByText('Acknowledged: no').waitFor();
      await contributor.context().setOffline(false);
      await contributor.getByText('Acknowledged: yes').waitFor();
      await action.click();
      const denied = await step(repository, 403, 'Explore stakeholder workspaces');
      assert.equal(await denied.request().headerValue('x-data-passport'), await renewed.request().headerValue('x-data-passport'));
      await access.getByText('Access denied', { exact: true }).waitFor();
      assert.equal(await page.getByText('Acknowledged: yes').count(), 0);
      await action.click();
      await page.getByRole('heading', { name: 'AI developer' }).waitFor();
      await page.getByRole('button', { name: 'Start workspace session' }).click();
      await page.getByRole('button', { name: 'Submit academic request' }).click();
      await page.getByRole('link', { name: 'Community representative', exact: true }).click();
      await page.getByRole('heading', { name: 'Community representative' }).waitFor();
      await page.getByRole('button', { name: 'Record consultation' }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Submit academic request' }).count(), 0);
      await page.getByRole('link', { name: 'Data custodian', exact: true }).click();
      await page.getByRole('button', { name: 'Record independent clearance' }).waitFor();
      await page.getByRole('link', { name: 'Contributor', exact: true }).click();
      await page.getByText('Your private receipt is available in the contributor screen.').waitFor();
    } finally {
      await browser.close();
    }
  } finally {
    if (server) {
      server.close();
      await once(server, 'close');
      store?.close();
    }
  }
});
