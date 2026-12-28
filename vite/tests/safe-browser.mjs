// Run from vite after building, with Playwright available on NODE_PATH.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { toFunctionSelector, toEventSelector } from 'viem';

const { chromium } = createRequire(import.meta.url)('playwright');
const selectors = Object.fromEntries(['TOKEN_PRICE()', 'MAX_BATCH_SIZE()', 'MAX_SUPPLY()',
  'totalSupply()', 'balanceOf(address)', 'mint(uint256)'].map(s => [toFunctionSelector(s), s.split('(')[0]]));
const mock = await readFile('tests/wallet.js', 'utf8');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const origin = 'https://mint.test';
const safe = 'https://app.safe.global';
const errors = [];
try {
  for (const scenario of ['extension', 'wrong-network', 'read-only', 'changed', 'rejected',
    'CANCELLED', 'FAILED', 'missing', 'wrong-recipient', 'success', 'untrusted']) {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    page.on('pageerror', e => errors.push(e.message));
    const host = scenario === 'untrusted' ? 'https://app.safe.global.example.org' : safe;
    const loaded = [];
    // Fulfill even the Safe parent locally. No wallet, RPC or website is contacted.
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === host) return route.fulfill({ contentType: 'text/html',
        body: '<iframe width="370" height="800" src="' + origin + '/mint"></iframe>' });
      if (url.origin !== origin) { errors.push(url.href); return route.abort(); }
      loaded.push(url.pathname);
      return route.fulfill({ path: 'dist' + (url.pathname === '/mint' ? '/mint.html' : url.pathname) });
    });
    await page.addInitScript(mock + '\ninstallWallet({selectors:' + JSON.stringify(selectors) + '});');
    if (scenario === 'extension') {
      await page.goto(origin + '/mint');
      await page.getByText('Connect Wallet').click();
      await page.getByText('MetaMask').click();
      await page.waitForFunction(() => !!mock.approve);
      await page.evaluate(() => mock.approve());
      await page.getByRole('button', { name: 'Mint', exact: true }).waitFor();
      assert(!loaded.some(path => path.includes('/safe-')));
    } else {
      await page.addInitScript(({ scenario, transfer }) => {
        if (window !== window.parent) return;
        const safeAddress = '0x' + '1'.repeat(40);
        const safeTxHash = '0x' + 'c'.repeat(64);
        const txHash = '0x' + 'a'.repeat(64);
        mock.received = true;
        mock.outcome = 'success';
        mock.stage = scenario === 'success' ? 'AWAITING_CONFIRMATIONS' :
          ['missing', 'wrong-recipient'].includes(scenario) ? 'SUCCESS' : scenario;
        window.addEventListener('message', async ({ data: { id, method, params }, source, origin }) => {
          let data;
          if (method === 'getSafeInfo') {
            mock.handshake = true;
            data = { safeAddress, chainId: scenario === 'wrong-network' || (scenario === 'changed' && mock.sim) ? 5 : 1,
              threshold: 2, isReadOnly: scenario === 'read-only' };
          } else if (method === 'rpcCall') {
            data = await ethereum.request({ method: params.call, params: params.params });
            if (params.call === 'eth_call' && params.params[0].value) mock.sim = params.params[0];
            if (params.call === 'eth_getTransactionReceipt' && scenario !== 'missing') {
              data.logs = [{ address: mock.sent[0].to, data: '0x', topics: [transfer, '0x' + '0'.repeat(64),
                '0x' + '0'.repeat(24) + (scenario === 'wrong-recipient' ? '2'.repeat(40) : safeAddress.slice(2)), '0x' + '1'.padStart(64, '0')] }];
            }
          } else if (method === 'sendTransactions') {
            mock.sent.push(...params.txs);
            data = { safeTxHash };
          } else if (method === 'getTxBySafeTxHash' && params.safeTxHash === safeTxHash) {
            data = { safeAddress, txStatus: mock.stage, txHash: mock.stage === 'SUCCESS' ? txHash : undefined,
              detailedExecutionInfo: { safeTxHash, confirmations: [{}], confirmationsRequired: 2 } };
          } else throw Error(method);
          source.postMessage({ id, data, version: '1.0.0', success: !(scenario === 'rejected' &&
            method === 'sendTransactions'), error: 'User rejected' }, origin);
        });
      }, { scenario, transfer: toEventSelector('Transfer(address,address,uint256)') });
      await page.clock.install();
      await page.goto(host);
      const frame = page.frameLocator('iframe');
      const propose = frame.getByRole('button', { name: 'Propose mint' });
      if (scenario === 'untrusted') {
        await frame.getByText('Connecting to Safe…').waitFor();
        await page.waitForFunction(() => mock.handshake);
        await page.clock.fastForward(14000);
        await frame.getByText(/Could not connect/).waitFor();
      } else if (scenario === 'wrong-network') await frame.getByText(/Switch Safe/).waitFor();
      else if (scenario === 'read-only') {
        await propose.waitFor();
        assert(await propose.isDisabled());
      } else {
        await propose.click();
        const expected = { changed: /Could not mint/, rejected: /Transaction rejected/, FAILED: /Transaction reverted/,
          CANCELLED: /Proposal cancelled/, missing: /Could not verify/, 'wrong-recipient': /Could not verify/, success: /Waiting for Safe confirmations \(1\/2\)/ };
        await frame.getByText(expected[scenario]).waitFor();
        if (scenario === 'changed') assert.equal(await page.evaluate(() => mock.sent.length), 0);
        else {
          const { sim, sent } = await page.evaluate(() => mock);
          assert.equal(sim.from, '0x' + '1'.repeat(40));
          assert.equal(BigInt(sim.value), 10n ** 16n);
          assert.equal(sim.to.toLowerCase(), '0x5bfbf78d81cd7d255dfa44d9f568375131361775');
          assert.equal(sim.data, toFunctionSelector('mint(uint256)') + '1'.padStart(64, '0'));
          assert.deepEqual(sent, [{ to: sim.to, value: '10000000000000000', data: sim.data }]);
        }
        if (scenario === 'success') {
          assert(await propose.isDisabled());
          assert.equal(await frame.getByText('Etherscan').count(), 0);
          for (const [stage, text] of [['AWAITING_EXECUTION', /Ready to execute/], ['SUCCESS', /Mint confirmed/]]) {
            await page.evaluate(stage => mock.stage = stage, stage);
            await page.clock.fastForward(7000);
            await frame.getByText(text).waitFor();
          }
          assert.equal(await frame.getByText('Etherscan').getAttribute('href'), 'https://etherscan.io/tx/0x' + 'a'.repeat(64));
        }
      }
    }
    await page.close();
    assert.deepEqual(errors, []);
    console.log(scenario, 'ok');
  }
} finally {
  await browser.close();
}
