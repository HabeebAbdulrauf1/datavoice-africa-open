import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { createGateway } from '../src/gateway.ts';

test('shared-device handoff preserves pending decisions, isolates the next contributor and localizes controls', { timeout: 35_000 }, async () => {
  const server = createGateway();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address === 'object');
    const origin = `http://127.0.0.1:${address.port}`;
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
    try {
      const context = await browser.newContext({ viewport: { width: 320, height: 720 } });
      const page = await context.newPage();
      await page.goto(origin);
      await page.keyboard.press('Tab');
      assert.equal(await page.locator(':focus').textContent(), 'Skip to content');
      const landing = await page.getByRole('main').ariaSnapshot();
      assert.match(landing, /heading "What if communities could control how AI uses their data\?"/);
      assert.match(landing, /link "Start the guided walkthrough"/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.getByRole('link', { name: 'Advanced governance console' }).click();
      await page.getByRole('button', { name: 'Start isolated demo' }).click();
      await page.getByRole('button', { name: 'Submit academic request' }).waitFor();
      assert.equal(await page.locator(':focus').textContent(), 'Submit academic request');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      async function handoffLink() {
        const session = await fetch(origin + '/api/sessions', {
          method: 'POST', body: JSON.stringify({ scenario: 'guided' }),
        });
        const { custodianToken } = await session.json();
        const handoff = await fetch(origin + '/api/governance/handoff', {
          method: 'POST', headers: { Authorization: 'Bearer ' + custodianToken },
        });
        assert.equal(handoff.status, 201);
        return origin + '/contributor#handoff=' + (await handoff.json()).code;
      }

      const first = await handoffLink();
      const second = await handoffLink();
      await page.goto(first);
      await page.getByText('Ready. You can save a refusal').waitFor();
      assert.equal(new URL(page.url()).hash, '');
      await page.getByLabel('Language').selectOption('pcm');
      assert.equal(await page.locator('html').getAttribute('lang'), 'pcm');
      await page.getByRole('heading', { name: 'Wetin you choose for research use' }).waitFor();
      await page.getByText('See example for research and business use').click();
      await page.getByRole('heading', { name: 'Use for business' }).waitFor();
      assert.match(await page.getByRole('main').ariaSnapshot(), /button "Stop permission for research"/);
      await page.getByLabel('Language wey you want').selectOption('en');
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

      await context.setOffline(true);
      await page.getByRole('button', { name: 'Withdraw academic permission' }).click();
      await page.getByText('Delivery: pending').waitFor();
      await page.getByRole('button', { name: 'Finish and clear this device' }).click();
      await page.getByText('A saved decision is waiting for a receipt.').waitFor();
      await page.goto(second);
      await page.getByText('Finish clearing the previous session').waitFor();
      await page.getByText('Locally saved: yes').waitFor();
      await page.getByText('Acknowledged: no').waitFor();

      await context.setOffline(false);
      await page.getByText('Acknowledged: yes').waitFor();
      const savedContext = await page.evaluate(() => sessionStorage.getItem('datavoice-contributor'));
      await page.getByRole('button', { name: 'Finish and clear this device' }).click();
      await page.getByText('This contributor session is closed on this device.').waitFor();
      assert.equal(await page.evaluate(() => sessionStorage.getItem('datavoice-contributor')), null);
      assert.equal(await page.getByRole('button', { name: 'Withdraw academic permission' }).isVisible(), false);
      const old = JSON.parse(savedContext!);
      const request = await fetch(origin + '/api/contributor/withdrawal', {
        headers: { Authorization: 'Bearer ' + old.token },
      });
      assert.equal(request.status, 401);

      await page.goto(second);
      await page.getByText('Ready. You can save a refusal').waitFor();
      await page.getByText('Locally saved: no').waitFor();
      await page.getByText('Acknowledged: no').waitFor();
      const next = await page.evaluate(() => JSON.parse(sessionStorage.getItem('datavoice-contributor')!));
      assert.notEqual(next.queueId, old.queueId);
      assert.notEqual(next.token, old.token);
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
    await once(server, 'close');
  }
});
