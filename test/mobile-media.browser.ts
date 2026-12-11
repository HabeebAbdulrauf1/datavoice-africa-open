import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium, devices } from 'playwright';
import { createGateway } from '../src/gateway.ts';
import { createStagingGate } from '../src/staging.ts';

test('protected explainer plays inline and seeks on a mobile viewport', { timeout: 65_000 }, async () => {
  const hosted = process.env.DATAVOICE_STAGING_URL;
  const publicReview = Boolean(hosted) && process.env.DATAVOICE_STAGING_PUBLIC === '1';
  const password = hosted ? process.env.DATAVOICE_STAGING_PASSWORD : 'synthetic-media-test-password';
  assert(publicReview || password);
  const server = hosted ? undefined : createGateway(Date.now, undefined, {
    publicDemo: true, stagingGate: createStagingGate(password!),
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
    const signedOut = await fetch(origin + '/datavoice-explainer.mp4', { redirect: 'manual' });
    assert.equal(signedOut.status, publicReview ? 200 : 303);
    await signedOut.body?.cancel();

    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
    try {
      const context = await browser.newContext({ ...devices['Pixel 7'] });
      const page = await context.newPage();
      let mediaRequests = 0;
      page.on('request', request => {
        if (new URL(request.url()).pathname === '/datavoice-explainer.mp4') mediaRequests++;
      });
      await page.goto(origin);
      if (!publicReview) {
        await page.getByLabel('Staging password').fill(password!);
        await page.getByRole('button', { name: 'Open walkthrough' }).click();
      } else {
        await page.getByRole('heading', { name: 'What if communities could control how AI uses their data?' }).waitFor();
      }
      await page.getByRole('contentinfo').getByText('Project by Habeeb Abdulrauf · © 2026 Habeeb Abdulrauf', { exact: true }).waitFor();
      const links = page.locator('#try .try-grid a');
      assert.deepEqual(await links.evaluateAll(items => items.map(item => item.getAttribute('href'))),
        ['/try?case=community', '/try?case=benefit', '/try?case=offline']);
      const heading = page.getByRole('heading', { name: 'Watch how it works' });
      await page.getByRole('link', { name: 'Watch the explainer' }).tap();
      await heading.waitFor();
      const video = page.locator('video');
      const inline = await video.evaluate((element: HTMLVideoElement) => ({
        controls: element.controls, inline: element.playsInline, autoplay: element.autoplay, preload: element.preload,
      }));
      assert.deepEqual(inline, { controls: true, inline: true, autoplay: false, preload: 'none' });
      assert.equal(mediaRequests, 0);

      // Decode and play the actual audio/video asset rather than just checking a link.
      await video.evaluate(async (element: HTMLVideoElement) => {
        element.muted = true;
        await element.play();
      });
      await page.waitForFunction(() => {
        const element = document.querySelector('video');
        return element && !element.paused && element.currentTime > .2 && element.videoWidth > 0;
      });
      await video.evaluate((element: HTMLVideoElement) => { element.currentTime = 60; });
      await page.waitForFunction(() => {
        const element = document.querySelector('video');
        return element && !element.seeking && element.currentTime >= 60;
      });
      await video.evaluate((element: HTMLVideoElement) => element.pause());

      // Use the signed-in page's cookie for the range request. Staging remains gated.
      const range = await page.evaluate(async () => {
        const response = await fetch('/datavoice-explainer.mp4', { headers: { Range: 'bytes=0-31' } });
        return { status: response.status, length: (await response.arrayBuffer()).byteLength,
          range: response.headers.get('content-range') };
      });
      assert.equal(range.status, 206);
      assert.equal(range.length, 32);
      assert.match(range.range ?? '', /^bytes 0-31\/\d+$/);

      for (const width of [320, 390, 430, 768]) {
        await page.setViewportSize({ width, height: 844 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `Width ${width}`);
        const bounds = await video.boundingBox();
        assert(bounds && bounds.width <= width);
      }
      await page.getByText('Read the video transcript', { exact: true }).tap();
      await page.locator('#watch').getByText('The optional full walkthrough connects all these decisions', { exact: false }).waitFor();
    } finally {
      await browser.close();
    }
  } finally {
    if (server) {
      server.close();
      await once(server, 'close');
    }
  }
});
