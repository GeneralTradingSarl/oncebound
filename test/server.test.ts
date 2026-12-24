import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { after, describe, it } from 'node:test';
import { z } from 'zod';
import { bindOnce, memoryStore, outside } from '../src/server.ts';
import type { OnceOptions, Store } from '../src/server.ts';
import { POSTGRES_TABLE, postgresStore } from '../src/postgres.ts';
import { sqliteStore } from '../src/sqlite.ts';
import { CALL_KEY_META, KEY_META, SETTLE_TOOL } from '../src/wire.ts';
import { said, SDKS, serve } from './shop.ts';
import type { Sdk } from './shop.ts';

const KEY = 'a'.repeat(32);
const ORDER = { inputSchema: z.object({ sku: z.string(), qty: z.number() }) };

// Calls a tool as a page does, and reads the text of its result. A key goes under our name for it, and an object is the whole
// `_meta` of the call.
function caller(handler: (request: Request) => Promise<Response>) {
  return async (name: string, args: object, key?: string | Record<string, string>, headers: Record<string, string> = {}) => {
    const response = await handler(new Request('https://shop.example/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-11-25', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name, arguments: args, ...(key && { _meta: typeof key === 'string' ? { [KEY_META]: key } : key }) } }),
    }));
    const body = await response.text();
    const message = JSON.parse(body.match(/^data: (.*)$/m)?.[1] ?? body);
    assert.ok(message.result, body);
    return { text: message.result.content[0].text as string, isError: Boolean(message.result.isError) };
  };
}

// A shop that keeps its orders in the same place as its ledger.
interface Books {
  store: Store<any>;
  write(tx: any, sku: string): void | Promise<void>;
  orders(): Promise<string[]> | string[];
}

const stores: Record<string, () => Books | Promise<Books>> = {
  memoryStore() {
    const store = memoryStore<{ orders: string[] }>({ orders: [] });
    return { store, write: (tx, sku) => { tx.orders.push(sku); }, orders: () => store.state.orders };
  },
  sqliteStore() {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE orders (sku TEXT)');
    return {
      store: sqliteStore(db),
      write: (tx, sku) => { tx.prepare('INSERT INTO orders VALUES (?)').run(sku); },
      orders: () => db.prepare('SELECT sku FROM orders').all().map((row) => String(row.sku)),
    };
  },
};

// The Postgres of the CI, or one of yours: POSTGRES_URL=postgres://... npm test
const url = process.env.POSTGRES_URL;
if (url) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: 20 });
  after(() => pool.end());
  await pool.query(POSTGRES_TABLE);
  await pool.query('CREATE TABLE IF NOT EXISTS orders (sku text)');
  stores.postgresStore = async () => {
    await pool.query('TRUNCATE orders, once_calls');
    return {
      store: postgresStore(pool),
      write: (tx, sku) => tx.query('INSERT INTO orders VALUES ($1)', [sku]),
      orders: async () => (await pool.query('SELECT sku FROM orders')).rows.map((row) => row.sku),
    };
  };
}

function shopOf(sdk: Sdk, { store, write }: Books, options?: OnceOptions) {
  return caller(serve(sdk, (server) => {
    bindOnce(server, store, options).registerTool('place_order', ORDER, ({ sku, qty }, { tx }) => {
      const written = write(tx, sku);
      const answer = () => {
        if (qty === 0) {
          throw new Error('the card reader is on fire');
        }
        return qty > 9 ? said('Out of stock', true) : said(`Placed: ${qty} x ${sku}`);
      };
      return written instanceof Promise ? written.then(answer) : answer();
    });
  }));
}

for (const sdk of SDKS) {
  for (const [name, open] of Object.entries(stores)) {
    describe(`${name} behind ${sdk}`, () => {
      const socks = { sku: 'socks', qty: 1 };

      it('runs a call once, and answers each delivery of it the same', async () => {
        const books = await open();
        const call = shopOf(sdk, books);
        const answers = await Promise.all(Array.from({ length: 12 }, () => call('place_order', socks, KEY)));
        assert.deepEqual(new Set(answers.map(({ text }) => text)), new Set(['Placed: 1 x socks']));
        assert.deepEqual(await books.orders(), ['socks']);
        assert.equal((await call(SETTLE_TOOL, { key: KEY, tool: 'place_order' })).text, 'done');
      });

      it('takes the key AI Connect gives a call, when the page has none of ours', async () => {
        const books = await open();
        const call = shopOf(sdk, books);
        const [first, second] = ['q83vEjRWeJCrze8SNFZ4kA', 'EjRWeJCrze8SNFZ4kKvN7w'];
        const copies = await Promise.all(Array.from({ length: 3 }, () => call('place_order', socks, { [CALL_KEY_META]: first })));
        assert.deepEqual(new Set(copies.map(({ text }) => text)), new Set(['Placed: 1 x socks']));
        assert.equal((await books.orders()).length, 1);
        await call('place_order', socks, { [CALL_KEY_META]: second });
        assert.equal((await books.orders()).length, 2);
        // A page with our half sends both on AI Connect's main, and asks about ours.
        await call('place_order', socks, { [CALL_KEY_META]: 'AAAAAAAAAAAAAAAAAAAAAA', [KEY_META]: KEY });
        assert.equal((await call(SETTLE_TOOL, { key: KEY, tool: 'place_order' })).text, 'done');
      });

      it('closes a key no call has used, so a call that arrives later does not run', async () => {
        const books = await open();
        const call = shopOf(sdk, books);
        assert.equal((await call(SETTLE_TOOL, { key: KEY, tool: 'place_order' })).text, 'closed');
        const late = await call('place_order', socks, KEY);
        assert.ok(late.isError);
        assert.match(late.text, /did not run/);
        assert.deepEqual(await books.orders(), []);
      });

      it('gives one answer when a call and the question about it race', async () => {
        const books = await open();
        const call = shopOf(sdk, books);
        for (let round = 0; round < 20; round += 1) {
          const key = String(round).padStart(16, '0');
          const before = (await books.orders()).length;
          const [placed, outcome] = await Promise.all([
            call('place_order', socks, key), call(SETTLE_TOOL, { key, tool: 'place_order' })]);
          assert.equal(placed.isError, outcome.text === 'closed');
          assert.equal((await books.orders()).length, before + (outcome.text === 'done' ? 1 : 0));
        }
      });

      it('undoes an action that fails, and remembers the refusal', async () => {
        const books = await open();
        const call = shopOf(sdk, books);
        const refused = await call('place_order', { sku: 'socks', qty: 10 }, KEY);
        assert.deepEqual(refused, { text: 'Out of stock', isError: true });
        const thrown = await call('place_order', { sku: 'socks', qty: 0 }, KEY.replaceAll('a', 'b'));
        assert.deepEqual(thrown, { text: 'the card reader is on fire', isError: true });
        assert.deepEqual(await books.orders(), []);
        assert.equal((await call(SETTLE_TOOL, { key: KEY, tool: 'place_order' })).text, 'refused');
        assert.deepEqual(await call('place_order', { sku: 'socks', qty: 10 }, KEY), refused);
      });

      it('refuses a key used for another call', async () => {
        const books = await open();
        const call = shopOf(sdk, books);
        await call('place_order', socks, KEY);
        const other = await call('place_order', { sku: 'hat', qty: 1 }, KEY);
        assert.ok(other.isError);
        assert.match(other.text, /belongs to another call/);
        assert.deepEqual(await books.orders(), ['socks']);
      });

      it('runs a call like any other when it has no key, or one that can\'t be a key', async () => {
        const books = await open();
        const call = shopOf(sdk, books);
        for (const key of [undefined, undefined, 'short', 'short', 'long'.repeat(60), 'long'.repeat(60)]) {
          assert.equal((await call('place_order', socks, key)).text, 'Placed: 1 x socks');
        }
        assert.equal((await books.orders()).length, 6);
      });

      it('answers the owner of a key and nobody else', async () => {
        const books = await open();
        const visitorOf = (request: any) => (request.requestInfo?.headers.visitor
          ?? request.http?.req.headers.get('visitor')) as string;
        const call = shopOf(sdk, books, { owner: visitorOf });
        assert.equal((await call('place_order', socks, KEY, { visitor: 'ada' })).text, 'Placed: 1 x socks');
        assert.match((await call('place_order', socks, KEY, { visitor: 'eve' })).text, /belongs to another call/);
        assert.deepEqual(await books.orders(), ['socks']);
      });
    });
  }

  describe(`outside behind ${sdk}`, () => {
    // A payment provider that refuses to charge twice for one idempotency key, and loses the answers it is told to.
    function provider(lost: number) {
      const charges = new Map<string, number>();
      let sends = 0;
      const pay = async ({ cents }: { cents: number }, { key }: { key: string }) => {
        sends += 1;
        charges.set(key, cents);
        if (sends <= lost) {
          throw new TypeError('fetch failed');
        }
        return cents > 9_999 ? said('Card declined', true) : said(`Charged ${cents}`);
      };
      const call = caller(serve(sdk, (server) => {
        bindOnce(server, store).registerTool('pay', { inputSchema: z.object({ cents: z.number() }) }, outside(pay));
      }));
      const store = memoryStore({});
      return { call, charges, sends: () => sends };
    }

    it('sends the action again with the same key until the provider answers', async () => {
      const { call, charges, sends } = provider(3);
      const paid = await call('pay', { cents: 500 }, KEY);
      assert.ok(paid.isError);
      assert.match(paid.text, /its end is not known yet/);
      const settle = () => call(SETTLE_TOOL, { key: KEY, tool: 'pay' });
      assert.deepEqual([(await settle()).text, (await settle()).text, (await settle()).text], ['running', 'running', 'done']);
      assert.equal((await call('pay', { cents: 500 }, KEY)).text, 'Charged 500');
      assert.equal(sends(), 4);
      assert.deepEqual([...charges], [[KEY, 500]]);
    });

    it('leaves an attempt its time before another starts', async () => {
      const { call, sends } = provider(0);
      const both = await Promise.all([call('pay', { cents: 500 }, KEY), call('pay', { cents: 500 }, KEY)]);
      assert.equal(sends(), 1);
      assert.equal(both.filter(({ text }) => text === 'Charged 500').length, 1);
    });

    it('keeps a refusal of the provider', async () => {
      const { call, sends } = provider(0);
      assert.deepEqual(await call('pay', { cents: 10_000 }, KEY), { text: 'Card declined', isError: true });
      assert.equal((await call(SETTLE_TOOL, { key: KEY, tool: 'pay' })).text, 'refused');
      assert.deepEqual(await call('pay', { cents: 10_000 }, KEY), { text: 'Card declined', isError: true });
      assert.equal(sends(), 1);
    });

    it('never pays for a key that was closed', async () => {
      const { call, charges } = provider(0);
      assert.equal((await call(SETTLE_TOOL, { key: KEY, tool: 'pay' })).text, 'closed');
      assert.match((await call('pay', { cents: 500 }, KEY)).text, /did not run/);
      assert.equal(charges.size, 0);
    });
  });
}

it('sqliteStore refuses an action that waits, which would let others write in its transaction', async () => {
  const db = new DatabaseSync(':memory:');
  const call = caller(serve(SDKS[1], (server) => {
    bindOnce(server, sqliteStore(db)).registerTool('wait', { inputSchema: z.object({}) }, async () => said('done'));
  }));
  const result = await call('wait', {}, KEY);
  assert.ok(result.isError);
  assert.match(result.text, /must be synchronous/);
});
