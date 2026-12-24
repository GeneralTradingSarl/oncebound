// Every figure drawn from what was measured, by the name of its file. On a phone, a README shows the narrow ones.

import { readFileSync } from 'node:fs';
import { drawBrowsers } from './browsers.ts';
import { drawRates } from './rates.ts';
import { drawTroubles } from './troubles.ts';
import type { Column } from './troubles.ts';
import { drawWires } from './wires.ts';

const measured = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));

const DEFENCES: Column[] = [
  { defence: 'approval card', head: ['Approval', 'card'] },
  { defence: 'one time token', head: ['One time', 'token'] },
  { defence: 'one minute window', head: ['One minute', 'window'] },
  { defence: 'look first', head: ['Look', 'first'] },
  { defence: 'all four', head: ['All four', 'together'] },
  { defence: 'all four, no look', head: ['All four,', 'no look'] },
  { defence: 'Oncebound', head: ['', 'Oncebound'] },
];
const SABOTAGED: Column[] = [
  { defence: 'Oncebound', head: ['', 'Oncebound'] },
  { defence: 'forgets on reload', head: ['Without', 'rule 2'] },
  { defence: 'keeps the entry apart', head: ['Without', 'rule 3'] },
  { defence: 'closes nothing', head: ['Without', 'rule 4'] },
];

export async function drawAll(): Promise<Record<string, string>> {
  const [browsers, troubles, rates] = ['browsers.json', 'troubles.json', 'rates.json'].map(measured);
  const drawn: Record<string, string> = {};
  for (const narrow of [false, true]) {
    const name = (figure: string) => `${figure}${narrow ? '-narrow' : ''}.svg`;
    drawn[name('browsers')] = drawBrowsers(browsers, narrow);
    drawn[name('wires')] = await drawWires(narrow);
    drawn[name('troubles')] = drawTroubles(troubles, DEFENCES, 'What gets past each defence', narrow);
    drawn[name('rates')] = drawRates(rates, narrow);
    drawn[name('sabotaged')] = drawTroubles(troubles, SABOTAGED, 'What gets past Oncebound, one rule short', narrow);
  }
  return drawn;
}
