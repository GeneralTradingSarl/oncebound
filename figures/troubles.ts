// What gets past what: each lamp is one of the worlds with one fault, and each row a kind of fault.

import { INK, lamps, Sheet } from './pen.ts';
import type { Lamp } from './pen.ts';

// For each trouble and each defence: the worlds, those with an order nobody asked for, those where the visitor is told that
// an order failed and the shop has it, and all of those that went wrong.
type Cell = [worlds: number, doubled: number, misled: number, wrong: number];
export type Troubles = Record<string, Record<string, Cell>>;

const NONE: Cell = [0, 0, 0, 0];
const plus = (one: Cell, other: Cell = NONE) => one.map((value, at) => value + other[at]!) as Cell;

export function totalOf(data: Troubles, defence: string): Cell {
  return Object.values(data).reduce<Cell>((sum, row) => plus(sum, row[defence]), NONE);
}

const ROWS: [group: string, troubles: Record<string, string>][] = [
  ['The shop never gets it', {
    'at the card, the visitor reloads the page': 'The visitor reloads at the card',
    'place_order is lost on its way, with an error': 'Lost on its way, with an error',
    'place_order is lost on its way, in silence': 'Lost on its way, in silence',
  }],
  ['The shop acts, and its answer is lost', {
    'place_order arrives, but the connection dies before the answer': 'The connection dies',
    'place_order arrives, but the answer never comes': 'The answer never comes',
    'place_order arrives, but a proxy answers 502 in the site\'s place': 'A proxy answers 502',
    'place_order arrives, but its answer is cut in half': 'The answer is cut in half',
    'place_order arrives, and the site\'s process dies in the middle of it': 'The shop\'s process dies',
    'place_order arrives, then the site is out of reach for 50 seconds': 'Nothing gets through for 50 s',
    'meanwhile, the visitor reloads the page': 'The visitor reloads the page',
    'meanwhile, the visitor presses Stop': 'The visitor presses Stop',
  }],
  ['The visitor does not wait for the chat\'s words', {
    'while the chat answers, the visitor reloads the page': 'And reloads the page',
    'while the chat answers, the visitor presses Stop': 'And presses Stop',
  }],
  ['The browser sends it again', {
    'place_order arrives, the connection dies, and the browser sends it again': 'And gets an answer',
    'place_order arrives, the browser sends it again, and that connection dies too': 'And loses that answer too',
  }],
  ['It reaches the shop late', {
    'place_order gives the page an error, and arrives 2 seconds later': 'After 2 seconds',
    'place_order is held on its way for 75 seconds, then arrives': 'After 75 seconds',
  }],
];

// The same trouble stands in one row, whether it meets the order or the list of orders a careful model reads.
function byTrouble(data: Troubles): Troubles {
  const rows: Troubles = {};
  for (const [trouble, row] of Object.entries(data)) {
    const same = rows[trouble.replace(/^list_orders /, 'place_order ')] ??= {};
    for (const [defence, cell] of Object.entries(row)) {
      same[defence] = plus(cell, same[defence]);
    }
  }
  return rows;
}

export interface Column {
  defence: string;
  // Its name, on two lines.
  head: [string, string];
}

// On a phone, the name of a trouble has a line of its own above its lamps.
const WIDE = { left: 28, labels: 226, right: 20, perLine: 12, small: 11.6, head: 12, above: 0 };
const NARROW = { left: 18, labels: 0, right: 10, perLine: 8, small: 10.5, head: 9.6, above: 16 };
// How far apart the lamps of a column are at most, and the room between two columns.
const PITCH = 6.2;
const GAP = 9;

export function drawTroubles(measured: Troubles, columns: Column[], title: string, narrow: boolean): string {
  const data = byTrouble(measured);
  const named = ROWS.flatMap(([, troubles]) => Object.keys(troubles));
  const missing = Object.keys(data).filter((trouble) => trouble !== 'nothing' && !named.includes(trouble));
  if (missing.length > 0) {
    throw new Error(`The figure has no row for: ${missing.join('; ')}`);
  }
  const { left, labels, right, perLine, small, head: headSize, above } = narrow ? NARROW : WIDE;
  const sheet = new Sheet(narrow ? 400 : 880);
  const wide = (sheet.width - left - labels - right) / columns.length;
  const pitch = Math.min(PITCH, (wide - GAP) / perLine);
  const lamp = 0.152 * pitch;
  const at = (column: number) => left + labels + column * wide;

  sheet.write(title, left, 40, { size: narrow ? 18 : 20, face: 'bold' });
  let [x, y] = [left, 68];
  const totals = columns.map(({ defence }) => totalOf(data, defence));
  const told = totals.some(([, doubled, , wrong]) => wrong > doubled);
  const legend: [Lamp, string][] = [['well', 'All is well'], ['doubled', 'An order nobody asked for'],
    ...(told ? [['wrong', 'Told it failed, and the shop has it'] satisfies [Lamp, string]] : [])];
  for (const [kind, words] of legend) {
    if (narrow && kind !== 'well') {
      [x, y] = [left, y + 20];
    }
    sheet.add(lamps(kind, [[x + 6, y - 4.5]], 1.8));
    x = sheet.write(words, x + 18, y, { size: 13, fill: INK.soft }) + 24;
  }

  y += narrow ? 60 : 44;
  sheet.write('Worlds that end wrong', left, narrow ? y - 20 : y + 36, { size: small, fill: INK.soft });
  columns.forEach(({ head }, column) => {
    head.map((line) => (narrow ? line.replace('minute', 'min.') : line))
      .forEach((line, index) => sheet.write(line, at(column), y + index * 16, { size: headSize, face: 'bold' }));
    const [all, , , wrong] = totals[column]!;
    if (narrow) {
      sheet.write(String(wrong), at(column), y + 38, { size: 13, face: 'bold' });
      sheet.write(`of ${all}`, at(column), y + 52, { size: small, fill: INK.soft });
    } else {
      sheet.write(`${wrong} of ${all}`, at(column), y + 36, { size: small, fill: INK.soft });
    }
  });
  y += narrow ? 66 : 52;

  for (const [group, troubles] of ROWS) {
    sheet.add(`<path d="M${left} ${y}H${sheet.width - left}" stroke="${INK.line}"/>`);
    sheet.write(group, left, y + 21, { size: 13, face: 'bold' });
    y += 30;
    for (const [trouble, words] of Object.entries(troubles)) {
      const row = data[trouble]!;
      const lines = Math.ceil(Math.max(...columns.map(({ defence }) => row[defence]![0])) / perLine);
      sheet.write(words, left + (narrow ? 0 : 14), y + 9, { size: narrow ? 12 : 13, fill: INK.soft });
      columns.forEach(({ defence }, column) => {
        const [worlds, doubled, , wrong] = row[defence]!;
        const dots = Array.from({ length: worlds }, (_, index): [number, number] => (
          [at(column) + 3 + (index % perLine) * pitch, y + 4.5 + above + Math.floor(index / perLine) * pitch]));
        sheet.add(lamps('doubled', dots.slice(0, doubled), lamp), lamps('wrong', dots.slice(doubled, wrong), lamp),
          lamps('well', dots.slice(wrong), lamp));
      });
      y += Math.max(20, above + lines * pitch + (narrow ? 9 : 6));
    }
    y += 8;
  }
  const says = columns.map(({ defence }, column) => `${defence} ${totals[column]![3]} of ${totals[column]![0]}`);
  return sheet.svg(Math.round(y + 12), `${title}. Worlds that end wrong: ${says.join('; ')}.`);
}
