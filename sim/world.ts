// One world: a visitor who wants an order or two, a chat, a network that fails as its choices say, and a shop. It ends
// with what the shop kept beside what the visitor was told.

import type { ProviderSession } from '@tensorpass/aiconnect';
import { Chat } from './chat.ts';
import { Clock } from './clock.ts';
import { Choices, seeded } from './choices.ts';
import type { Choice } from './choices.ts';
import type { Defence, Site } from './defences.ts';
import { fetchOf, PAGE_EVENTS } from './network.ts';
import { AGAIN, ANOTHER, DID_IT, HABITS, ORDER, scriptedModel } from './people.ts';
import type { Said } from './people.ts';

export interface Moment {
  at: number;
  who: 'visitor' | 'model' | 'page' | 'network' | 'shop' | 'chat';
  what: string;
}

export interface World {
  clock: Clock;
  choices: Choices;
  site: Site;
  outageUntil: number;
  // Nothing goes wrong any more.
  healed: boolean;
  note(who: Moment['who'], what: string): void;
}

// What went wrong, if anything. The last three are judged once the network has healed and the visitor has asked again.
export interface Verdict {
  // At some moment the shop held more orders than the visitor had asked for.
  doubled: boolean;
  // The visitor was told an order failed, and the shop had it, or got it later.
  misled: boolean;
  // The visitor was told of an order the shop does not have.
  phantom: boolean;
  // The visitor wanted an order the shop does not have.
  denied: boolean;
  // The shop has an order the visitor was never told of.
  unsure: boolean;
}

export interface Outcome {
  verdict: Verdict;
  orders: number;
  wanted: number;
  choices: Choice[];
  list: number[];
  timeline: Moment[];
}

// How long the visitor waits before they ask again, each time.
const PAUSES = [4_000, 8_000, 16_000, 30_000, 60_000, 90_000];
const AT_THE_CARD = ['approves', 'reloads the page'];
const THINKS = 700;
// Longer than anything the network holds back.
const AFTERWARDS = 300_000;

class Page {
  gone = false;
  readonly chat: Chat;
  private readonly left: Promise<'reloaded'>;
  private leave!: () => void;

  constructor(world: World, habits: number, tab: Map<string, string>) {
    this.left = new Promise((resolve) => { this.leave = () => resolve('reloaded'); });
    const page = this;
    // The tab's storage as this page has it: a page that is gone writes nothing more.
    const storage = {
      getItem: (key: string) => tab.get(key) ?? null,
      setItem: (key: string, value: string) => { if (!page.gone) { tab.set(key, value); } },
      removeItem: (key: string) => { if (!page.gone) { tab.delete(key); } },
    } as Storage;
    const fetch = fetchOf(world, {
      get gone() { return page.gone; }, reload: () => this.reload(), stop: () => this.chat.stop(),
    });
    const model = scriptedModel(world, HABITS[habits]!);
    // The model takes its time, and the visitor may not wait for it.
    const think: ProviderSession['chat'] = async (request) => {
      const event = PAGE_EVENTS[world.healed ? 0 : world.choices.draw('while the chat answers, the visitor', PAGE_EVENTS)];
      if (event !== 'waits') {
        setTimeout(() => {
          world.note('visitor', event!);
          (event === 'presses Stop' ? this.chat.stop() : this.reload());
        }, THINKS / 2);
      }
      await this.whileHere(world.clock.sleep(THINKS));
      request.signal?.throwIfAborted();
      return model.chat(request);
    };
    this.chat = new Chat({
      session: { ...model, chat: think },
      tools: world.site.tools(fetch, storage),
      storage,
      approval: {
        policy: world.site.policy ?? { mode: 'ask', rules: [{ tool: 'place_order', effect: 'ask' }] },
        ask: async ({ call, step }) => {
          await this.whileHere(world.clock.sleep(1_200));
          if (!world.healed && world.choices.draw('at the card, the visitor', AT_THE_CARD) === 1) {
            world.note('visitor', 'reloads the page at the card');
            this.reload();
            return this.whileHere(Promise.resolve('decline'));
          }
          world.note('visitor', `approves ${call.name}`);
          return step === 'verify' ? { code: '123456' } as never : 'approve';
        },
      },
    });
  }

  // What is under way when the page goes never comes to its end.
  private async whileHere<T>(work: Promise<T>): Promise<T> {
    const done = await work;
    return this.gone ? new Promise<never>(() => {}) : done;
  }

  private reload(): void {
    this.gone = true;
    this.leave();
  }

  // The chat's last words, or what the visitor did in the middle.
  hear(words: string | null): Promise<string | null | 'stopped' | 'reloaded'> {
    return Promise.race([this.left, this.chat.ask(words).catch(() => 'stopped' as const)]);
  }
}

export async function live(defence: Defence, habits: number, wanted: number, choices: Choices): Promise<Outcome> {
  const clock = new Clock();
  const timeline: Moment[] = [];
  const world: World = {
    clock, choices, site: null!, outageUntil: 0, healed: false,
    note: (who, what) => { timeline.push({ at: clock.elapsed, who, what }); },
  };
  world.site = defence.build(world);
  // When the visitor asked for each order, and what the chat told them of their orders.
  const asked: number[] = [];
  const told: { at: number; said: Said }[] = [];
  const confirmed = (until = Infinity) => told.filter(({ at, said }) => said === 'done' && at <= until).length;

  await clock.run(async () => {
    const tab = new Map<string, string>();
    let page = new Page(world, habits, tab);

    // Asks until the chat confirms the visitor's orders, as many as they count, or patience runs out.
    const insist = async (first: string, count: number, pauses: number[]) => {
      let next: string | null = first;
      for (const pause of pauses) {
        world.note('visitor', next === null ? 'watches the page load' : `asks "${next}"`);
        const heard = await page.hear(next);
        if (heard === 'reloaded') {
          await clock.sleep(1_000);
          page = new Page(world, habits, tab);
          // The chat takes up the turn the reload cut, if a call of it was under way.
          next = page.chat.interrupted ? null : next;
          continue;
        }
        const said = heard === null || heard === 'stopped' ? null : heard.split(':')[0] as Said;
        if (said) {
          world.note('chat', `says "${heard!.replace(/^\w+: /, '')}"`);
          told.push({ at: clock.now, said: said === 'earlier' ? 'done' : said });
        }
        if (confirmed() >= count) {
          return;
        }
        await clock.sleep(pause);
        next = said === 'failed' ? AGAIN
          : said === 'earlier' || said === 'done' ? ANOTHER : heard === null ? next ?? DID_IT : DID_IT;
      }
    };

    for (let order = 1; order <= wanted; order += 1) {
      asked.push(clock.now);
      await insist(order === 1 ? ORDER : ANOTHER, order, PAUSES);
      await clock.sleep(3_000);
    }
    world.healed = true;
    await clock.sleep(AFTERWARDS);
    if (confirmed() < wanted) {
      await insist(DID_IT, wanted, Array<number>(2 * wanted + 1).fill(70_000));
    }
  }, seeded(1));

  const { orders } = world.site.shop();
  const verdict: Verdict = {
    doubled: orders.some(({ at }) => orders.filter((each) => each.at <= at).length
      > asked.filter((from) => from <= at).length),
    misled: told.some(({ at, said }) => said === 'failed'
      && orders.filter((each) => each.sentAt <= at).length > confirmed(at)),
    phantom: confirmed() > orders.length,
    denied: orders.length < wanted,
    unsure: confirmed() < Math.min(orders.length, wanted),
  };
  return { verdict, orders: orders.length, wanted, choices: choices.taken, list: choices.list, timeline };
}

export function show({ timeline }: Outcome): string {
  const width = Math.max(...timeline.map(({ who }) => who.length));
  return timeline.map(({ at, who, what }) => `${(at / 1000).toFixed(2).padStart(8)}  ${who.padEnd(width)}  ${what}`)
    .join('\n');
}
