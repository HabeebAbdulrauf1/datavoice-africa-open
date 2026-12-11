import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { createGateway } from '../src/gateway.ts';

test('screen landmarks, live status, keyboard order and narrow layouts remain usable', { timeout: 25_000 }, async () => {
  const server = createGateway(undefined, undefined, { publicDemo: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address === 'object');
    const origin = `http://127.0.0.1:${address.port}`;
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
    try {
      const page = await browser.newPage();
      async function checkReflow() {
        for (const width of [320, 390, 768, 1280]) {
          await page.setViewportSize({ width, height: 768 });
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, String(width));
        }
        await page.setViewportSize({ width: 320, height: 720 });
        await page.evaluate(() => document.documentElement.style.fontSize = '200%');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, '320px with enlarged root text');
        await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
      }

      await page.goto(origin);
      await page.getByRole('heading', { level: 1 }).waitFor();
      await checkReflow();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      assert.equal(await page.locator(':focus').getAttribute('id'), 'main');

      await page.getByRole('link', { name: 'Advanced governance console' }).click();
      await page.getByRole('button', { name: 'Start isolated demo' }).click();
      const submit = page.getByRole('button', { name: 'Submit academic request' });
      await submit.waitFor();
      assert.equal(await submit.evaluate(element => element === document.activeElement), true);
      await checkReflow();

      const created = await fetch(origin + '/api/sessions', { method: 'POST', body: '{"scenario":"guided"}' });
      const { custodianToken } = await created.json();
      const claimed = await fetch(origin + '/api/governance/handoff', {
        method: 'POST', headers: { Authorization: 'Bearer ' + custodianToken },
      });
      const { code } = await claimed.json();
      await page.goto(origin + '/contributor#handoff=' + code);
      await page.getByText('Ready. You can save a refusal').waitFor();
      const language = page.getByLabel('Language');
      await language.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await page.getByRole('heading', { name: 'Commercial use' }).waitFor();
      await page.keyboard.press('Tab');
      assert.equal(await page.locator(':focus').getAttribute('id'), 'withdraw');
      await checkReflow();
      await language.selectOption('pcm');
      assert.equal(await page.locator('html').getAttribute('lang'), 'pcm');
      await checkReflow();
      await page.getByRole('button', { name: 'Stop permission for research' }).click();
      const status = page.getByRole('status').filter({ hasText: 'We still dey wait for receipt.' });
      await status.waitFor();
      assert.equal(await status.getAttribute('aria-atomic'), 'true');
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
    await once(server, 'close');
  }
});
