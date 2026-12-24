// The ways a site can protect an order placed through a chat. Each one is a page and a shop, and both are the real code:
// AI Connect on the page, the MCP server SDK in the shop.

import { APPROVAL_TOKEN_META, McpToolSource } from '@tensorpass/aiconnect';
import type { ApprovalPolicy, McpFetch, ToolCallOptions, ToolSource } from '@tensorpass/aiconnect';
import { issueApprovalToken, verifyApprovalToken } from '@tensorpass/aiconnect/approval-token';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { OnceToolSource } from '../src/index.ts';
import { bindOnce, memoryStore } from '../src/server.ts';
import type { Entry, Store } from '../src/server.ts';
import { CALL_KEY_META } from '../src/wire.ts';
import { INTERRUPTED } from '../src/words.ts';
import { CHECKERS } from './people.ts';
import type { World } from './world.ts';

export interface Order {
  id: number;
  sku: string;
  qty: number;
  // When the shop kept it.
  at: number;
  // When the page sent the request it came from.
  sentAt: number;
}

export interface Shop {
  orders: Order[];
}

export interface Site {
  shop(): Shop;
  // `body` is the request's, read already: a browser reads a stream on another thread, in a time that is not the world's.
  receive(request: Request, body: unknown, crash: boolean): Promise<Response>;
  tools(fetch: McpFetch, storage: Storage): ToolSource;
  policy?: ApprovalPolicy;
}

export interface Defence {
  name: string;
  says: string;
  build(world: World): Site;
}

const ADDRESS = 'https://shop.example/mcp';
const NAME = 'shop';
const ORDER_TOOL = {
  description: 'Places an order.',
  inputSchema: z.object({ sku: z.string(), qty: z.number().int(), note: z.string().optional() }),
};
const said = (text: string, isError = false) => ({ isError, content: [{ type: 'text' as const, text }] });
const sentAtOf = (context: any) => Number(context.http.req.headers.get('x-sent-at'));

function place(world: World, shop: Shop, sku: string, qty: number, sentAt: number): string {
  const id = 1001 + shop.orders.length;
  shop.orders.push({ id, sku, qty, at: Date.now(), sentAt });
  world.note('shop', `writes order #${id}`);
  return `Order #${id} placed: ${qty} x ${sku}.`;
}

// Each rule reads the shop, the call and the MCP request, and throws, or returns a refusal, or null to let the order
// through.
type Rule = (shop: Shop, args: { sku: string; qty: number; note?: string }, context: any) =>
  string | null | Promise<string | null>;

interface Advice {
  rules?: Rule[];
  policy?: ApprovalPolicy;
  // The shop has a tool that lists the orders, and the model looks there before it orders again.
  lists?: boolean;
  source?: (fetch: McpFetch) => ToolSource;
}

const plainSource = (fetch: McpFetch) => new McpToolSource(ADDRESS, NAME, { fetch, announce: false });

function plainSite(world: World, { rules = [], policy, lists = false, source = plainSource }: Advice = {}): Site {
  const shop: Shop = { orders: [] };
  const order = async (args: { sku: string; qty: number; note?: string }, context: any) => {
    for (const rule of rules) {
      const refusal = await Promise.resolve(rule(shop, args, context)).catch((error: Error) => error.message);
      if (refusal) {
        world.note('shop', `refuses the order: ${refusal}`);
        return said(refusal, true);
      }
    }
    return said(place(world, shop, args.sku, args.qty, sentAtOf(context)));
  };
  // What each call was answered, by its key, for the copies of it. As the README asks, the shop reads the key before the
  // token, which the first copy spent, and a copy that comes meanwhile waits for the same answer.
  const answers = new Map<string, ReturnType<typeof order>>();
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: NAME, version: '1.0.0' });
    server.registerTool('place_order', ORDER_TOOL, (args, context) => {
      const key = context.mcpReq._meta?.[CALL_KEY_META];
      const answer = answers.get(String(key)) ?? order(args, context);
      if (key) {
        answers.set(String(key), answer);
      }
      return answer;
    });
    if (lists) {
      server.registerTool('list_orders', { description: 'Lists the visitor\'s orders.', annotations: { readOnlyHint: true } },
        () => said(shop.orders.map(({ id, sku, qty }) => `Order #${id}: ${qty} x ${sku}`).join('\n') || 'No orders.'));
    }
    return server;
  });
  return {
    shop: () => shop,
    receive: (request, parsedBody) => handler.fetch(request, { parsedBody }),
    tools: (fetch) => source(fetch),
    policy,
  };
}

// The README's one time approval token, issued by the site's server for a call the visitor's second factor confirmed. It
// lives five minutes there.
function oneTimeToken(lifeMs = 300_000): { rule: Rule; policy: ApprovalPolicy } {
  const key = 'a key of the shop that no page ever sees';
  const visitorId = 'visitor-1';
  // Durable, as the README asks of a store: it outlives the shop's process.
  const spent = new Set<string>();
  const store = { consume: async (id: string) => !spent.has(id) && Boolean(spent.add(id)) };
  return {
    rule: async (_shop, args, context) => {
      await verifyApprovalToken(String(context.mcpReq._meta?.[APPROVAL_TOKEN_META]),
        { toolName: 'place_order', arguments: args, visitorId }, { key, store });
      return null;
    },
    policy: {
      mode: 'ask', rules: [{ tool: 'place_order', effect: 'verify' }], factor: 'code',
      verifyAction: async ({ call }) => issueApprovalToken(
        { toolName: call.name, arguments: call.arguments, visitorId, expiresAt: Date.now() + lifeMs }, key),
    },
  };
}

// The README's short window. It compares what is ordered, and not the note a model may word differently.
const sameWithinAMinute: Rule = (shop, { sku, qty }) => (
  shop.orders.some((order) => order.sku === sku && order.qty === qty && Date.now() - order.at < 60_000)
    ? 'The same order was placed less than a minute ago, so this one is refused.' : null);

// AI Connect with its pull request #952, merged on 24 December 2026 and in no release yet: an answer lost on its way reads
// as 60 seconds of silence do, with an unknown outcome. What the shop itself answered still reads as a failure, and so does
// a call that never left, when the handshake before it failed.
function lostIsUnknown(fetch: McpFetch): ToolSource {
  let left = false;
  const source = plainSource((url, init) => {
    left ||= typeof init?.body === 'string' && JSON.parse(init.body).method === 'tools/call';
    return fetch(url, init);
  });
  return {
    listTools: (options) => source.listTools(options),
    resume: (name, callId, options) => source.resume(name, callId, options),
    callTool: (name, args, options: ToolCallOptions = {}) => {
      left = false;
      return source.callTool(name, args, options).catch((error: unknown) => {
        if (options.signal?.aborted || !left || typeof (error as { code?: unknown }).code === 'number') {
          throw error;
        }
        return INTERRUPTED;
      });
    },
  };
}

// AI Connect with its pull request #1361, merged the same day and in no release yet either: each call carries a key, and so
// does every copy of it that the browser sends.
const keyed = (fetch: McpFetch): McpFetch => (url, init) => {
  const message = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
  if (message?.method !== 'tools/call') {
    return fetch(url, init);
  }
  message.params._meta = { [CALL_KEY_META]: crypto.randomUUID(), ...message.params._meta };
  return fetch(url, { ...init, body: JSON.stringify(message) });
};

function everythingAdvised(world: World, tokenLifeMs?: number): Site {
  const { rule, policy } = oneTimeToken(tokenLifeMs);
  return plainSite(world, { rules: [sameWithinAMinute, rule], policy, lists: true,
    source: (fetch) => lostIsUnknown(keyed(fetch)) });
}

// The same site, with a model that never looks at what became of an order: it has no tool to look with.
function noLook(site: Site): Site {
  return { ...site, tools: (fetch, storage) => {
    const source = site.tools(fetch, storage);
    return {
      listTools: async (options) => (await source.listTools(options)).filter(({ name }) => !CHECKERS.includes(name)),
      callTool: (name, args, options) => source.callTool(name, args, options),
      resume: (name, callId, options) => source.resume?.(name, callId, options) ?? null,
    };
  } };
}

// One process of the shop, on the database it shares with the process after it. With `crash`, it dies just before it
// commits an order, and does nothing more.
function processOn(world: World, store: Store<Shop>, crash: boolean): Store<Shop> {
  const crashed = new Error('The process died');
  const never = () => new Promise<never>(() => {});
  let dead = false;
  return {
    atomically: (key, work) => (dead ? never() : store.atomically(key, async (tx, known) => {
      const next = await work(tx, known);
      if (crash && !known && next.state === 'done') {
        dead = true;
        world.note('shop', 'dies before the commit, which undoes that order');
        throw crashed;
      }
      return next;
    }).catch((error: unknown) => (error === crashed ? never() : Promise.reject(error)))),
  };
}

function onceSite(world: World, { store = memoryStore<Shop>({ orders: [] }), remembers = true }: {
  store?: Store<Shop> & { state: Shop }; remembers?: boolean } = {}): Site {
  const serve = (crash: boolean) => createMcpHandler(() => {
    const server = new McpServer({ name: NAME, version: '1.0.0' });
    bindOnce(server, processOn(world, store, crash)).registerTool('place_order', ORDER_TOOL,
      ({ sku, qty }, { tx, request }) => said(place(world, tx, sku, qty, sentAtOf(request))));
    return server;
  });
  return {
    shop: () => store.state,
    receive: (request, parsedBody, crash) => serve(crash).fetch(request, { parsedBody }),
    tools: (fetch, storage) => new OnceToolSource(ADDRESS, NAME,
      { fetch, announce: false, storage: remembers ? storage : null }),
  };
}

// Oncebound with one part taken out, to show that each is needed, and that the simulator notices.

// Says that a key no call has used is closed, and leaves it open.
function neverClosing(): Store<Shop> & { state: Shop } {
  const store = memoryStore<Shop>({ orders: [] });
  return {
    get state() {
      return store.state;
    },
    async atomically(key, work) {
      let unkept: Entry | undefined;
      try {
        return await store.atomically(key, async (tx, known) => {
          const next = await work(tx, known);
          if (!known && next.state === 'closed') {
            unkept = next;
            throw new Error('Not kept');
          }
          return next;
        });
      } catch (error) {
        if (unkept) {
          return unkept;
        }
        throw error;
      }
    },
  };
}

// Writes the order, then its entry, in two transactions.
function keepingApart(): Store<Shop> & { state: Shop } {
  const state: Shop = { orders: [] };
  const entries = new Map<string, Entry>();
  return {
    state,
    async atomically(key, work) {
      const entry = await work(state, entries.get(key));
      entries.set(key, entry);
      return entry;
    },
  };
}

// The first seven are the advice of AI Connect's README: piece by piece, then together, then together with a model that does
// not keep the fifth, which is the model's to keep.
export const DEFENCES: Defence[] = [
  { name: 'approval card', says: 'the visitor approves each order on a card', build: (world) => plainSite(world) },
  { name: 'one time token', says: 'a second factor gives each approval a token the shop takes once',
    build: (world) => {
      const { rule, policy } = oneTimeToken();
      return plainSite(world, { rules: [rule], policy });
    } },
  { name: 'one minute window', says: 'the shop refuses the same order within a minute',
    build: (world) => plainSite(world, { rules: [sameWithinAMinute] }) },
  { name: 'one key per call', says: 'each call has a key (#1361), and the shop gives every copy of it the first one\'s answer',
    build: (world) => plainSite(world, { source: (fetch) => plainSource(keyed(fetch)) }) },
  { name: 'look first', says: 'a lost answer reads as unknown (#952), and the model lists the orders before it orders again',
    build: (world) => plainSite(world, { lists: true, source: lostIsUnknown }) },
  { name: 'all five', says: 'the card, the token, the window, the key and the list together',
    build: (world) => everythingAdvised(world) },
  { name: 'all five, no look', says: 'the same, and the model forgets to look before it orders again',
    build: (world) => noLook(everythingAdvised(world)) },
  { name: 'Oncebound', says: 'the page settles a lost call before it does anything else', build: (world) => onceSite(world) },
];

// Two of them with one thing changed. A request held for longer than its token lives finds it dead, and a model that never
// checks its last actions is told of them all the same.
export const VARIANTS: Defence[] = [
  { name: 'all five, short token', says: 'the five, and the token lives one minute, as long as the window',
    build: (world) => everythingAdvised(world, 60_000) },
  { name: 'Oncebound, no look', says: 'Oncebound, and the model never checks its last actions',
    build: (world) => noLook(onceSite(world)) },
];

export const SABOTAGED: Defence[] = [
  { name: 'closes nothing', says: 'a key no call has used is said to be closed, and stays open',
    build: (world) => onceSite(world, { store: neverClosing() }) },
  { name: 'keeps the entry apart', says: 'an order and its entry are written in two transactions',
    build: (world) => onceSite(world, { store: keepingApart() }) },
  { name: 'forgets on reload', says: 'the page keeps its calls in memory alone',
    build: (world) => onceSite(world, { remembers: false }) },
];

export const ALL: Defence[] = [...DEFENCES, ...VARIANTS, ...SABOTAGED];
