// Builds the page: node demo/build.ts [folder], `site` when left out.

import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const out = process.argv[2] ?? 'site';
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const packages = (path: string) => here(`../node_modules/${path}`);

await mkdir(out, { recursive: true });
const { metafile } = await build({
  entryPoints: [here('main.ts'), here('worker.ts')],
  outdir: out, bundle: true, format: 'iife', platform: 'browser', target: 'es2022', minify: true, legalComments: 'none',
  metafile: true, logLevel: 'warning', alias: { 'node:crypto': here('crypto.ts') },
});

const FONTS = ['b612', 'b612-mono'].flatMap((font) => [400, 700].map((weight) => (
  `@fontsource/${font}/files/${font}-latin-${weight}-normal.woff2`)));
const COPIED = [
  ...['index.html', 'style.css', 'icon.svg', 'card.png'].map(here),
  ...FONTS.map(packages), packages('@tensorpass/aiconnect-elements/dist/aiconnect-elements.js'),
];
await Promise.all(COPIED.map((file) => copyFile(file, `${out}/${file.split(/[\\/]/).at(-1)}`)));

// The licence of every package the page carries.
const names = new Set(Object.keys(metafile.inputs).map((file) => file.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1]));
const carried = [...names, '@fontsource/b612', '@fontsource/b612-mono', '@tensorpass/aiconnect-elements']
  .filter((name) => name !== undefined).sort();
const licences = await Promise.all(carried.map(async (name) => {
  const { version, license } = JSON.parse(await readFile(packages(`${name}/package.json`), 'utf8'));
  const texts = await Promise.all(['LICENSE', 'LICENSE.md', 'license', 'NOTICE'].map((file) => (
    readFile(packages(`${name}/${file}`), 'utf8').catch(() => ''))));
  return `${name} ${version} (${license})\n\n${[...new Set(texts.filter(Boolean))].join('\n\n')}`;
}));
await writeFile(`${out}/licenses.txt`, licences.join(`\n\n${'='.repeat(100)}\n\n`));
console.log(`The page is in ${out}, with ${carried.length} packages.`);
