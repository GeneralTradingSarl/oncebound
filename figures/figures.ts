// Every figure drawn from what was measured, by the name of its file. On a phone, a README shows the narrow ones.

import { readFileSync } from 'node:fs';
import { drawBrowsers } from './browsers.ts';
import { drawRates } from './rates.ts';
import { drawTroubles } from './troubles.ts';
import type { Column } from './troubles.ts';
import { drawWires } from './wires.ts';

const measured = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));

const TOKEN = 'one time token';
const DEFENCES: Column[] = [
  { defence: 'approval card', head: ['Approval', 'card'] },
  { defence: TOKEN, head: ['One time', 'token'] },
  { defence: 'one minute window', head: ['One minute', 'window'] },
  { defence: 'one key per call', head: ['One key', 'per call'] },
  { defence: 'look first', head: ['Look', 'first'] },
  { defence: 'all five', head: ['All five', 'together'] },
  { defence: 'all five, no look', head: ['All five,', 'no look'] },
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
    // A phone has room for seven columns. With one fault, that of the token is the card's over again.
    drawn[name('troubles')] = drawTroubles(troubles, DEFENCES.filter(({ defence }) => !narrow || defence !== TOKEN),
      'What gets past each defence', narrow);
    drawn[name('rates')] = drawRates(rates, narrow);
    drawn[name('sabotaged')] = drawTroubles(troubles, SABOTAGED, 'What gets past Oncebound, one rule short', narrow);
  }
  return drawn;
}
