// The way between the page and the site, which loses, holds, cuts and repeats what crosses it.

import type { World } from './world.ts';

// What can happen to one request, after the first, which is that nothing does.
export interface Fate {
  says: string;
  // When the site receives it, in milliseconds after the page sent it, or never.
  arrives: number | null;
  // What the page gets.
  page: 'answer' | 'error' | 'silence' | 'bad gateway' | 'half an answer';
  // The browser sends the request again by itself, on a new connection, because the first one died with no answer.
  again?: boolean;
  // The site's process dies once the action ran, just before it keeps anything more.
  crash?: boolean;
  // How long nothing reaches the site from now on.
  outage?: number;
}

const WAY = 40;
const PAGE_EVENT = 60;
const ROUND_TRIP = 80;

export const FATES: Fate[] = [
  { says: 'arrives, and is answered', arrives: WAY, page: 'answer' },
  { says: 'arrives, but the connection dies before the answer', arrives: WAY, page: 'error' },
  { says: 'arrives, but the answer never comes', arrives: WAY, page: 'silence' },
  { says: 'is lost on its way, with an error', arrives: null, page: 'error' },
  { says: 'is lost on its way, in silence', arrives: null, page: 'silence' },
  { says: 'arrives, but a proxy answers 502 in the site\'s place', arrives: WAY, page: 'bad gateway' },
  { says: 'arrives, but its answer is cut in half', arrives: WAY, page: 'half an answer' },
  { says: 'gives the page an error, and arrives 2 seconds later', arrives: 2_000, page: 'error' },
  { says: 'is held on its way for 75 seconds, then arrives', arrives: 75_000, page: 'silence' },
  { says: 'arrives, the connection dies, and the browser sends it again', arrives: WAY, page: 'answer', again: true },
  { says: 'arrives, the browser sends it again, and that connection dies too', arrives: WAY, page: 'error', again: true },
  { says: 'arrives, and the site\'s process dies in the middle of it', arrives: WAY, page: 'error', crash: true },
  { says: 'arrives, then the site is out of reach for 50 seconds', arrives: WAY, page: 'error', outage: 50_000 },
];

const SAYS = FATES.map(({ says }) => says);
export const PAGE_EVENTS = ['waits', 'reloads the page', 'presses Stop'] as const;

const BAD_GATEWAY = { status: 502, headers: { 'content-type': 'text/html' } };
const JSON_ANSWER = { status: 200, headers: { 'content-type': 'application/json' } };

// `fetch`, as one page of the world has it. A page that is gone hears nothing more.
export function fetchOf(world: World, page: { gone: boolean; reload: () => void; stop: () => void }) {
  return async (url: string | URL, init: RequestInit = {}): Promise<Response> => {
    const { clock, choices } = world;
    const sentAt = clock.now;
    const body = typeof init.body === 'string' ? init.body : undefined;
    const message = body ? JSON.parse(body) : {};
    const call = message.method === 'tools/call' ? String(message.params.name) : null;

    const deliver = async (crash = false): Promise<Response> => {
      const headers = new Headers(init.headers);
      headers.set('x-sent-at', String(sentAt));
      return world.site.receive(new Request(url, { method: init.method, headers, body }), message, crash);
    };
    const heard = new Promise<Response>((resolve, reject) => {
      // The page gives up on a request of its own accord: the request goes on without it.
      init.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
      if (page.gone) {
        return;
      }
      if (clock.now < world.outageUntil) {
        world.note('network', call ? `${call} finds the site out of reach` : 'the site is out of reach');
        setTimeout(() => reject(new TypeError('Failed to fetch')), ROUND_TRIP);
        return;
      }
      // Only calls meet trouble, until the network heals. A list of tools that fails sends nothing, and the visitor
      // asks again.
      const trouble = call !== null && !world.healed;
      const fate = FATES[trouble ? choices.draw(call, SAYS) : 0]!;
      const event = trouble ? PAGE_EVENTS[choices.draw('meanwhile, the visitor', PAGE_EVENTS)] : 'waits';
      if (call) {
        world.note('network', `${call} ${fate.says}`);
      }
      if (event !== 'waits') {
        setTimeout(() => {
          world.note('visitor', event!);
          (event === 'presses Stop' ? page.stop : page.reload)();
        }, PAGE_EVENT);
      }
      let answer: Promise<Response> | undefined;
      if (fate.arrives !== null) {
        setTimeout(() => {
          answer = deliver(fate.crash);
          answer.catch(() => {});
          if (fate.outage) {
            world.outageUntil = clock.now + fate.outage;
          }
        }, fate.arrives);
      }
      if (fate.again) {
        setTimeout(() => {
          world.note('network', `the browser sends ${call} again by itself`);
          answer = deliver();
          answer.catch(() => {});
        }, PAGE_EVENT);
      }
      if (fate.page === 'silence') {
        return;
      }
      setTimeout(async () => {
        if (fate.page === 'error') {
          reject(new TypeError('Failed to fetch'));
        } else if (fate.page === 'bad gateway') {
          resolve(new Response('<h1>502 Bad Gateway</h1>', BAD_GATEWAY));
        } else {
          const response = await answer!;
          resolve(fate.page === 'answer' ? response
            : new Response((await response.text()).slice(0, 40), JSON_ANSWER));
        }
      }, fate.again ? PAGE_EVENT + ROUND_TRIP : ROUND_TRIP);
    });
    const response = await heard;
    return page.gone ? new Promise(() => {}) : response;
  };
}
