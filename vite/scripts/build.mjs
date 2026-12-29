import { readFile, writeFile } from 'node:fs/promises';
import { build } from 'vite';

await build();
await build({
  build: { ssr: 'entries/render.tsx', outDir: '.prerender', copyPublicDir: false },
});
const { pages } = await import('../.prerender/render.js');
for (const [name, markup] of Object.entries(pages)) {
  const file = 'dist/' + name + '.html';
  const template = await readFile(file, 'utf8');
  if (!template.includes('<!--prerender-->')) throw new Error('Missing placeholder in ' + file);
  await writeFile(file, template.replace('<!--prerender-->', () => markup));
}
