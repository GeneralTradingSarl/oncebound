// How each defence holds as the network gets worse: a line for each, and how often its worlds end wrong.

import { INK, Sheet } from './pen.ts';

export interface Rates {
  run: string;
  // How many worlds were lived for each rate and each defence, and how many of them ended wrong.
  worlds: number;
  rates: Record<string, Record<string, number>>;
}

const LINES: { says: string; defence: string }[] = [
  { says: 'Approval card', defence: 'approval card' },
  { says: 'One time token', defence: 'one time token' },
  { says: 'One minute window', defence: 'one minute window' },
  { says: 'One key per call', defence: 'one key per call' },
  { says: 'Look first', defence: 'look first' },
  { says: 'All five together', defence: 'all five' },
  { says: 'All five, no look', defence: 'all five, no look' },
  { says: 'Oncebound', defence: 'Oncebound' },
];
const LEFT = 28;
const APART = 17;

// Names in a column, from the top down, each as near its own spot as the others allow. Names that would touch stand as a
// group, in the middle of their spots.
function apart(spots: number[]): number[] {
  const top = (group: number[]) => group.reduce((sum, spot, at) => sum + spot - at * APART, 0) / group.length;
  const groups: number[][] = [];
  for (const spot of spots) {
    let group = [spot];
    while (groups.length > 0 && top(group) < top(groups.at(-1)!) + groups.at(-1)!.length * APART) {
      group = [...groups.pop()!, ...group];
    }
    groups.push(group);
  }
  return groups.flatMap((group) => group.map((_, at) => top(group) + at * APART));
}

export function drawRates({ worlds, rates }: Rates, narrow: boolean): string {
  const width = narrow ? 400 : 880;
  const sheet = new Sheet(width);
  const [left, right, top, bottom] = [LEFT + 36, width - 190, 100, 330];
  const highest = 20 * Math.ceil(5 * Math.max(...Object.values(rates).flatMap((wrong) => Object.values(wrong))) / worlds);
  const x = (rate: number) => left + (right - left) * rate / 0.5;
  const y = (share: number) => bottom - (bottom - top) * share / highest;
  sheet.write('As the network gets worse', LEFT, 40, { size: narrow ? 18 : 20, face: 'bold' });
  sheet.write('Worlds that end wrong', LEFT, 68, { size: 13, fill: INK.soft });
  for (let share = 0; share <= highest; share += 20) {
    sheet.add(`<path d="M${left} ${y(share)}H${right}" stroke="${share === 0 ? INK.rail : INK.line}"/>`);
    sheet.write(`${share}%`, left - 8, y(share) + 4.5, { size: 12, fill: INK.soft, anchor: 'end' });
  }
  for (let rate = 0; rate <= 50; rate += narrow ? 25 : 10) {
    sheet.write(`${rate}%`, x(rate / 100), bottom + 22, { size: 12, fill: INK.soft, anchor: 'middle' });
  }
  sheet.write('How often trouble strikes, each time it can', left, bottom + 46, { size: 13, fill: INK.soft });

  const steps = Object.entries(rates).map(([rate, wrong]) => ({ rate: Number(rate), wrong }))
    .sort((one, other) => one.rate - other.rate);
  const ends = LINES.map((line) => ({ ...line, share: 100 * steps.at(-1)!.wrong[line.defence]! / worlds }))
    .sort((one, other) => other.share - one.share);
  const names = apart(ends.map(({ share }) => y(share) + 4.5));
  const pointsOf = (defence: string) => [{ rate: 0, wrong: 0 },
    ...steps.map(({ rate, wrong }) => ({ rate, wrong: 100 * wrong[defence]! / worlds }))]
    .map(({ rate, wrong }) => `${x(rate).toFixed(1)} ${y(wrong).toFixed(1)}`);
  // The same five pieces of advice, between a model that always looks and one that never does.
  sheet.add(`<path d="M${[...pointsOf('all five, no look'), ...pointsOf('all five').reverse()].join('L')}z" fill="${
    INK.amber}" opacity="0.16"/>`);
  if (!narrow) {
    sheet.write('What the five give depends on the model', x(0.35), y(13.5), { size: 13, fill: INK.soft, anchor: 'middle' });
  }
  for (const [index, { says, defence, share }] of ends.entries()) {
    const at = names[index]!;
    const mine = defence === 'Oncebound';
    const together = defence.startsWith('all five');
    const ink = mine ? INK.asking : together ? INK.amber : INK.text;
    sheet.add(`<path d="M${pointsOf(defence).join('L')}" fill="none" stroke="${ink}" stroke-width="${mine ? 3.5 : 2}" stroke-linejoin="round"${
      mine || together ? '' : ' opacity="0.8"'}/>`, `<circle cx="${right}" cy="${y(share).toFixed(1)}" r="4" fill="${ink}"/>`);
    const value = share === 0 ? '0' : `${share < 10 ? share.toFixed(1) : Math.round(share)}%`;
    sheet.write(value, right + 44, at, { size: 13, face: 'bold', fill: ink, anchor: 'end' });
    sheet.write(says, right + 52, at, { size: 13, fill: ink });
  }
  return sheet.svg(bottom + 68, `Worlds that end wrong as trouble gets more frequent. When it strikes every other time: ${
    ends.map(({ says, share }) => `${says} ${share.toFixed(1)}%`).join('; ')}.`);
}
