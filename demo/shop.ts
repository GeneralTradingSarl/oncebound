// The shop of this page, and the way to it. The MCP client, the MCP server and both chats are the published packages:
// what this file makes up is the wire between them, slow enough to watch, and broken the way the visitor chose.

import { McpToolSource } from '@tensorpass/aiconnect';
import type { McpFetch, ToolSource } from '@tensorpass/aiconnect';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { KEY_META, OnceToolSource, SETTLE_TOOL } from '../src/index.ts';
import { bindOnce, memoryStore } from '../src/server.ts';

// What happens to each delivery of an order, in turn. Every one after those is fine.
//   again    the order is written, the connection dies, and the browser sends the request again by itself
//   lost     the order is written, and the page hears an error
//   late     the page hears an error, and the request reaches the shop afterwards
//   silence  the order is written, the page hears an error, and nothing gets through for a while
export type Fate = 'again' | 'lost' | 'late' | 'silence';

// One way across the wire, as it is drawn.
export interface Leg {
  from: 'page' | 'shop';
  label: string;
  // The same on a narrow screen.
  short?: string;
  // Whether it is about an order, or asks what became of one.
  about: 'order' | 'question';
  ends: 'arrives' | 'lost';
  ms: number;
}

export interface Watcher {
  leg(leg: Leg): void;
  // What the shop does with a delivery: a new order has a number.
  shop(what: string, order?: number): void;
}

const ONE_WAY_MS = 620;
const LATE_MS = 1_100;
const SILENCE_MS = 4_500;
const ADDRESS = 'https://shop.example/mcp';

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
const failed = () => new TypeError('Failed to fetch');

export interface Shop {
  tools: ToolSource;
  // How many orders the visitor approved, and how many the shop has.
  approved(): number;
  orders(): number;
}

export function openShop(guarded: boolean, fates: Fate[], watcher: Watcher): Shop {
  const store = memoryStore<{ orders: string[] }>({ orders: [] });
  const plain: { orders: string[] } = { orders: [] };
  const book = () => (guarded ? store.state : plain).orders;
  const tool = { description: 'Places an order.', inputSchema: z.object({ item: z.string(), qty: z.number() }) };
  const write = (orders: string[], item: string, qty: number) => {
    orders.push(item);
    return { content: [{ type: 'text' as const, text: `Order #${orders.length} is placed: ${qty} x ${item}.` }] };
  };
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'shop', version: '1.0.0' });
    if (guarded) {
      bindOnce(server, store).registerTool('place_order', tool, ({ item, qty }, { tx }) => write(tx.orders, item, qty));
    } else {
      server.registerTool('place_order', tool, ({ item, qty }) => write(plain.orders, item, qty));
    }
    return server;
  });

  let silentUntil = 0;
  const fetch: McpFetch = async (url, init) => {
    const body = JSON.parse(String(init!.body));
    const request = () => new Request(url, { method: 'POST', headers: init!.headers, body: String(init!.body) });
    if (body.method !== 'tools/call') {
      return handler.fetch(request());
    }
    const { name, arguments: args, _meta } = body.params;
    const asking = name === SETTLE_TOOL;
    const about = asking ? 'question' : 'order';
    const key = String((asking ? args.key : _meta?.[KEY_META]) ?? '').slice(0, 4);
    const label = `${asking ? 'what became of' : 'order'}${key && ` ${key}`}${asking ? '?' : ''}`;

    // The shop's side of one delivery.
    const deliver = async (): Promise<{ response: Response; answer: string }> => {
      const before = book().length;
      const response = await handler.fetch(request());
      const { result } = await response.clone().json();
      const text: string = result.content[0].text;
      if (book().length > before) {
        watcher.shop('writes', book().length);
        return { response, answer: `order #${book().length}` };
      }
      if (asking) {
        watcher.shop(text === 'closed' ? `closes ${key}` : `knows ${key}`);
        return { response, answer: text === 'closed' ? 'closed for good' : text };
      }
      watcher.shop(result.isError ? 'turns it away' : 'has it already');
      return { response, answer: result.isError ? 'closed' : text.match(/Order #\d+/)![0].toLowerCase() };
    };

    const send = async (words: string): Promise<Response> => {
      const out = { from: 'page', label: words, about, ...(asking && { short: `${key}?` }) } as const;
      if (performance.now() < silentUntil) {
        watcher.leg({ ...out, ends: 'lost', ms: ONE_WAY_MS / 2 });
        await pause(ONE_WAY_MS);
        throw failed();
      }
      const fate = asking ? undefined : fates.shift();
      if (fate === 'late') {
        watcher.leg({ ...out, ends: 'arrives', ms: ONE_WAY_MS + LATE_MS });
        setTimeout(() => {
          void deliver().then(({ answer }) => {
            watcher.leg({ from: 'shop', label: answer, about, ends: 'lost', ms: ONE_WAY_MS / 2 });
          });
        }, ONE_WAY_MS + LATE_MS);
        await pause(ONE_WAY_MS);
        throw failed();
      }
      watcher.leg({ ...out, ends: 'arrives', ms: ONE_WAY_MS });
      await pause(ONE_WAY_MS);
      const { response, answer } = await deliver();
      watcher.leg({ from: 'shop', label: answer, about, ends: fate ? 'lost' : 'arrives',
        ms: fate ? ONE_WAY_MS / 2 : ONE_WAY_MS });
      if (fate === 'silence') {
        silentUntil = performance.now() + SILENCE_MS;
      }
      await pause(ONE_WAY_MS);
      if (fate === 'again') {
        return send(`${label}, again`);
      }
      if (fate) {
        throw failed();
      }
      return response;
    };

    // The page hears its own Stop at once, whatever is on the wire.
    const stopped = new Promise<never>((_, reject) => {
      init!.signal?.addEventListener('abort', () => reject(init!.signal!.reason), { once: true });
    });
    return Promise.race([send(label), stopped]);
  };

  let approved = 0;
  const Source = guarded ? OnceToolSource : McpToolSource;
  const source: ToolSource = new Source(ADDRESS, 'shop', { fetch, announce: false });
  return {
    tools: {
      listTools: (options) => source.listTools(options),
      resume: (name, callId, options) => source.resume?.(name, callId, options) ?? null,
      callTool(name, args, options) {
        approved += name === 'place_order' ? 1 : 0;
        return source.callTool(name, args, options);
      },
    },
    approved: () => approved,
    orders: () => book().length,
  };
}
