import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const asset = path => readFileSync(new URL('../public' + path, import.meta.url));
const rules = asset('/_redirects').toString().trim().split('\n').map(line => line.split(/\s+/));
const headers = asset('/_headers').toString().split(/\n(?=\/)/);

test('Safe Wallet can resolve manifest and icon relative to the registered /mint URL', () => {
  function resolve(url) {
    const rule = rules.find(([from]) => from === url);
    assert.ok(rule, url);
    const [, target, code] = rule;
    assert.equal(code, '200');
    for (const path of [url, target]) {
      const section = headers.find(block => block.startsWith(path + '\n'));
      assert.match(section, /Access-Control-Allow-Origin: \*/);
    }
    return asset(target);
  }
  const manifest = JSON.parse(resolve('/mint/manifest.json'));
  assert.equal(manifest.start_url, '/mint');
  const icon = resolve('/mint/' + manifest.icons[0].src.replace(/^\//, ''));
  assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
});
