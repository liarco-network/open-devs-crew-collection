import { readFileSync, readdirSync } from 'node:fs';
import { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { toFunctionSelector } from 'viem';
import { installWallet } from './wallet.js';

const selectors = Object.fromEntries(['TOKEN_PRICE()', 'MAX_BATCH_SIZE()', 'MAX_SUPPLY()',
  'totalSupply()', 'balanceOf(address)', 'mint(uint256)'].map(s => [toFunctionSelector(s), s.split('(')[0]]));
export const origin = 'https://mint.test';
export const mobile = { width: 390, height: 844 };
export const desktop = { width: 1440, height: 900 };
export const button = (page, name) => page.getByRole('button', { name, exact: true });
export const explorer = digit => 'https://etherscan.io/tx/0x' + digit.repeat(64);

// Identify the SDK by its handshake method, independently of Vite chunk names.
const sdkFiles = readdirSync('dist/assets').filter(name => name.endsWith('.js') &&
  readFileSync('dist/assets/' + name, 'utf8').includes('getSafeInfo'));

let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROMIUM }); });
after(async () => { await browser?.close(); });

export async function pageFor(t, { host, viewport = mobile, legacy = false, preview } = {}) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport, reducedMotion: 'reduce',
    isMobile: viewport === mobile, hasTouch: viewport === mobile });
  const errors = [];
  let loadedSDK = false;
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
    assert.equal(loadedSDK, !!host, 'Only embedded pages should load the Safe SDK');
  });
  page.setDefaultTimeout(7000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.routeWebSocket('**/*', ws => ws.close());
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === host) return route.fulfill({ contentType: 'text/html',
      body: '<iframe width="370" height="800" src="' + origin + '/mint"></iframe>' });
    if (sdkFiles.some(name => url.pathname === '/assets/' + name)) loadedSDK = true;
    if (preview && url.origin === preview) return route.continue();
    if (url.origin !== origin) { errors.push(url.href); return route.abort(); }
    const file = url.pathname === '/mint' ? '/mint.html' : url.pathname;
    return route.fulfill({ path: 'dist' + file });
  });
  await page.addInitScript(installWallet, { selectors, legacy });
  await page.clock.install();
  return page;
}

export function assertMint(tx, amount) {
  assert.equal(tx.to.toLowerCase(), '0x5bfbf78d81cd7d255dfa44d9f568375131361775');
  assert.equal(tx.data, toFunctionSelector('mint(uint256)') + amount.toString(16).padStart(64, '0'));
  assert.equal(BigInt(tx.value), BigInt(amount) * 10n ** 16n);
}

export async function capture(page, name) {
  if (!process.env.CAPTURES) return;
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => { img.loading = 'eager'; return img.decode(); }));
  });
  const view = page.viewportSize().width === mobile.width ? 'mobile' : 'desktop';
  await page.screenshot({ path: process.env.CAPTURES + '/' + view + '-' + name + '.png',
    fullPage: true, animations: 'disabled' });
}
