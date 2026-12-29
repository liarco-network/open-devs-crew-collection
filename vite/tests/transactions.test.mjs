import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { createClient, custom } from 'viem';
import { trackReceipt } from '../scripts/transactions.ts';
import { canSubmit } from '../scripts/mintStatus.ts';
import { installWallet } from './wallet.js';

const original = '0x' + 'a'.repeat(64);
const candidate = '0x' + 'd'.repeat(64);

async function monitoring(t, { hint = false, skipFirst = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const target = {};
  installWallet({ legacy: true }, target);
  const getClient = async () => createClient({ transport: custom(target.ethereum, { retryCount: 0 }) });
  const { mock } = target;
  const mint = { hash: original, from: '0x' + '1'.repeat(40), to: '0x' + '3'.repeat(40),
    value: 1n, input: '0x1234', nonce: 1, observed: false };
  mock.sent.push({ to: mint.to, data: mint.input, value: '0x1' });
  const reads = [];
  Object.assign(mock, { received: true, heldReceipts: reads, skipFirst,
    dropped: hint && 'unseen', holdAfterLookup: hint });
  const updates = [];
  async function start() {
    const stop = trackReceipt(mint, getClient, status => updates.push(status));
    t.after(stop);
    await flush();
  }
  async function tick(ms) {
    t.mock.timers.tick(ms);
    await flush();
  }
  async function release(index, outcome) {
    reads[index].resolve(outcome);
    await flush();
  }
  await start();
  assert.equal(reads.length, 1);
  await tick(175_000);
  assert.deepEqual(reads.map(read => read.hash), [hint ? candidate : original, original]);
  return { start, tick, updates, release, reads };
}

for (const { name, hint, skipFirst, first, second, expected } of [
  { name: 'poll before empty final read', skipFirst: true, first: [0, 'success'], second: [1, 'pending'], expected: 'success' },
  { name: 'empty final read before poll', first: [1, 'pending'], second: [0, 'reverted'], expected: 'reverted' },
  { name: 'final read before stale poll', first: [1, 'success'], second: [0, 'reverted'], expected: 'success' },
  { name: 'candidate before original', hint: true, first: [0, 'success'], second: [1, 'success'], expected: 'success' },
  { name: 'original before candidate', hint: true, first: [1, 'success'], second: [0, 'success'], expected: 'success' },
  { name: 'candidate before revert', hint: true, first: [0, 'success'], second: [1, 'reverted'], expected: 'reverted' },
]) {
  test(name, async t => {
    const { tick, updates, release } = await monitoring(t, { hint, skipFirst });
    await release(...first);
    await tick(1000);
    if (first[1] === 'pending' || (hint && first[0] === 0)) {
      assert.ok(updates.every(({ phase }) => !canSubmit(phase) && phase !== 'possible'));
    } else assert.deepEqual(updates.at(-1), { phase: expected, hash: original });
    await release(...second);
    await tick(5000);
    const initial = hint || skipFirst ? [{ phase: 'pending', hash: original }] : [];
    assert.deepEqual(updates, [...initial, { phase: expected, hash: original }]);
  });
}

test('expired poll and final read cannot complete a new receipt check', async t => {
  const { tick, updates, release, start, reads } = await monitoring(t);
  await tick(5000);
  assert.deepEqual(updates.pop(), { phase: 'timeout', hash: original });
  await start();
  assert.equal(reads.length, 3);
  await release(0, 'success');
  await release(1, 'success');
  assert.deepEqual(updates, []);
  await release(2, 'reverted');
  assert.deepEqual(updates, [{ phase: 'reverted', hash: original }]);
});
