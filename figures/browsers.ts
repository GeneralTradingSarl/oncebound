// What the shop had after one order, in each browser of the proof: a check for each approval, a ticket for each order.

import { INK, lamps, Sheet, ticket } from './pen.ts';

type Tools = 'aiconnect' | 'oncebound';
type Ending = Record<Tools, { approvals: number; orders: number; said: string }>;
type Http = 'HTTP/1.1' | 'HTTP/2';
export interface Browsers {
  run: string;
  browsers: Record<string, { version: string } & Record<Http, Record<string, Ending>>>;
}

const NAMES: Record<string, string> = { chrome: 'Chrome', msedge: 'Edge', chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit' };
const TROUBLES = { one: ['One answer', 'is lost'], two: ['Two answers', 'are lost'], proxy: ['A proxy', 'answers 502'] };
const LANES: Record<Tools, string> = { aiconnect: 'AI Connect alone', oncebound: 'With Oncebound' };
const ROW = 38;
const TICKET = { width: 21, height: 17 };

const check = (x: number, y: number) => (
  `<path d="M${x} ${y}l3.4 3.6 6.2-7.4" fill="none" stroke="${INK.asking}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`);

// The two lanes stand side by side, or one above the other on a phone.
export function drawBrowsers({ browsers }: Browsers, narrow: boolean): string {
  const [left, labels] = narrow ? [18, 100] : [28, 116];
  const cells = narrow ? [84, 101, 80] : [118, 118, 118];
  const starts = cells.map((_, at) => cells.slice(0, at).reduce((sum, cell) => sum + cell, 0));
  const across = cells.reduce((sum, cell) => sum + cell, 0);
  const sheet = new Sheet(narrow ? 400 : 880);
  sheet.write('One order, in five browsers', left, 40, { size: narrow ? 18 : 20, face: 'bold' });

  let [x, y] = [left, 68];
  const legend: [string, number, (x: number, y: number) => string][] = [
    ['One click on Approve', 17, (from, line) => check(from, line - 5)],
    ['The order', 29, (from, line) => ticket(from, line - 13, TICKET.width, TICKET.height, false)],
    ['An order nobody asked for', 29, (from, line) => ticket(from, line - 13, TICKET.width, TICKET.height, true)],
    ['Told it was not placed', 17, (from, line) => lamps('wrong', [[from + 6, line - 4.5]], 1.8)],
  ];
  legend.forEach(([words, room, sign], at) => {
    if (narrow && at > 0) {
      [x, y] = [left, y + 22];
    }
    sheet.add(sign(x, y));
    x = sheet.write(words, x + room, y, { size: 13, fill: INK.soft }) + 24;
  });

  (Object.entries(LANES) as [Tools, string][]).forEach(([tools, lane], at) => {
    const [from, top] = narrow ? [left + labels, y + 44 + at * (5 * ROW + 88)]
      : [left + labels + at * (across + 14), y + 44];
    sheet.write(lane, narrow ? left : from, top, { size: 14.5, face: 'bold' });
    Object.values(TROUBLES).forEach((lines, column) => lines.forEach((line, index) => (
      sheet.write(line, from + starts[column]!, top + 24 + index * 15, { size: 12, fill: INK.soft }))));
    Object.entries(browsers).forEach(([name, { version, ...ran }], place) => {
      const row = top + 52 + place * ROW;
      const named = narrow || at === 0;
      sheet.add(`<path d="M${named ? left : from} ${row}H${narrow ? sheet.width - left : from + across - 14}" stroke="${INK.line}"/>`);
      if (named) {
        sheet.write(`${NAMES[name]} ${version.split('.')[0]}`, left, row + 24, { size: narrow ? 13 : 13.5 });
      }
      Object.keys(TROUBLES).forEach((trouble, column) => {
        const { approvals, orders, said } = ran['HTTP/1.1'][trouble]![tools];
        let next = from + starts[column]!;
        for (let click = 0; click < approvals; click += 1, next += 12) {
          sheet.add(check(next, row + 19));
        }
        next += 5;
        for (let order = 1; order <= orders; order += 1, next += TICKET.width + 3) {
          sheet.add(ticket(next, row + 10.5, TICKET.width, TICKET.height, order > 1));
          sheet.write(String(order), next + TICKET.width / 2 + 1.5, row + 23.4,
            { size: 11.5, face: 'monoBold', fill: INK.board, anchor: 'middle' });
        }
        if (/not placed/.test(said)) {
          sheet.add(lamps('wrong', [[next + 7, row + 19]], 1.8));
        }
      });
    });
  });
  const height = y + (narrow ? 2 * (5 * ROW + 88) : 5 * ROW + 96) + 14;
  return sheet.svg(height, 'One order in five browsers. Alone, AI Connect leaves two or three orders in the shop when answers are lost. '
    + 'With Oncebound there is one, for one approval.');
}
