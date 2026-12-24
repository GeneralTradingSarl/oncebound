// A shop on a real HTTP server and a real database. It loses the answers of its first orders the way a restart does: the
// order is in the database, and the connection dies before the answer leaves. Behind a proxy, the connection to the
// browser lives on, and the proxy answers in the shop's place.

import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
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
import { KEY_META } from '../src/wire.ts';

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

export type Loss = 'connection' | 'proxy';

export interface Order {
  id: number;
  item: string;
  qty: number;
}

export async function openShop() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE orders (id INTEGER PRIMARY KEY, item TEXT, qty INTEGER)');
  const store = sqliteStore(db);
  const tool = { description: 'Places an order.', inputSchema: z.object({ item: z.string(), qty: z.number() }) };
  const place = ({ item, qty }: { item: string; qty: number }) => {
    const { lastInsertRowid } = db.prepare('INSERT INTO orders (item, qty) VALUES (?, ?)').run(item, qty);
    return { content: [{ type: 'text' as const, text: `Order #${lastInsertRowid} is placed: ${qty} x ${item}.` }] };
  };
  // `/mcp` runs its orders once. `/mcp?plain` is the same shop without Oncebound.
  const mcp = createMcpHandler(({ requestInfo }) => {
    const server = new McpServer({ name: 'shop', version: '1.0.0' });
    if (new URL(requestInfo!.url).searchParams.has('plain')) {
      server.registerTool('place_order', tool, place);
    } else {
      bindOnce(server, store).registerTool('place_order', tool, place);
    }
    return server;
  });

  const files: Record<string, [string, string | Uint8Array]> = {
    '/': ['text/html', PAGE],
    '/socks.svg': ['image/svg+xml', PICTURE],
    '/page.js': ['text/javascript', (await build({ entryPoints: [here('page.ts')], bundle: true, format: 'iife', write: false,
      logLevel: 'error' })).outputFiles[0]!.contents],
    '/aiconnect-elements.js': ['text/javascript',
      await readFile(here('../node_modules/@tensorpass/aiconnect-elements/dist/aiconnect-elements.js'))],
  };
  let losses: Loss[] = [];
  const deliveries: string[] = [];

  const server = createServer({ keepAliveTimeout: 60_000 }, async (request, response) => {
    const url = new URL(request.url!, `http://${request.headers.host}`);
    if (url.pathname !== '/mcp') {
      const file = files[url.pathname];
      await setTimeout(url.pathname === '/socks.svg' ? 100 : 0);
      response.writeHead(file ? 200 : 404, { 'content-type': file?.[0] ?? 'text/plain' }).end(file?.[1]);
      return;
    }
    const body = await bodyOf(request);
    const call = request.method === 'POST' ? JSON.parse(String(body)) : {};
    const ordering = call.method === 'tools/call' && call.params.name === 'place_order';
    const answer = await mcp.fetch(new Request(url, { method: request.method, headers: request.headers as HeadersInit,
      ...(body.length > 0 && { body: new Uint8Array(body) }) }));
    const said = Buffer.from(await answer.arrayBuffer());
    if (ordering) {
      deliveries.push(String(call.params._meta?.[KEY_META] ?? 'no key'));
      const loss = losses.shift();
      if (loss === 'connection') {
        request.socket.destroy();
        return;
      }
      if (loss === 'proxy') {
        response.writeHead(502, { 'content-type': 'text/html' }).end('<h1>502 Bad Gateway</h1>');
        return;
      }
    }
    response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(said);
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });

  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    deliveries,
    orders: () => db.prepare('SELECT * FROM orders').all() as unknown as Order[],
    // Starts again with no order, and with the answers of the next orders to lose.
    reset(next: Loss[]) {
      db.exec('DELETE FROM orders; DELETE FROM once_calls');
      deliveries.length = 0;
      losses = [...next];
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
