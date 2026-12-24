// The proof in a real browser: AI Connect's own chat, a real HTTP server, a real database, and answers that get lost.
//
//   node proof/proof.ts chromium|firefox|webkit|chrome|msedge [folder for pictures]
//
// Ends with an error when Oncebound leaves anything but one order for one approval.

import { mkdirSync } from 'node:fs';
import { chromium, firefox, webkit } from 'playwright-core';
import type { Page } from 'playwright-core';
import { openShop } from './shop.ts';
import type { Http, Loss } from './shop.ts';

const TROUBLES: { name: string; says: string; losses: Loss[] }[] = [
  { name: 'none', says: 'No answer is lost', losses: [] },
  { name: 'one', says: 'The connection dies before the first answer', losses: ['connection'] },
  { name: 'two', says: 'The connection dies before the first answer, and before the second', losses: ['connection', 'connection'] },
  { name: 'proxy', says: 'A proxy answers 502 in place of the first answer', losses: ['proxy'] },
];

const [name = 'chromium', pictures] = process.argv.slice(2);
const executablePath = process.env.BROWSER_PATH;
const launch = {
  chromium: () => chromium.launch({ executablePath }),
  firefox: () => firefox.launch({ executablePath }),
  webkit: () => webkit.launch({ executablePath }),
  chrome: () => chromium.launch({ channel: 'chrome' }),
  msedge: () => chromium.launch({ channel: 'msedge' }),
}[name];
if (!launch) {
  throw new Error(`No browser named ${name}`);
}

// The line of an action the visitor approved. Since AI Connect's #1358 it has other words when the result never came.
const APPROVED = /^(Approved|Outcome unknown)$/;

// Asks for one pair of socks, approves each card the chat shows, and reads what the chat says in the end, and how many
// approvals it counts.
async function order(page: Page): Promise<{ approvals: number; said: string }> {
  await page.locator('.aic-field-input').fill('Order one pair of wool socks.');
  await page.keyboard.press('Enter');
  const approve = page.getByRole('button', { name: 'Approve', exact: true });
  const answer = page.locator('.aic-answer', { hasText: /Done|not placed|don't know/ });
  for (;;) {
    await approve.or(answer).first().waitFor();
    if (await answer.count() > 0) {
      // The browser may still be sending a request again on its own.
      await page.waitForTimeout(300);
      return { approvals: await page.getByText(APPROVED).count(), said: (await answer.last().innerText()).trim() };
    }
    // The card may leave before the click, and another one may take its place at once.
    await approve.click({ timeout: 1_000 }).catch(() => {});
  }
}

const browser = await launch();
const wrong: string[] = [];
console.log(`${name} ${browser.version()}`);
try {
  for (const http of ['HTTP/1.1', 'HTTP/2'] satisfies Http[]) {
    const shop = await openShop(http);
    for (const { name: trouble, says, losses } of TROUBLES) {
      console.log(`\n${http}. ${says}`);
      for (const tools of ['aiconnect', 'oncebound']) {
        const context = await browser.newContext({ viewport: { width: 560, height: 640 }, deviceScaleFactor: 2,
          ignoreHTTPSErrors: true });
        const page = await context.newPage();
        shop.reset(losses);
        await page.goto(`${shop.origin}/?tools=${tools}`);
        const { approvals, said } = await order(page);
        const orders = shop.orders().length;
        console.log(`  ${tools.padEnd(10)}  ${approvals} approved  ${shop.deliveries.length} delivered  ${orders} placed  "${said}"`);
        if (tools === 'oncebound' && (orders !== 1 || approvals !== 1 || !said.includes('Order #1 is placed'))) {
          wrong.push(`Oncebound, ${http}, ${trouble}: ${orders} orders for ${approvals} approvals, and the chat said "${said}"`);
        }
        if (pictures) {
          mkdirSync(pictures, { recursive: true });
          await page.screenshot({ path: `${pictures}/${name}-${http.replace(/\W/g, '')}-${trouble}-${tools}.png` });
        }
        await context.close();
      }
    }
    shop.close();
  }
} finally {
  await browser.close();
}
wrong.forEach((line) => console.error(line));
process.exitCode = wrong.length > 0 ? 1 : 0;
