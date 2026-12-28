import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url)));

test('no wallet relays or proprietary connectors in the resolved graph', () => {
  for (const [key, item] of Object.entries(lock.packages)) {
    if (!key) continue;
    assert.doesNotMatch(key, /walletconnect|rainbowkit|@reown|@coinbase|@metamask|@safe-global|@wagmi\/connectors/i);
    assert.equal(new URL(item.resolved).origin, 'https://registry.npmjs.org');
    assert.match(item.integrity, /^sha512-/);
  }
});
