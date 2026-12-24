// Draws every figure of the README again, from the numbers beside it: npm run figures

import { writeFileSync } from 'node:fs';
import { drawAll } from './figures.ts';

for (const [file, svg] of Object.entries(await drawAll())) {
  writeFileSync(new URL(file, import.meta.url), svg);
}
