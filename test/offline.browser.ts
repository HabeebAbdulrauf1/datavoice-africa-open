import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { createGateway } from '../src/gateway.ts';

test('T09/T10: real browser disconnect, offline refresh, lost response, replay and old-passport denial', { timeout: 40_000 }, async () => {
  const server = createGateway();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address === 'object');
    const origin = `http://127.0.0.1:${address.port}`;
    const created = await fetch(origin + '/api/sessions', {
      method: 'POST', body: JSON.stringify({ scenario: 'baseline' }),
    });
    const { sessionToken, contributorToken } = await created.json();
    const headers = { Authorization: `Bearer ${sessionToken}` };
    const issue = (purpose: string) => fetch(origin + `/api/requests/${purpose}/authorization`, {
      method: 'POST', headers,
    });
    const issued = await issue('academic');
    assert.equal(issued.status, 201);
    const { passport, datasetId } = await issued.json();
    const retrieve = () => fetch(origin + `/api/repository/${datasetId}/records`, {
      headers: { ...headers, 'X-Data-Passport': passport },
    });

    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      await page.goto(origin + '/contributor#' + contributorToken);
      await page.getByText('Ready. You can save a refusal').waitFor();
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      assert.equal(new URL(page.url()).hash, '');

      await page.getByText('See examples of academic and commercial use').focus();
      await page.keyboard.press('Enter');
      await page.locator('p[lang="pcm"]').waitFor();
      await page.keyboard.press('Tab');
      const withdraw = page.getByRole('button', { name: 'Withdraw academic permission' });
      assert.equal(await withdraw.evaluate(element => element === document.activeElement), true);
      const bounds = await withdraw.boundingBox();
      assert(bounds && bounds.height >= 44);
      await page.setViewportSize({ width: 320, height: 720 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await context.setOffline(true);
      assert.equal(await page.evaluate(async () => {
        try {
          await fetch('/api/contributor/withdrawal');
          return false;
        } catch {
          return !navigator.onLine;
        }
      }), true);
      await page.keyboard.press('Enter');
      await page.getByText('Locally saved: yes').waitFor();
      await page.getByText('Delivery: pending').waitFor();
      await page.getByText('Acknowledged: no').waitFor();
      assert.equal((await retrieve()).status, 200);
      assert.equal((await issue('commercial')).status, 403);

      await page.getByRole('button', { name: 'Sync saved decision' }).click();
      await page.getByText('Delivery: failed').waitFor();
      await page.reload();
      await page.getByText('Delivery: pending').waitFor();
      await page.getByText('Acknowledged: no').waitFor();

      const endpoint = '**/api/contributor/withdrawal';
      let receivedStatus = 0;
      await page.route(endpoint, async route => {
        // Allow the custodian to commit the decision, then lose the response.
        const upstream = await route.fetch();
        receivedStatus = upstream.status();
        await route.abort('connectionreset');
      }, { times: 1 });
      await context.setOffline(false);
      await page.getByText('Delivery: failed').waitFor();
      assert.equal(receivedStatus, 200);
      assert.equal((await retrieve()).status, 403);
      await page.getByText('Acknowledged: no').waitFor();

      await page.getByRole('button', { name: 'Sync saved decision' }).click();
      await page.getByText('Delivery: synchronized').waitFor();
      await page.getByText('Acknowledged: yes').waitFor();
      assert.equal((await retrieve()).status, 403);
      assert.equal((await issue('commercial')).status, 403);
      await page.reload();
      await page.getByText('Acknowledged: yes').waitFor();

      const cached = await page.evaluate(async () => {
        const cache = await caches.open('datavoice-contributor-shell-v4');
        return (await cache.keys()).map(request => new URL(request.url).pathname).sort();
      });
      assert.deepEqual(cached, ['/contributor', '/contributor-copy.js', '/contributor.css', '/contributor.js', '/queue.js']);
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
    await once(server, 'close');
  }
});
