import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium, devices } from 'playwright';
import { createGateway } from '../src/gateway.ts';
import { createStagingGate } from '../src/staging.ts';
import { sqliteStore } from '../src/store.ts';

test('three short cases use real decisions without opening the full lifecycle', { timeout: 120_000 }, async () => {
  const hosted = process.env.DATAVOICE_STAGING_URL;
  const publicReview = Boolean(hosted) && process.env.DATAVOICE_STAGING_PUBLIC === '1';
  const password = hosted ? process.env.DATAVOICE_STAGING_PASSWORD : 'synthetic-short-demo-password';
  assert(publicReview || password);
  const store = hosted ? undefined : sqliteStore(':memory:');
  const server = store && createGateway(Date.now, undefined, {
    store, publicDemo: true, stagingGate: createStagingGate(password!),
  });
  if (server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }
  try {
    const address = server?.address();
    assert(hosted || (address && typeof address === 'object'));
    const origin = hosted ? new URL(hosted).origin
      : `http://127.0.0.1:${typeof address === 'object' && address?.port}`;
    if (hosted) assert.equal(new URL(origin).protocol, 'https:');
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
    try {
      const page = await browser.newPage({ ...devices['Pixel 7'] });
      const sessions = new Set<string>();
      page.on('response', async response => {
        if (new URL(response.url()).pathname === '/api/sessions' && response.status() === 201) {
          sessions.add((await response.json()).sessionToken);
        }
      });
      await page.goto(origin);
      if (!publicReview) {
        await page.getByLabel('Staging password').fill(password!);
        await page.getByRole('button', { name: 'Open walkthrough' }).click();
      } else {
        await page.getByRole('heading', { name: 'What if communities could control how AI uses their data?' }).waitFor();
      }
      await page.getByRole('heading', { name: 'What if communities could control how AI uses their data?' }).waitFor();
      await page.getByText('Their data travels further than their rights.', { exact: true }).waitFor();
      await page.getByRole('heading', { name: 'When communities have little continuing say' }).waitFor();
      await page.getByRole('heading', { name: 'With DataVoice', exact: true }).waitFor();
      await page.getByRole('link', { name: 'Start the guided walkthrough' }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      const result = page.locator('#short-label');
      const setup = page.getByRole('button', { name: 'Set up this case' });
      const requestPath = '/api/governance/';
      const repository = '/api/repository/fictional-reference/records';
      const wait = (path: string, method: string) => page.waitForResponse(response =>
        new URL(response.url()).pathname === path && response.request().method() === method);
      const repositoryGet = () => wait(repository, 'GET');

      await page.getByRole('link', { name: 'Try a 1-minute demo' }).click();
      assert.equal(new URL(page.url()).searchParams.get('case'), 'benefit');
      const withheld = page.waitForResponse(response =>
        new URL(response.url()).pathname === requestPath + 'issue' && response.status() === 403);
      await page.getByRole('button', { name: 'Try to renew access' }).click();
      assert.equal((await withheld).status(), 403);
      await result.getByText('Renewal blocked').waitFor();
      const verified = wait(requestPath + 'verify', 'POST');
      await page.getByRole('button', { name: 'Verify the briefing' }).click();
      assert.equal((await verified).status(), 200);
      await result.getByText('Renewal blocked').waitFor();
      const newKey = wait(requestPath + 'issue', 'POST');
      const renewed = repositoryGet();
      await page.getByRole('button', { name: 'Try renewal again' }).click();
      assert.equal((await newKey).status(), 201);
      assert.equal((await renewed).status(), 200);
      await result.getByText('Renewal approved').waitFor();

      await page.getByRole('link', { name: 'Back to all three demos' }).click();
      await page.getByRole('link', { name: 'Can a community decide how its data is used?' }).click();
      const before = wait(requestPath + 'issue', 'POST');
      await setup.click();
      assert.equal((await before).status(), 403);
      await result.getByText('Waiting for the community').waitFor();
      const reject = wait(requestPath + 'reject', 'POST');
      const refused = wait(requestPath + 'issue', 'POST');
      await page.getByRole('button', { name: 'Refuse this request' }).click();
      assert.equal((await reject).status(), 200);
      assert.equal((await refused).status(), 403);
      await result.getByText('Community refused · No access').waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'short-label');
      await page.getByText('The community declined the request. The university received no data.').waitFor();

      await page.getByRole('link', { name: 'Start this case again' }).click();
      await setup.click();
      const allowed = repositoryGet();
      await page.getByRole('button', { name: 'Approve this request' }).click();
      assert.equal((await allowed).status(), 200);
      await result.getByText('Access allowed under these terms').waitFor();

      await page.getByRole('link', { name: 'Offline choice' }).click();
      const original = repositoryGet();
      await setup.click();
      const originalResponse = await original;
      assert.equal(originalResponse.status(), 200);
      await result.getByText('Access allowed').waitFor();
      await page.getByRole('radio', { name: 'Stay connected' }).check();
      await page.getByText('In the private tab, select', { exact: false }).waitFor();
      await page.getByRole('radio', { name: 'Try with a real disconnection' }).check();
      const popup = page.waitForEvent('popup');
      await page.getByRole('link', { name: 'Open the private tab' }).click();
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
      const blocked = repositoryGet();
      await page.getByRole('button', { name: 'Check the same key again' }).click();
      const blockedResponse = await blocked;
      assert.equal(blockedResponse.status(), 403);
      assert.equal(await blockedResponse.request().headerValue('x-data-passport'),
        await originalResponse.request().headerValue('x-data-passport'));
      await result.getByText('The same key can no longer get a record').waitFor();
      assert.equal(await page.locator('#action-context').textContent(), '');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'short-label');
      assert.equal(sessions.size, 4);
      assert.equal(await page.getByText('Acknowledged: yes').count(), 0);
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
