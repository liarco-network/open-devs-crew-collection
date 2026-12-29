import { readFile } from 'node:fs/promises';
import { latestLts } from './runtime.mjs';

const major = (await readFile(new URL('../.node-version', import.meta.url), 'utf8')).trim();
const response = await fetch('https://nodejs.org/dist/index.json', {
  signal: AbortSignal.timeout(15000),
  cache: 'no-store',
});
if (!response.ok) throw new Error('Node release index unavailable: ' + response.status);
const release = latestLts(await response.json(), major);
if (process.version !== release.version) {
  throw new Error(`Expected Node ${release.version}, got ${process.version}. Refresh the build image or runtime cache.`);
}
console.log('Verified latest Node LTS in major ' + major, process.version);
