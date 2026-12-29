import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { toEventSelector, padHex, toHex, zeroAddress } from 'viem';
import { confirmsMint } from '../scripts/safeReceipt.ts';
import { trackProposal } from '../scripts/proposals.ts';

const safe = '0x' + '1'.repeat(40);
const collection = '0x5bfbf78d81cd7d255dfa44d9f568375131361775';
function transfer(id, address = collection, from = zeroAddress) {
  return { address, data: '0x', topics: [toEventSelector('Transfer(address,address,uint256)'),
    padHex(from), padHex(safe), padHex(toHex(id))] };
}

test('two NFTs require distinct mints from the collection in a successful receipt', () => {
  const logs = [transfer(1), transfer(2)];
  assert.ok(confirmsMint({ status: 'success', logs }, safe, 2));
  assert.equal(confirmsMint({ status: 'reverted', logs }, safe, 2), false);
  for (const extra of [[], [transfer(1)], [transfer(2, safe)], [transfer(2, collection, safe)]]) {
    assert.equal(confirmsMint({ status: 'success', logs: [transfer(1), ...extra] }, safe, 2), false);
  }
});

test('retry Safe status reads after a transient error and ignore results after disconnect', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const updates = [];
  const calls = [];
  const pending = Promise.withResolvers();
  const session = { async status(id, amount) {
    calls.push([id, amount]);
    if (calls.length === 1) throw Error('Disconnected');
    return pending.promise;
  } };
  const proposal = { amount: 2, response: Promise.resolve({ id: 'proposal' }) };
  const stop = trackProposal(session, proposal, result => updates.push(result.phase));
  await flush();
  t.mock.timers.tick(6000);
  stop();
  pending.resolve({ phase: 'success' });
  await flush();
  t.mock.timers.tick(6000);
  assert.deepEqual(calls, [['proposal', 2], ['proposal', 2]]);
  assert.deepEqual(updates, ['proposed', 'unknown']);
});
