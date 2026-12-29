import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertMint, button, capture, desktop, explorer, mobile, origin, pageFor } from './browser.mjs';

async function connect(t, { wallet = 'MetaMask', viewport = mobile, state = {}, keyboard = false } = {}) {
  const page = await pageFor(t, { viewport, legacy: wallet === 'Browser wallet' });
  await page.goto(origin + '/mint?test=1#mint');
  await page.evaluate(state => Object.assign(mock, state), state);
  const connectButton = button(page, 'Connect Wallet');
  if (keyboard) {
    await connectButton.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog').waitFor();
    await capture(page, 'chooser');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Connect Wallet');
  }
  await connectButton.click();
  await button(page, wallet).click();
  await page.waitForFunction(() => !!mock.approve);
  if (keyboard) await capture(page, 'connecting');
  await page.evaluate(() => mock.approve());
  return page;
}

async function disconnect(page) {
  assert.deepEqual(await page.evaluate(() => mock.errors), []);
  await button(page, 'Disconnect').click();
  await button(page, 'Connect Wallet').waitFor();
}

async function requestMint(page, amount = 1, screenshots = false) {
  const mint = button(page, 'Mint');
  if (amount === 2) {
    await button(page, 'Increase quantity').click();
    await page.getByText(/0.02 ETH/).waitFor();
    if (screenshots) await capture(page, 'connected');
  }
  await mint.click();
  await page.waitForFunction(() => !!mock.send);
  assert(await mint.isDisabled());
  const sent = await page.evaluate(() => mock.sent);
  assert.equal(sent.length, 1);
  assertMint(sent[0], amount);
}

async function submit(page, state = {}, screenshots = false) {
  await page.evaluate(state => { Object.assign(mock, state); mock.send(); }, state);
  await page.waitForFunction(() => !!mock.poll);
  if (screenshots) await capture(page, 'submitted');
  await page.evaluate(() => mock.poll());
}

async function expectReceipt(page, message, hash, locked = false) {
  await page.getByText(message).waitFor();
  assert.equal(await page.getByText('Etherscan', { exact: true }).getAttribute('href'), explorer(hash));
  assert.equal(await button(page, 'Mint').isDisabled(), locked);
  assert.deepEqual(await page.evaluate(() => mock.errors), []);
  assert.equal(await page.evaluate(() => mock.sent.length), 1);
}

for (const viewport of [desktop, mobile]) {
  test('keyboard, switch network, mint two and disconnect at ' + viewport.width + 'px', async t => {
    const page = await connect(t, { viewport, keyboard: true, state: { chain: '0x5' } });
    await page.getByText(/Wrong network/).waitFor();
    assert.equal(await button(page, 'Mint').count(), 0);
    await capture(page, 'wrong-network');
    await button(page, 'Switch to Ethereum').click();
    await requestMint(page, 2, true);
    await capture(page, 'signature');
    await submit(page, {}, true);
    await page.getByText(/Pending confirmation/).waitFor();
    await capture(page, 'pending');
    await page.evaluate(() => mock.outcome = 'success');
    await page.clock.fastForward(5000);
    await expectReceipt(page, /Mint confirmed/, 'a');
    await capture(page, 'success');
    await disconnect(page);
  });
}

for (const [wallet, state, message, name] of [
  ['MetaMask', { funds: '0x0' }, 'Insufficient funds!', 'insufficient'],
  ['Phantom', { supply: 10000 }, 'Sold out!', 'sold-out'],
]) {
  test(message, async t => {
    const page = await connect(t, { wallet, state });
    await page.getByText(message).waitFor();
    if (state.funds) assert(await button(page, 'Mint').isDisabled());
    else assert.equal(await button(page, 'Mint').count(), 0);
    await capture(page, name);
    await disconnect(page);
  });
}

for (const [wallet, action, message] of [
  ['Phantom', 'reject', /Transaction rejected/],
  ['Coinbase Wallet', 'fail', /Could not mint/],
]) {
  test(wallet + ' ' + action, async t => {
    const page = await connect(t, { wallet });
    await requestMint(page, 2);
    await page.evaluate(action => mock[action](), action);
    await page.getByText(message).waitFor();
    assert(await button(page, 'Mint').isEnabled());
    await capture(page, action);
    await disconnect(page);
  });
}

test('legacy injected wallet reports a revert', async t => {
  const page = await connect(t, { wallet: 'Browser wallet' });
  await requestMint(page, 2);
  await submit(page);
  await page.getByText(/Pending confirmation/).waitFor();
  await page.evaluate(() => mock.outcome = 'reverted');
  await page.clock.fastForward(5000);
  await expectReceipt(page, /Transaction reverted/, 'a');
  await capture(page, 'reverted');
  await disconnect(page);
});

async function pending(t, state) {
  const page = await connect(t);
  await requestMint(page);
  await submit(page, state);
  return page;
}

for (const [replacement, outcome, expected, hash] of [
  [null, 'success', /Mint confirmed/, 'a'],
  ['repriced', 'success', /Mint confirmed/, 'd'],
  ['cancelled', 'success', /Transaction cancelled/, 'd'],
  ['replaced', 'success', /Transaction replaced/, 'd'],
  ['repriced', 'reverted', /Transaction reverted/, 'd'],
]) {
  test((replacement ?? 'original') + ' ' + outcome, async t => {
    const page = await pending(t);
    await page.getByText(/Pending confirmation/).waitFor();
    await page.waitForFunction(() => mock.scanned);
    await page.evaluate(state => Object.assign(mock, state), { outcome, replacement });
    await page.clock.fastForward(5000);
    await expectReceipt(page, expected, hash);
  });
}

for (const [dropped, replacement, expected] of [
  ['dropped', 'repriced', /Mint confirmed/],
  ['dropped', 'cancelled', /Transaction cancelled/],
  ['block', 'repriced', /Mint confirmed/],
]) {
  test(dropped + ' lookup: ' + replacement, async t => {
    const page = await pending(t, { dropped, replacement, outcome: 'success' });
    await expectLookup(page, '0x7');
    await page.clock.fastForward(5000);
    await expectReceipt(page, expected, 'd');
  });
}

async function expectLookup(page, nonce) {
  await page.waitForFunction(() => !!mock.lookup);
  assert.deepEqual(await page.evaluate(() => mock.lookup), ['0x' + '1'.repeat(40), nonce]);
  assert.equal(await page.evaluate(() => mock.sent[0].nonce), undefined);
}

async function possibleReplacement(t, elapsed) {
  const page = await pending(t, { dropped: 'unseen', replacement: 'repriced', outcome: 'success' });
  await expectLookup(page, '0x1');
  await page.waitForFunction(() => mock.candidateReturned);
  await page.clock.fastForward(elapsed);
  assert.equal(await page.getByText(/Possible replacement/).count(), 0);
  assert(await button(page, 'Mint').isDisabled());
  assert.equal(await page.getByText('Etherscan', { exact: true }).getAttribute('href'), explorer('a'));
  return page;
}

test('an unobserved nonce can only indicate a possible replacement at the deadline', async t => {
  const page = await possibleReplacement(t, 176000);
  await page.clock.fastForward(5000);
  await expectReceipt(page, /Possible replacement/, 'd', true);
});

test('original receipt takes priority over an early candidate', async t => {
  const page = await possibleReplacement(t, 5000);
  await page.evaluate(() => mock.replacement = null);
  await page.clock.fastForward(5000);
  await expectReceipt(page, /Mint confirmed/, 'a');
});

test('a different observed nonce invalidates the candidate', async t => {
  const page = await possibleReplacement(t, 5000);
  await page.evaluate(() => Object.assign(mock, { dropped: false, replacement: null, outcome: 'pending' }));
  await page.clock.fastForward(5000);
  await page.waitForFunction(() => mock.scanned);
  await page.clock.fastForward(171000);
  await expectReceipt(page, /Confirmation timed out/, 'a', true);
  await page.evaluate(() => mock.outcome = 'success');
  await page.getByText('Check again').click();
  await expectReceipt(page, /Mint confirmed/, 'a');
});

for (const [name, retry, hash] of [
  ['original', {}, 'a'],
  ['dropped', { dropped: 'dropped', replacement: 'repriced' }, 'd'],
]) {
  test('retry receipt after timeout: ' + name, async t => {
    const page = await pending(t);
    await page.getByText(/Pending confirmation/).waitFor();
    await page.waitForFunction(() => mock.scanned);
    await page.clock.fastForward(181000);
    await expectReceipt(page, /Confirmation timed out/, 'a', true);
    await page.evaluate(retry => Object.assign(mock, retry), { ...retry, outcome: 'success' });
    await page.getByText('Check again').click();
    if (retry.dropped) await expectLookup(page, '0x7');
    await page.clock.fastForward(5000);
    await expectReceipt(page, /Mint confirmed/, hash);
  });
}

async function finalCheck(page) {
  await page.clock.fastForward(165000);
  assert.equal(await page.getByText(/Confirmation timed out/).count(), 0);
  const before = await page.evaluate(() => mock.receiptQueries);
  await page.clock.fastForward(11000);
  await page.waitForFunction(n => mock.receiptQueries > n, before);
  await page.clock.fastForward(5000);
}

for (const receiptMode of ['error', 'hang']) {
  test('deadline stops RPC requests after ' + receiptMode, async t => {
    const page = await pending(t, { receiptMode });
    if (receiptMode === 'error') {
      await page.getByText(/Receipt unavailable/).waitFor();
      await page.clock.fastForward(5000);
      await page.waitForFunction(() => mock.receiptQueries >= 2);
    } else await page.waitForFunction(() => !!mock.resume);
    await finalCheck(page);
    await expectReceipt(page, /Confirmation timed out/, 'a', true);
    const stopped = await page.evaluate(() => mock.receiptQueries);
    await page.clock.fastForward(12000);
    assert.equal(await page.evaluate(() => mock.receiptQueries), stopped);
    await page.evaluate(() => {
      mock.receiptMode = null;
      mock.outcome = 'success';
      mock.resume?.();
    });
    await page.getByText('Check again').click();
    await expectReceipt(page, /Mint confirmed/, 'a');
  });
}

for (const [outcome, expected] of [['success', /Mint confirmed/], ['reverted', /Transaction reverted/]]) {
  test('late original receipt: ' + outcome, async t => {
    const page = await pending(t, { dropped: 'late' });
    await page.waitForFunction(() => !!mock.lookup);
    await page.evaluate(outcome => mock.outcome = outcome, outcome);
    await finalCheck(page);
    await expectReceipt(page, expected, 'a');
  });
}
