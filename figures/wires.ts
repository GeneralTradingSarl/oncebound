// How Oncebound works: what crosses the wire in three troubles. The messages are those of the page of the demo, whose chats
// and shop are the published packages, and they are drawn as it draws them: time runs down between the page and the shop.

import { openShop } from '../demo/shop.ts';
import type { Fate, Leg } from '../demo/shop.ts';
import { seeded } from '../sim/choices.ts';
import { Clock } from '../sim/clock.ts';
import { INK, Sheet, ticket } from './pen.ts';

type Event = { at: number } & ({ leg: Leg } | { what: string; order?: number });

// One order through Oncebound, in a time of its own: the same one each time.
async function order(fates: Fate[]): Promise<Event[]> {
  const clock = new Clock();
  const events: Event[] = [];
  await clock.run(async () => {
    const { tools } = openShop(true, fates, {
      leg: (leg) => { events.push({ at: clock.elapsed, leg }); },
      shop: (what, number) => { events.push({ at: clock.elapsed, what, order: number }); },
    });
    await tools.callTool('place_order', { item: 'wool socks', qty: 1 });
    // The late request may still be on its way.
    await clock.sleep(3_000);
  }, seeded(2));
  return events;
}

const PANELS: { title: string; says: string[]; fates: Fate[] }[] = [
  { title: 'It comes twice', fates: ['again'],
    says: ['The shop wrote the key with the order.', 'It gives the same receipt again.'] },
  { title: 'Its answer is lost', fates: ['lost'],
    says: ['The page asks what became of the key,', 'and gets the receipt.'] },
  { title: 'It comes late', fates: ['late'],
    says: ['Asking closed the key, so the late', 'request is turned away.'] },
];
const PIXELS_PER_MS = 0.058;
const REST_MS = 420;
const MARGIN = 28;
const PANEL = { width: 262, gap: 19, page: 24, shop: 162 };

type Point = [x: number, y: number];

// The points of a line, close enough together to tell what comes near it.
function along([x1, y1]: Point, [x2, y2]: Point): Point[] {
  const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 4);
  return Array.from({ length: steps + 1 }, (_, at): Point => (
    [x1 + (x2 - x1) * at / steps, y1 + (y2 - y1) * at / steps]));
}

function draw(sheet: Sheet, events: Event[], x: number, top: number, height: number): void {
  const [page, shop] = [x + PANEL.page, x + PANEL.shop];
  for (const [name, rail] of [['page', page], ['shop', shop]] as const) {
    sheet.add(`<path d="M${rail} ${top + 20}V${top + height}" stroke="${INK.rail}" stroke-width="2.5"/>`,
      `<rect x="${rail - 24}" y="${top}" width="48" height="21" rx="3" fill="${INK.text}"/>`);
    sheet.write(name, rail, top + 14.8, { size: 12, face: 'bold', fill: INK.board, anchor: 'middle' });
  }
  // Where there is ink already, and the words still to write along their lines.
  const ink: Point[] = [];
  const lines: { words: string; fill: string; from: Point; to: Point }[] = [];
  walk(events, top + 42, (event, y) => {
    if ('leg' in event) {
      const { from, about, ends, ms, label, short } = event.leg;
      const fill = about === 'question' ? INK.asking : INK.lit;
      const [start, end] = from === 'page' ? [page, shop] : [shop, page];
      const to: Point = [start + (end - start) * (ends === 'lost' ? 0.5 : 1), y + ms * PIXELS_PER_MS];
      const at = to.map((value) => value.toFixed(1)).join(' ');
      sheet.add(`<path d="M${start} ${y.toFixed(1)}L${at}" stroke="${fill}" stroke-width="2" stroke-linecap="round"${
        ends === 'lost' ? ' stroke-dasharray="4 5"' : ''}/>`, ends === 'lost'
        ? `<path d="M${at}m-4.5-4.5l9 9m0-9l-9 9" stroke="${INK.red}" stroke-width="2.6" stroke-linecap="round"/>`
        : `<circle cx="${to[0]}" cy="${to[1].toFixed(1)}" r="3.6" fill="${fill}"/>`);
      ink.push(...along([start, y], to), ...(ends === 'lost' ? along([to[0] - 5, to[1]], [to[0] + 5, to[1]]) : []));
      lines.push({ words: short ?? label, fill, from: [start, y], to });
    } else if (event.order === undefined) {
      sheet.write(event.what, shop + 11, y + 4, { size: 11, face: 'mono', fill: INK.soft });
    } else {
      sheet.add(ticket(shop + 11, y - 10, 66, 20, event.order > 1));
      sheet.write(`order #${event.order}`, shop + 17, y + 4, { size: 10.5, face: 'monoBold', fill: INK.board });
    }
  });
  // Words lie along their line, at the spot that has the least ink near it.
  for (const { words, fill, from, to } of lines) {
    const hand = { size: 11, face: 'mono' } as const;
    const [left, right] = from[0] < to[0] ? [from, to] : [to, from];
    const length = Math.hypot(right[0] - left[0], right[1] - left[1]);
    const [across, down] = [(right[0] - left[0]) / length, (right[1] - left[1]) / length];
    const width = sheet.widthOf(words, hand);
    const spots = [0, -0.5, 0.5, -1, 1].flatMap((shift) => [-4.5, 12.5].map((off) => {
      const middle = length / 2 + shift * Math.max(0, (length - width) / 2 - 8);
      const base: Point = [left[0] + across * middle - down * off, left[1] + down * middle + across * off];
      const at = (reach: number): Point => [base[0] + across * reach + down * 4, base[1] + down * reach - across * 4];
      const covers = along(at(-width / 2), at(width / 2));
      return { base, covers, near: ink.filter(([x1, y1]) => covers.some(([x2, y2]) => Math.hypot(x1 - x2, y1 - y2) < 7.5)).length };
    }));
    const { base, covers } = spots.reduce((best, spot) => (spot.near < best.near ? spot : best));
    sheet.write(words, ...base, { ...hand, fill, anchor: 'middle', angle: Math.atan2(down, across) * 180 / Math.PI, clear: true });
    ink.push(...covers);
  }
}

// Gives each event its height: time runs down, and does not run while nothing happens.
function walk(events: Event[], top: number, visit: (event: Event, y: number) => void): number {
  let [y, last, busyUntil] = [top, 0, 0];
  for (const event of events) {
    y += (Math.min(event.at, Math.max(last, busyUntil)) - last) * PIXELS_PER_MS;
    last = event.at;
    if ('leg' in event) {
      busyUntil = Math.max(busyUntil, event.at + event.leg.ms + REST_MS);
    }
    visit(event, y);
  }
  return y + (busyUntil - last) * PIXELS_PER_MS;
}

// The three stories stand side by side, or one above the other on a phone.
export async function drawWires(narrow: boolean): Promise<string> {
  const columns = narrow ? 1 : PANELS.length;
  const stories = await Promise.resolve(PANELS.reduce(async (before, { fates }) => (
    [...await before, await order([...fates])]), Promise.resolve([] as Event[][])));
  const sheet = new Sheet(2 * MARGIN + columns * PANEL.width + (columns - 1) * PANEL.gap);
  sheet.write('One key for each approval', MARGIN, 40, { size: narrow ? 18 : 20, face: 'bold' });
  const heights = stories.map((events) => walk(events, 42, () => {}));
  let top = 76;
  for (let row = 0; row < PANELS.length / columns; row += 1) {
    const height = Math.max(...heights.slice(row * columns, (row + 1) * columns));
    PANELS.slice(row * columns, (row + 1) * columns).forEach(({ title, says }, column) => {
      const x = MARGIN + column * (PANEL.width + PANEL.gap);
      sheet.write(title, x, top, { size: 14.5, face: 'bold' });
      says.forEach((line, index) => sheet.write(line, x, top + 20 + index * 17, { size: 12.5, fill: INK.soft }));
      draw(sheet, stories[row * columns + column]!, x, top + 54, height);
    });
    top += 54 + height + 40;
  }
  return sheet.svg(Math.round(top - 18), 'Three troubles with Oncebound. A request that comes twice finds its key, and gets the same receipt. When an answer is lost, the page asks what became of the key. A request that comes after the question finds its key closed, and is turned away.');
}
