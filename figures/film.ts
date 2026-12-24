// Films one order in both chats, in the Chrome of this machine: AI Connect's own chat, a real HTTP server, a real
// database, and a connection that dies before the first answer, and before the second.
//
//   npm run film        needs Chrome, and ffmpeg on the path or in FFMPEG

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { openShop } from '../proof/shop.ts';
import type { Delivery } from '../proof/shop.ts';
import { INK } from './pen.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const LANES = [{ tools: 'aiconnect', title: 'AI Connect alone' }, { tools: 'oncebound', title: 'With Oncebound' }];
const [WIDTH, HEIGHT] = [440, 590];
// The film has three pixels for two of the page, so its letters stay sharp on most screens.
const SCALE = 1.5;
const FRAMES_PER_SECOND = 12.5;
// What the shop takes to write an order, and the model to answer.
const ORDER_MS = 700;
const THINK_MS = 500;
// The end stays on screen this long, then opens the film again: a film that is not played shows its first picture.
const [END_MS, OPENING_MS] = [3_600, 1_000];

const face = (file: string, weight: number) => (
  `@font-face { font-family: B612; font-weight: ${weight}; src: url(data:font/woff2;base64,${
    readFileSync(here(`../node_modules/@fontsource/b612/files/${file}.woff2`), 'base64')}) }`);

const pageOf = (title: string) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>${title}</title>
<style>
  ${face('b612-latin-400-normal', 400)}
  ${face('b612-latin-700-normal', 700)}
  * { box-sizing: border-box; margin: 0 }
  html { zoom: ${SCALE} }
  body { height: ${HEIGHT}px; padding: 18px 20px; overflow: hidden; background: ${INK.board}; color: ${INK.text}; font: 14px/20px B612; cursor: none }
  header { display: flex; justify-content: space-between; align-items: center; height: 24px }
  h1 { font-size: 18px }
  img { width: 13px; margin-left: 5px; opacity: .75 }
  aiconnect-chat { --aic-inline-height: 374px; display: block; height: 374px; margin: 12px 0 14px }
  ol { height: 96px; padding: 0; list-style: none }
  li { display: flex; gap: 12px; align-items: center; height: 26px; margin-bottom: 6px; color: ${INK.soft} }
  li > :first-child { flex: none; width: 106px }
  li b { padding: 3px 0 3px 12px; color: ${INK.board}; background: ${INK.lit};
    clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%, 5px 83%, 0 67%, 5px 50%, 0 33%, 5px 17%) }
  li.extra b { background: ${INK.red} }
  li i { font-style: normal; color: ${INK.asking} }
  #tally { height: 26px; margin-top: 8px; font: 700 18px/26px B612 }
  #tally span { padding: 2px 9px; border-radius: 3px; color: ${INK.board}; background: ${INK.green} }
  #tally.wrong span { background: ${INK.red} }
  #cursor { position: fixed; z-index: 9; left: 0; top: 0; width: 20px; height: 26px; transform: translate(300px, 600px); pointer-events: none }
</style>
<header><h1>${title}</h1><div>${Array.from({ length: 6 }, (_, at) => `<img src="/socks.svg?${at}" alt="">`).join('')}</div></header>
<aiconnect-chat heading="Ask the shop" tool-labels='{"place_order":"Place an order"}' system="You help the visitors of a shop."></aiconnect-chat>
<ol></ol>
<p id="tally"></p>
<svg id="cursor" viewBox="0 0 20 26"><path d="M2 2v18l4.6-4 3 7 3.4-1.5-3-6.8H16z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>
<script src="/page.js"></script>
<script src="/aiconnect-elements.js"></script>
<script>
  addEventListener('mousemove', ({ clientX: x, clientY: y }) => {
    cursor.style.transform = \`translate(\${x / ${SCALE} - 2}px, \${y / ${SCALE} - 2}px)\`;
  });
</script>
</html>`;

interface Picture {
  at: number;
  png: Buffer;
}

async function film(browser: Browser, { tools, title }: (typeof LANES)[number]): Promise<Picture[]> {
  let [page, deliveries]: [Page?, number?] = [undefined, 0];
  // Writes each delivery under the chat, as the shop has it.
  const told = ({ order, loss }: Delivery) => {
    const again = deliveries! > 0;
    deliveries! += 1;
    const says = `${again ? 'Chrome sent it again.' : 'Approved.'} ${loss ? 'The answer is lost.' : 'The answer arrives.'}`;
    void page!.evaluate(([made, extra, words]) => {
      const line = document.createElement('li');
      line.className = extra ? 'extra' : '';
      const sign = document.createElement(made ? 'b' : 'i');
      sign.textContent = made ? `Order #${made}` : 'Already has it';
      line.append(sign, words);
      document.querySelector('ol')!.append(line);
    }, [order, (order ?? 0) > 1, says] as const);
  };
  const shop = await openShop('HTTP/1.1', { page: pageOf(title), orderMs: ORDER_MS, delivered: told });
  shop.reset(['connection', 'connection']);
  const context = await browser.newContext({ viewport: { width: WIDTH * SCALE, height: HEIGHT * SCALE } });
  page = await context.newPage();
  await page.goto(`${shop.origin}/?tools=${tools}&think=${THINK_MS}`);
  const field = page.locator('.aic-field-input');
  await field.waitFor();
  await setTimeout(600);

  const pictures: Picture[] = [];
  const devtools = await context.newCDPSession(page);
  devtools.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    pictures.push({ at: metadata.timestamp! * 1000, png: Buffer.from(data, 'base64') });
    void devtools.send('Page.screencastFrameAck', { sessionId });
  });
  await devtools.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });

  // The hand goes from one place to the other as hands do, and `mouse` is where it is.
  let mouse = { x: 300 * SCALE, y: HEIGHT * SCALE };
  const reach = async (x: number, y: number, ms: number) => {
    const [from, start] = [mouse, performance.now()];
    for (let done = 0; done < 1;) {
      done = Math.min(1, (performance.now() - start) / ms);
      const eased = done * done * (3 - 2 * done);
      mouse = { x: from.x + (x - from.x) * eased, y: from.y + (y - from.y) * eased };
      await page!.mouse.move(mouse.x, mouse.y);
      await setTimeout(12);
    }
  };
  const middleOf = async (box: Promise<{ x: number; y: number; width: number; height: number } | null>) => {
    const { x, y, width, height } = (await box)!;
    return [x + width / 2, y + height / 2] as const;
  };

  await reach(...await middleOf(field.boundingBox()), 500);
  await page.mouse.click(mouse.x, mouse.y);
  await field.pressSequentially('Order one pair of wool socks', { delay: 38 });
  await setTimeout(250);
  await page.keyboard.press('Enter');
  const approve = page.getByRole('button', { name: 'Approve', exact: true });
  await approve.waitFor();
  await setTimeout(350);
  await reach(...await middleOf(approve.boundingBox()), 700);
  await setTimeout(200);
  await page.mouse.click(mouse.x, mouse.y);
  void reach(mouse.x + 210 * SCALE, mouse.y + 40 * SCALE, 900);
  await page.locator('.aic-answer', { hasText: 'Done' }).waitFor();
  await setTimeout(700);
  const orders = shop.orders().length;
  await page.evaluate((count) => {
    const tally = document.querySelector('#tally')!;
    tally.className = count > 1 ? 'wrong' : '';
    tally.innerHTML = `1 approval, <span>${count} order${count > 1 ? 's' : ''}</span>`;
  }, orders);
  await setTimeout(400);
  await devtools.send('Page.stopScreencast');
  const said = await page.locator('.aic-answer').last().innerText();
  console.log(`${title}: 1 approval, ${orders} orders, "${said.trim()}", ${pictures.length} pictures`);
  await context.close();
  shop.close();
  return pictures;
}

const folder = mkdtempSync(join(tmpdir(), 'film-'));
const browser = await chromium.launch({ channel: 'chrome' });
console.log(`Chrome ${browser.version()}`);
const films: Picture[][] = [];
for (const lane of LANES) {
  films.push(await film(browser, lane));
}
await browser.close();

// Both films start together, and the shorter one waits for the other at its end.
const lasts = Math.max(...films.map((pictures) => pictures.at(-1)!.at - pictures[0]!.at)) + END_MS;
const step = 1000 / FRAMES_PER_SECOND;
films.forEach((pictures, lane) => {
  for (let frame = 0; frame * step < OPENING_MS + lasts; frame += 1) {
    const time = pictures[0]!.at + frame * step - OPENING_MS;
    const shown = frame * step < OPENING_MS ? pictures.at(-1)! : pictures.findLast(({ at }) => at <= time + 1) ?? pictures[0]!;
    writeFileSync(join(folder, `${lane}-${String(frame).padStart(4, '0')}.png`), shown.png);
  }
});
for (const [file, stack] of [['film.gif', 'hstack'], ['film-narrow.gif', 'vstack']]) {
  execFileSync(process.env.FFMPEG ?? 'ffmpeg', ['-v', 'error', '-y',
    ...LANES.flatMap((_, lane) => ['-framerate', String(FRAMES_PER_SECOND), '-i', join(folder, `${lane}-%04d.png`)]),
    '-filter_complex', `[0][1]${stack},split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`,
    here(file!)]);
}
rmSync(folder, { recursive: true });
