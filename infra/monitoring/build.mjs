import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

await mkdir(new URL('./dist/', import.meta.url), { recursive: true });
const notices = await Promise.all(['jose', 'oauth4webapi'].map(async name =>
  `${name}\n${await readFile(new URL(`./node_modules/${name}/LICENSE.md`, import.meta.url), 'utf8')}`));
const noticeText = notices.join('\n\n');
await build({
  entryPoints: [fileURLToPath(new URL('./it-infrastructure-worker.mjs', import.meta.url))],
  outfile: fileURLToPath(new URL('./dist/worker.js', import.meta.url)),
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  legalComments: 'eof',
  // Package LICENSE files are not source comments, so esbuild cannot retain them automatically.
  footer: {js: `/*\nThird-party MIT notices\n${noticeText.replaceAll('*/', '* /')}\n*/`},
  sourcemap: false,
});
// Retain the same upstream notices alongside the deployable single-file bundle.
await writeFile(new URL('./dist/THIRD_PARTY_NOTICES.txt', import.meta.url), noticeText);
