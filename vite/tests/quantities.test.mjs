import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quote } from '../scripts/quantities.ts';

const price = 10n ** 18n + 1n;

test('preserve exact wei and accept an exact balance', () => {
  const result = quote(price, 3, 3, 7n, 10n, 3n * price);
  assert.equal(result.value, 3000000000000000003n);
  assert.ok(result.hasEnoughFunds && result.valid && !result.isSoldOut);
  assert.equal(quote(price, 3, 3, 7n, 10n, 3n * price - 1n).hasEnoughFunds, false);
});

test('prevent zero, excessive batches and purchases beyond remaining supply', () => {
  for (const [amount, total] of [[0, 0n], [4, 0n], [3, 8n], [1, 10n]]) {
    assert.equal(quote(price, amount, 3, total, 10n, price * 5n).valid, false);
  }
  assert.equal(quote(price, 1, 3, 10n, 10n, price).isSoldOut, true);
});
