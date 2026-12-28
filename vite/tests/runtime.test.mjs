import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latestLts } from '../scripts/runtime.mjs';

test('select the highest stable LTS patch within the configured major', () => {
  const releases = [
    { version: 'v27.0.0', lts: 'next' },
    { version: 'v26.8.2', lts: 'current' },
    { version: 'v26.10.10', lts: 'current' },
    { version: 'v26.10.9', lts: 'current' },
    { version: 'v26.11.0-rc.1', lts: 'current' },
    { version: 'v26.11.0', lts: false },
  ];
  assert.equal(latestLts(releases, '26').version, 'v26.10.10');
  assert.throws(() => latestLts(releases, '25'), /No stable LTS/);
});
