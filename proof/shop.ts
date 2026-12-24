// A shop on a real HTTP server and a real database. It loses the answers of its first orders the way a restart does: the
// order is in the database, and the connection dies before the answer leaves. Behind a proxy, the connection to the
// browser lives on, and the proxy answers in the shop's place.

import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createSecureServer } from 'node:http2';
import type { Http2ServerRequest } from 'node:http2';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { build } from 'esbuild';
import { z } from 'zod';
import { bindOnce } from '../src/server.ts';
import { sqliteStore } from '../src/sqlite.ts';
import { CALL_KEY_META, KEY_META } from '../src/wire.ts';
import { certificate } from './certificate.ts';

// Six pictures, as a shop's page has: the browser opens a few connections for them, and keeps them for what comes next.
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M2 0h3v4l3 2v2H4L2 6z" fill="#175"/></svg>';
const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Shop</title>
<style>
  body { font: 16px system-ui; margin: 1rem auto; max-width: 30rem }
  img { width: 2rem; margin-right: 1rem }
  aiconnect-chat { display: block; height: 34rem }
</style>
<p>${Array.from({ length: 6 }, (_, at) => `<img src="/socks.svg?${at}" alt="">`).join('')}</p>
<aiconnect-chat system="You help the visitors of a shop."></aiconnect-chat>
<script src="/page.js"></script>
<script src="/aiconnect-elements.js"></script>
</html>`;

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function hangUp(request: IncomingMessage) {
  const { stream } = request as unknown as Partial<Http2ServerRequest>;
  if (stream) {
    stream.session!.destroy();
  } else {
    request.socket.destroy();
  }
}

export type Http = 'HTTP/1.1' | 'HTTP/2';
export type Loss = 'connection' | 'proxy';

export interface Order {
  id: number;
  item: string;
  qty: number;
}

// An order that reached the shop: the key it came with, the order it made if it made one, and what became of the answer.
export interface Delivery {
  key: string;
  order?: number;
  loss?: Loss;
}

export interface ShopOptions {
  // The page the shop shows, how long it takes to write an order, and who hears of each delivery.
  page?: string;
  orderMs?: number;
  delivered?: (delivery: Delivery) => void;
}

export async function openShop(http: Http, { page = PAGE, orderMs = 0, delivered }: ShopOptions = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE orders (id INTEGER PRIMARY KEY, item TEXT, qty INTEGER, key TEXT UNIQUE)');
  const store = sqliteStore(db);
  const tool = { description: 'Places an order.', inputSchema: z.object({ item: z.string(), qty: z.number() }) };
  const receipt = ({ item, qty }: { item: string; qty: number }, id: unknown) => (
    { content: [{ type: 'text' as const, text: `Order #${id} is placed: ${qty} x ${item}.` }] });
  const place = (order: { item: string; qty: number }) => (
    receipt(order, db.prepare('INSERT INTO orders (item, qty) VALUES (?, ?)').run(order.item, order.qty).lastInsertRowid));
  // The same without Oncebound, as AI Connect's README shows it since #1361: the key of the call is in a unique column, so a
  // copy of it writes nothing, and gets the first one's order. The latest release, 0.1.27, gives its calls no key.
  const placeByKey = (order: { item: string; qty: number }, { mcpReq }: { mcpReq: { _meta?: Record<string, unknown> } }) => {
    const key = String(mcpReq._meta?.[CALL_KEY_META] ?? randomUUID());
    db.prepare('INSERT INTO orders (item, qty, key) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING')
      .run(order.item, order.qty, key);
    return receipt(order, db.prepare('SELECT id FROM orders WHERE key = ?').get(key)!.id);
  };
  // `/mcp` runs its orders once, and `/mcp?plain` is the shop without Oncebound.
  const mcp = createMcpHandler(({ requestInfo }) => {
    const server = new McpServer({ name: 'shop', version: '1.0.0' });
    if (new URL(requestInfo!.url).searchParams.has('plain')) {
      server.registerTool('place_order', tool, placeByKey);
    } else {
      bindOnce(server, store).registerTool('place_order', tool, place);
    }
    return server;
  });

  const files: Record<string, [string, string | Uint8Array]> = {
    '/': ['text/html', page],
    '/socks.svg': ['image/svg+xml', PICTURE],
    '/page.js': ['text/javascript', (await build({ entryPoints: [here('page.ts')], bundle: true, format: 'iife', write: false,
      logLevel: 'error' })).outputFiles[0]!.contents],
    '/aiconnect-elements.js': ['text/javascript',
      await readFile(here('../node_modules/@tensorpass/aiconnect-elements/dist/aiconnect-elements.js'))],
  };
  let losses: Loss[] = [];
  const deliveries: Delivery[] = [];
  const orders = () => db.prepare('SELECT id, item, qty FROM orders').all() as unknown as Order[];

  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url!, origin);
    if (url.pathname !== '/mcp') {
      const file = files[url.pathname];
      await setTimeout(url.pathname === '/socks.svg' ? 100 : 0);
      response.writeHead(file ? 200 : 404, { 'content-type': file?.[0] ?? 'text/plain' }).end(file?.[1]);
      return;
    }
    const body = await bodyOf(request);
    const call = request.method === 'POST' ? JSON.parse(String(body)) : {};
    const ordering = call.method === 'tools/call' && call.params.name === 'place_order';
    const headers = Object.entries(request.headers as Record<string, string>).filter(([name]) => !name.startsWith(':'));
    await setTimeout(ordering ? orderMs : 0);
    const before = orders().length;
    const reply = await mcp.fetch(new Request(url, { method: request.method, headers,
      ...(body.length > 0 && { body: new Uint8Array(body) }) }));
    const said = Buffer.from(await reply.arrayBuffer());
    if (ordering) {
      const [loss, made] = [losses.shift(), orders()];
      const delivery = { key: String(call.params._meta?.[KEY_META] ?? 'no key'), loss,
        ...(made.length > before && { order: made.at(-1)!.id }) };
      deliveries.push(delivery);
      delivered?.(delivery);
      if (loss === 'connection') {
        hangUp(request);
        return;
      }
      if (loss === 'proxy') {
        response.writeHead(502, { 'content-type': 'text/html' }).end('<h1>502 Bad Gateway</h1>');
        return;
      }
    }
    response.writeHead(reply.status, Object.fromEntries(reply.headers)).end(said);
  };
  // Node gives requests over HTTP/2 the face of those over HTTP/1.1.
  const server = http === 'HTTP/2'
    ? createSecureServer(certificate(), answer as unknown as Parameters<typeof createSecureServer>[1])
    : createServer({ keepAliveTimeout: 60_000 }, answer);
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const origin = `${http === 'HTTP/2' ? 'https' : 'http'}://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    deliveries,
    orders,
    // Starts again with no order, and with the answers of the next orders to lose.
    reset(next: Loss[]) {
      db.exec('DELETE FROM orders; DELETE FROM once_calls');
      deliveries.length = 0;
      losses = [...next];
    },
    close() {
      if ('closeAllConnections' in server) {
        server.closeAllConnections();
      }
      server.close();
    },
  };
}
