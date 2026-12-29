import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toEventSelector } from 'viem';
import { assertMint, button, explorer, pageFor } from './browser.mjs';

async function openSafe(t, scenario, amount = 1) {
  const host = scenario === 'untrusted' ? 'https://app.safe.global.example.org' : 'https://app.safe.global';
  const page = await pageFor(t, { host });
  await page.addInitScript(({ scenario, amount, transfer }) => {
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
          const recipient = scenario === 'wrong-recipient' ? '2'.repeat(40) : safeAddress.slice(2);
          data.logs = Array.from({ length: amount }, (_, i) => ({
            address: mock.sent[0].to, data: '0x', topics: [transfer, '0x' + '0'.repeat(64),
              '0x' + '0'.repeat(24) + recipient, '0x' + (i + 1).toString(16).padStart(64, '0')],
          }));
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
  }, { scenario, amount, transfer: toEventSelector('Transfer(address,address,uint256)') });
  await page.goto(host);
  const frame = page.frameLocator('iframe');
  const propose = frame.getByRole('button', { name: 'Propose mint' });
  async function changeSafe(info) {
    await page.evaluate(info => Object.assign(mock.info, info), info);
    await page.clock.fastForward(7000);
  }
  return { page, frame, propose, changeSafe };
}

test('Safe rejects replies from a lookalike origin', async t => {
  const { page, frame } = await openSafe(t, 'untrusted');
  await frame.getByText('Connecting to Safe…').waitFor();
  await page.waitForFunction(() => mock.handshake);
  await page.clock.fastForward(14000);
  await frame.getByText(/Could not connect/).waitFor();
});

test('Safe recovers after switching to Ethereum', async t => {
  const { frame, propose, changeSafe } = await openSafe(t, 'wrong-network');
  await frame.getByText(/Switch Safe/).waitFor();
  await changeSafe({ chainId: 1 });
  await propose.waitFor();
  assert(await propose.isEnabled());
});

test('Safe refreshes signer permissions and threshold', async t => {
  const { frame, propose, changeSafe } = await openSafe(t, 'read-only');
  await propose.waitFor();
  assert(await propose.isDisabled());
  await changeSafe({ isReadOnly: false, threshold: 3 });
  await frame.getByText(/Required confirmations: 3/).waitFor();
  assert(await propose.isEnabled());
  await changeSafe({ isReadOnly: true });
  await frame.getByText(/Read-only access/).waitFor();
  assert(await propose.isDisabled());
});

test('Safe changes during simulation prevent submission', async t => {
  const { page, frame, propose } = await openSafe(t, 'changed');
  await propose.click();
  await frame.getByText(/Could not mint/).waitFor();
  assert.equal(await page.evaluate(() => mock.sent.length), 0);
});

async function submit(t, scenario, amount, message) {
  const context = await openSafe(t, scenario, amount);
  const { page, frame, propose } = context;
  if (amount === 2) await button(frame, 'Increase quantity').click();
  await propose.click();
  await frame.getByText(message).waitFor();
  const { sim, sent } = await page.evaluate(() => mock);
  assert.equal(sim.from, '0x' + '1'.repeat(40));
  assertMint(sim, amount);
  assert.deepEqual(sent, [{ to: sim.to, value: BigInt(sim.value).toString(), data: sim.data }]);
  return context;
}

for (const [scenario, message, locked] of [
  ['rejected', /Transaction rejected/, false],
  ['legacy-rejection', /Transaction rejected/, false],
  ['uncertain', /Proposal status unknown/, true],
  ['FAILED', /Transaction reverted/, false],
  ['CANCELLED', /Proposal cancelled/, false],
  ['missing', /Could not verify/, true],
  ['wrong-recipient', /Could not verify/, true],
]) {
  test('Safe proposal: ' + scenario, async t => {
    const { propose } = await submit(t, scenario, 1, message);
    assert.equal(await propose.isDisabled(), locked);
  });
}

for (const [scenario, amount] of [['success', 1], ['switch', 2]]) {
  test('Safe execution: ' + scenario, async t => {
    const { page, frame, propose, changeSafe } = await submit(t, scenario, amount, /Waiting for Safe confirmations \(1\/2\)/);
    if (scenario === 'switch') {
      await changeSafe({ safeAddress: '0x' + '2'.repeat(40) });
      await frame.getByText('0x' + '2'.repeat(40)).waitFor();
      assert(await propose.isEnabled());
      await changeSafe({ safeAddress: '0x' + '1'.repeat(40), isReadOnly: true });
      await frame.getByText(/Waiting for Safe confirmations/).waitFor();
      assert.equal(await page.evaluate(() => mock.sent.length), 1);
      await frame.getByText(/0.02 ETH/).waitFor();
    }
    assert(await propose.isDisabled());
    assert.equal(await frame.getByText('Etherscan').count(), 0);
    for (const [stage, text] of [['AWAITING_EXECUTION', /Ready to execute/], ['SUCCESS', /Mint confirmed/]]) {
      await page.evaluate(stage => mock.stage = stage, stage);
      await page.clock.fastForward(7000);
      await frame.getByText(text).waitFor();
    }
    assert.equal(await frame.getByText('Etherscan').getAttribute('href'), explorer('a'));
  });
}
