import { preview } from 'vite';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { button, capture, desktop, mobile, pageFor } from './browser.mjs';

let server;
let origin;
before(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
  origin = 'http://127.0.0.1:' + server.httpServer.address().port;
});
after(async () => { await server?.close(); });

for (const viewport of [desktop, mobile]) {
  for (const route of ['/', '/special-mint-event', '/mint', '/404']) {
    test(route + ' at ' + viewport.width + 'px', async t => {
      const page = await pageFor(t, { viewport, preview: origin });
      assert.equal((await page.goto(origin + route)).status(), 200);
      await page.locator('main').waitFor();
      await capture(page, route.slice(1) || 'index');
      if (route !== '/') return;
      assert.equal(await page.getByText('Mint now!').getAttribute('href'), '/mint');
      if (viewport === desktop) return;
      const menu = button(page, 'Menu');
      await menu.click();
      await page.waitForFunction(() => document.body.style.overflow === 'hidden');
      await capture(page, 'menu');
      await page.setViewportSize(desktop);
      await page.waitForFunction(() => getComputedStyle(document.body).overflowY !== 'hidden');
      await page.setViewportSize(mobile);
      assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    });
  }
}
