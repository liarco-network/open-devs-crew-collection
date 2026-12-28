import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url)));

test('only the Safe Apps SDK and its gateway types are allowed alongside injected wallets', () => {
  for (const [key, item] of Object.entries(lock.packages)) {
    if (!key) continue;
    if (key.includes('@safe-global/')) {
      assert.ok(['node_modules/@safe-global/safe-apps-sdk',
        'node_modules/@safe-global/safe-apps-sdk/node_modules/@safe-global/safe-gateway-typescript-sdk'].includes(key));
    }
    assert.doesNotMatch(key, /walletconnect|rainbowkit|@reown|@coinbase|@metamask|@wagmi\/connectors/i);
    assert.equal(new URL(item.resolved).origin, 'https://registry.npmjs.org');
    assert.match(item.integrity, /^sha512-/);
  }
});
