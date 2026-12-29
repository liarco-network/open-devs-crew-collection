import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url)));
const packages = Object.entries(lock.packages).filter(([path]) => path);

test('restrict Safe packages and exclude additional wallet connectors', () => {
  const names = new Set(packages.map(([path, item]) => item.name ?? path.split('node_modules/').at(-1)));
  assert.deepEqual([...names].filter(name => name.startsWith('@safe-global/')).sort(),
    ['@safe-global/safe-apps-sdk', '@safe-global/safe-gateway-typescript-sdk']);
  for (const name of names) {
    assert.doesNotMatch(name, /walletconnect|rainbowkit|@reown|@coinbase|@metamask|@wagmi\/connectors/i);
  }
});

test('pin npm registry sources with SHA-512 integrity', () => {
  for (const [path, item] of packages) {
    assert.equal(new URL(item.resolved).origin, 'https://registry.npmjs.org', path);
    assert.match(item.integrity, /^sha512-/, path);
  }
});
