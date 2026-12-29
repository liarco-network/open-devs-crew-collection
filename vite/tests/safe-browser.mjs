// Run after building. Use an isolated browser context with no network access.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { toFunctionSelector, toEventSelector } from 'viem';

const selectors = Object.fromEntries(['TOKEN_PRICE()', 'MAX_BATCH_SIZE()', 'MAX_SUPPLY()',
  'totalSupply()', 'balanceOf(address)', 'mint(uint256)'].map(s => [toFunctionSelector(s), s.split('(')[0]]));
const mock = await readFile('tests/wallet.js', 'utf8');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const origin = 'https://mint.test';
const safe = 'https://app.safe.global';
const errors = [];
const hintCases = ['early-candidate', 'changed-nonce', 'unseen'];
const droppedCases = [...hintCases, 'dropped', 'dropped-cancel', 'dropped-block'];
const candidateCases = ['candidate-first', 'original-first', 'candidate-then-revert'];
const overlapCases = [...candidateCases, 'poll-first', 'empty-first', 'final-first', 'expired-poll'];
const deadlineCases = ['rpc-error', 'rpc-hang', 'late-success', 'late-revert'];
const extensionCases = [...overlapCases, ...deadlineCases, ...droppedCases, 'extension', 'repriced', 'cancelled', 'replaced', 'repriced-revert', 'timeout', 'dropped-retry'];
try {
  for (const scenario of [...extensionCases, 'wrong-network', 'read-only', 'changed',
    'rejected', 'legacy-rejection', 'uncertain', 'switch',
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
    if (extensionCases.includes(scenario)) {
      await page.clock.install();
      await page.goto(origin + '/mint');
      await page.getByText('Connect Wallet').click();
      await page.getByText('MetaMask').click();
      await page.waitForFunction(() => !!mock.approve);
      await page.evaluate(() => mock.approve());
      await page.getByRole('button', { name: 'Mint', exact: true }).waitFor();
      assert(!loaded.some(path => path.includes('/safe-') && path.endsWith('.js')));
      const mint = page.getByRole('button', { name: 'Mint', exact: true });
      await mint.click();
      await page.waitForFunction(() => !!mock.send);
      if (droppedCases.includes(scenario)) {
        await page.evaluate(scenario => {
          mock.dropped = ['early-candidate', 'changed-nonce'].includes(scenario) ? 'unseen' :
            scenario === 'dropped-block' ? 'block' : scenario;
          mock.replacement = scenario === 'dropped-cancel' ? 'cancelled' : 'repriced';
          mock.outcome = 'success';
        }, scenario);
      }
      if (deadlineCases.includes(scenario)) {
        await page.evaluate(scenario => {
          if (scenario.startsWith('late-')) mock.dropped = 'late';
          else mock.receiptMode = scenario.slice(4);
        }, scenario);
      }
      if (overlapCases.includes(scenario)) {
        await page.evaluate(scenario => {
          mock.heldReceipts = [];
          if (scenario.startsWith('candidate-') || scenario === 'original-first') {
            mock.dropped = 'unseen';
            mock.holdAfterLookup = true;
          }
          // Exercise both the direct receipt read and viem's first polling read.
          mock.skipFirst = scenario === 'poll-first';
        }, scenario);
      }
      await page.evaluate(() => mock.send());
      await page.waitForFunction(() => !!mock.poll);
      await page.evaluate(() => mock.poll());
      if (overlapCases.includes(scenario)) {
        const release = (index, result) => page.evaluate(([i, outcome]) => mock.heldReceipts[i](outcome), [index, result]);
        await page.waitForFunction(() => mock.heldReceipts.length === 1);
        await page.clock.fastForward(176000);
        await page.waitForFunction(() => mock.heldReceipts.length === 2);
        if (candidateCases.includes(scenario)) {
          assert.deepEqual(await page.evaluate(() => mock.heldHashes),
            ['0x' + 'd'.repeat(64), '0x' + 'a'.repeat(64)]);
          if (scenario === 'original-first') {
            await release(1, 'success');
            await page.getByText(/Mint confirmed/).waitFor();
            await release(0, 'success');
          } else {
            await release(0, 'success');
            await page.clock.fastForward(1000);
            assert(await mint.isDisabled());
            assert.equal(await page.getByText(/Possible replacement/).count(), 0);
            await release(1, scenario === 'candidate-first' ? 'success' : 'reverted');
          }
        } else if (scenario === 'poll-first') {
          await release(0, 'success');
          await page.getByText(/Mint confirmed/).waitFor();
          await release(1, 'pending');
        } else if (scenario === 'empty-first') {
          await release(1, 'pending');
          await page.clock.fastForward(1000);
          await release(0, 'reverted');
        } else if (scenario === 'final-first') {
          await release(1, 'success');
          await page.getByText(/Mint confirmed/).waitFor();
          await release(0, 'reverted');
        } else {
          await page.clock.fastForward(5000);
          await page.getByText(/Confirmation timed out/).waitFor();
          await page.getByText('Check again').click();
          await page.waitForFunction(() => mock.heldReceipts.length === 3);
          await release(0, 'success');
          await release(1, 'success');
          await page.clock.fastForward(100);
          assert(await mint.isDisabled());
          assert.equal(await page.getByText(/Mint confirmed/).count(), 0);
          await release(2, 'reverted');
        }
      } else if (deadlineCases.includes(scenario)) {
        if (scenario.startsWith('late-')) {
          await page.waitForFunction(() => !!mock.lookup);
          await page.evaluate(scenario => mock.outcome = scenario === 'late-success' ? 'success' : 'reverted', scenario);
        } else if (scenario === 'rpc-error') {
          await page.getByText(/Receipt unavailable/).waitFor();
          await page.clock.fastForward(5000);
          await page.waitForFunction(() => mock.receiptQueries >= 2);
        } else {
          await page.waitForFunction(() => !!mock.resume);
        }
        await page.clock.fastForward(165000);
        assert.equal(await page.getByText(/Confirmation timed out/).count(), 0);
        const before = await page.evaluate(() => mock.receiptQueries);
        await page.clock.fastForward(11000);
        await page.waitForFunction(n => mock.receiptQueries > n, before);
        await page.clock.fastForward(5000);
        if (scenario.startsWith('rpc-')) {
          await page.getByText(/Confirmation timed out/).waitFor();
          assert(await mint.isDisabled());
          const stopped = await page.evaluate(() => mock.receiptQueries);
          await page.clock.fastForward(12000);
          assert.equal(await page.evaluate(() => mock.receiptQueries), stopped);
          await page.evaluate(() => {
            mock.receiptMode = null;
            mock.outcome = 'success';
            mock.resume?.();
          });
          await page.getByText('Check again').click();
        }
      } else if (droppedCases.includes(scenario)) {
        await page.waitForFunction(() => !!mock.lookup);
        assert.deepEqual(await page.evaluate(() => mock.lookup),
          ['0x' + '1'.repeat(40), hintCases.includes(scenario) ? '0x1' : '0x7']);
        assert.equal(await page.evaluate(() => mock.sent[0].nonce), undefined);
        if (hintCases.includes(scenario)) {
          await page.waitForFunction(() => mock.candidateReturned);
          await page.clock.fastForward(scenario === 'unseen' ? 176000 : 5000);
          assert.equal(await page.getByText(/Possible replacement/).count(), 0);
          assert(await mint.isDisabled());
          assert.equal(await page.getByText('Etherscan', { exact: true }).getAttribute('href'),
            'https://etherscan.io/tx/0x' + 'a'.repeat(64));
          if (scenario === 'early-candidate') await page.evaluate(() => mock.replacement = null);
          if (scenario === 'changed-nonce') {
            await page.evaluate(() => {
              mock.dropped = false;
              mock.replacement = null;
              mock.outcome = 'pending';
            });
            await page.clock.fastForward(5000);
            await page.waitForFunction(() => mock.scanned);
            await page.clock.fastForward(171000);
            await page.getByText(/Confirmation timed out/).waitFor();
            assert(await mint.isDisabled());
            assert.equal(await page.getByText('Etherscan', { exact: true }).getAttribute('href'),
              'https://etherscan.io/tx/0x' + 'a'.repeat(64));
            await page.evaluate(() => mock.outcome = 'success');
            await page.getByText('Check again').click();
          }
        }
      } else {
        await page.getByText('Pending confirmation…').waitFor();
        await page.waitForFunction(() => mock.scanned);
      }
      if (scenario === 'timeout' || scenario === 'dropped-retry') {
        await page.clock.fastForward(181000);
        await page.getByText(/Confirmation timed out/).waitFor();
        assert(await mint.isDisabled());
        await page.evaluate(scenario => {
          mock.outcome = 'success';
          if (scenario === 'dropped-retry') {
            mock.dropped = 'dropped';
            mock.replacement = 'repriced';
          }
        }, scenario);
        await page.getByText('Check again').click();
        if (scenario === 'dropped-retry') {
          await page.waitForFunction(() => !!mock.lookup);
          assert.equal(await page.evaluate(() => mock.lookup[1]), '0x7');
        }
      }
      if (['extension', 'repriced', 'cancelled', 'replaced', 'repriced-revert'].includes(scenario)) await page.evaluate(scenario => {
        mock.outcome = scenario === 'repriced-revert' ? 'reverted' : 'success';
        if (scenario !== 'extension') mock.replacement = scenario;
      }, scenario);
      await page.clock.fastForward(5000);
      const expected = { 'candidate-then-revert': /Transaction reverted/, 'empty-first': /Transaction reverted/, 'expired-poll': /Transaction reverted/,
        'late-revert': /Transaction reverted/, 'dropped-cancel': /Transaction cancelled/, unseen: /Possible replacement/,
        cancelled: /Transaction cancelled/, replaced: /Transaction replaced/,
        'repriced-revert': /Transaction reverted/ };
      await page.getByText(expected[scenario] ?? /Mint confirmed/).waitFor();
      const finalHash = '0x' + ([...overlapCases, ...deadlineCases, 'extension', 'timeout', 'early-candidate', 'changed-nonce'].includes(scenario) ? 'a' : 'd').repeat(64);
      assert.equal(await page.getByText('Etherscan', { exact: true }).getAttribute('href'),
        'https://etherscan.io/tx/' + finalHash);
      assert.equal(await mint.isEnabled(), scenario !== 'unseen');
      assert.deepEqual(await page.evaluate(() => mock.errors), []);
      assert.equal(await page.evaluate(() => mock.sent.length), 1);
    } else {
      await page.addInitScript(({ scenario, transfer }) => {
        if (window !== window.parent) return;
        const safeAddress = '0x' + '1'.repeat(40);
        const safeTxHash = '0x' + 'c'.repeat(64);
        const txHash = '0x' + 'a'.repeat(64);
        mock.received = true;
        mock.outcome = 'success';
        mock.info = { safeAddress, chainId: scenario === 'wrong-network' ? 5 : 1,
          threshold: 2, isReadOnly: scenario === 'read-only' };
        mock.stage = ['success', 'switch'].includes(scenario) ? 'AWAITING_CONFIRMATIONS' :
          ['missing', 'wrong-recipient'].includes(scenario) ? 'SUCCESS' : scenario;
        window.addEventListener('message', async ({ data: { id, method, params }, source, origin }) => {
          let data;
          if (method === 'getSafeInfo') {
            mock.handshake = true;
            data = scenario === 'changed' && mock.sim ? { ...mock.info, chainId: 5 } : mock.info;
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
          const error = method === 'sendTransactions' && { rejected: 'Transaction was rejected',
            'legacy-rejection': 'User rejected', uncertain: 'Lost connection' }[scenario];
          source.postMessage({ id, data, version: '1.0.0', success: !error, error }, origin);
        });
      }, { scenario, transfer: toEventSelector('Transfer(address,address,uint256)') });
      await page.clock.install();
      await page.goto(host);
      const frame = page.frameLocator('iframe');
      const propose = frame.getByRole('button', { name: 'Propose mint' });
      async function changeSafe(info) {
        await page.evaluate(info => Object.assign(mock.info, info), info);
        await page.clock.fastForward(7000);
      }
      if (scenario === 'untrusted') {
        await frame.getByText('Connecting to Safe…').waitFor();
        await page.waitForFunction(() => mock.handshake);
        await page.clock.fastForward(14000);
        await frame.getByText(/Could not connect/).waitFor();
      } else if (scenario === 'wrong-network') {
        await frame.getByText(/Switch Safe/).waitFor();
        await changeSafe({ chainId: 1 });
        await propose.waitFor();
        assert(await propose.isEnabled());
      } else if (scenario === 'read-only') {
        await propose.waitFor();
        assert(await propose.isDisabled());
        await changeSafe({ isReadOnly: false, threshold: 3 });
        await frame.getByText(/Required confirmations: 3/).waitFor();
        assert(await propose.isEnabled());
        await changeSafe({ isReadOnly: true });
        await frame.getByText(/Read-only access/).waitFor();
        assert(await propose.isDisabled());
      } else {
        await propose.click();
        const expected = { 'legacy-rejection': /Transaction rejected/, uncertain: /Proposal status unknown/,
          switch: /Waiting for Safe confirmations/, changed: /Could not mint/, rejected: /Transaction rejected/, FAILED: /Transaction reverted/,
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
        if (['rejected', 'legacy-rejection'].includes(scenario)) assert(await propose.isEnabled());
        if (scenario === 'uncertain') assert(await propose.isDisabled());
        if (scenario === 'switch') {
          await changeSafe({ safeAddress: '0x' + '2'.repeat(40) });
          await frame.getByText('0x' + '2'.repeat(40)).waitFor();
          assert(await propose.isEnabled());
          await changeSafe({ safeAddress: '0x' + '1'.repeat(40), isReadOnly: true });
          await frame.getByText(/Waiting for Safe confirmations/).waitFor();
          assert.equal(await page.evaluate(() => mock.sent.length), 1);
        }
        if (['success', 'switch'].includes(scenario)) {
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
