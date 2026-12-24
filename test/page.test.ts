import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { APPROVAL_TOKEN_META, McpToolSource, runConversation } from '@tensorpass/aiconnect';
import type { ChatMessage, ProviderSession, ToolSource } from '@tensorpass/aiconnect';
import { z } from 'zod';
import { CHECK_TOOL, KEY_META, OnceToolSource, SETTLE_TOOL } from '../src/index.ts';
import type { OnceToolSourceOptions } from '../src/index.ts';
import { bindOnce, memoryStore } from '../src/server.ts';
import type { ToolServer } from '../src/server.ts';
import { CALL_KEY_META } from '../src/wire.ts';
import { said, SDKS, serve, tab, way } from './shop.ts';
import type { Fate } from './shop.ts';

const URL = 'https://shop.example/mcp';
const socks = { sku: 'socks', qty: 1 };
const RECEIPT = 'Order #1 placed: 1 x socks.';

for (const sdk of SDKS) {
  describe(`OnceToolSource in front of ${sdk}`, () => {
    let store = memoryStore<{ orders: string[] }>({ orders: [] });
    let storage = tab();
    beforeEach(() => {
      store = memoryStore({ orders: [] });
      storage = tab();
    });

    const register = (server: ToolServer) => {
      bindOnce(server, store).registerTool('place_order', { inputSchema: z.object({ sku: z.string(), qty: z.number() }) },
        ({ sku, qty }, { tx }) => {
          tx.orders.push(sku);
          return qty > 9 ? said('Out of stock', true) : said(`Order #${tx.orders.length} placed: ${qty} x ${sku}.`);
        });
      server.registerTool('search', { inputSchema: z.object({ query: z.string() }) },
        ({ query }: { query: string }) => said(`Nothing for ${query}`));
    };
    const pageOn = (fates: Fate[], options: OnceToolSourceOptions = {}, handler = serve(sdk, register)) => {
      const to = way(handler, fates);
      const tools = new OnceToolSource(URL, 'shop', { fetch: to.fetch, announce: false, storage, patienceMs: 5_000, ...options });
      return { ...to, tools };
    };
    // Its first order gets there, and then nothing does. It soon gives up.
    const cutOff = () => pageOn(['reply lost', ...Array<Fate>(20).fill('lost')], { patienceMs: 40 });

    it('shows the model the site\'s tools, and one to check with in place of the one the page settles with', async () => {
      const names = (await pageOn([]).tools.listTools()).map(({ name }) => name);
      assert.deepEqual(names.sort(), [CHECK_TOOL.name, 'place_order', 'search'].sort());
    });

    it('is McpToolSource, and nothing more, for a site that guards no tool', async () => {
      const handler = serve(sdk, (server) => {
        server.registerTool('search', { inputSchema: z.object({}) }, () => said('Nothing'));
      });
      const { tools } = pageOn([], {}, handler);
      const bare = new McpToolSource(URL, 'shop', { fetch: way(handler).fetch, announce: false });
      assert.deepEqual(await tools.listTools(), await bare.listTools());
      assert.equal(await tools.callTool('search', {}), 'Nothing');
    });

    const roads: Fate[][] = [
      [], ['reply lost'], ['lost'], ['twice'], ['late'], ['502'], ['reply lost', 'reply lost', 'reply lost'],
      ['lost', 'lost', 'fine', 'reply lost'], ['reply lost', 'fine', 'lost'], ['late', 'fine', 'late', 'fine'],
    ];
    for (const fates of roads) {
      it(`places one order and gives its receipt when the way is: ${fates.join(', ') || 'fine'}`, async () => {
        const page = pageOn([...fates]);
        assert.equal(await page.tools.callTool('place_order', socks), RECEIPT);
        for (const late of await page.arrive()) {
          assert.match(await late.text(), /did not run/);
        }
        assert.deepEqual(store.state.orders, ['socks']);
      });
    }

    it('gives the site\'s refusal as it is, and never sends it twice', async () => {
      const page = pageOn([]);
      assert.equal(await page.tools.callTool('place_order', { sku: 'socks', qty: 10 }), 'Tool error: Out of stock');
      assert.equal(page.called.filter((name) => name === 'place_order').length, 1);
      const lost = pageOn(['reply lost']);
      assert.equal(await lost.tools.callTool('place_order', { sku: 'socks', qty: 10 }), 'Tool error: Out of stock');
      assert.deepEqual(store.state.orders, []);
    });

    it('sends the key and the approval token, each in its place', async () => {
      const metas: any[] = [];
      const handler = serve(sdk, register);
      const page = pageOn([], {}, async (request) => {
        metas.push((JSON.parse(await request.clone().text())).params?._meta);
        return handler(request);
      });
      await page.tools.callTool('place_order', socks, { approvalToken: 'signed by the shop' });
      await page.tools.callTool('place_order', socks);
      const [first, second] = metas.filter((meta) => meta?.[KEY_META]);
      assert.match(first[KEY_META], /^[0-9a-f]{32}$/);
      assert.equal(first[APPROVAL_TOKEN_META], 'signed by the shop');
      assert.notEqual(second[KEY_META], first[KEY_META]);
      assert.ok(!(APPROVAL_TOKEN_META in second));
      assert.ok(!JSON.stringify(metas).includes('oncebound:'));
    });

    it('leaves AI Connect\'s own page with one order for the copies of a call, once it gives its calls a key', async () => {
      const metas: any[] = [];
      const handler = serve(sdk, register);
      const { fetch } = way(async (request) => {
        const { method, params } = JSON.parse(await request.clone().text());
        if (method === 'tools/call') {
          metas.push(params._meta);
        }
        return handler(request);
      }, ['twice']);
      const answer = await new McpToolSource(URL, 'shop', { fetch, announce: false }).callTool('place_order', socks);
      assert.equal(metas.length, 2);
      // It does since #1361. The release before that, 0.1.27, sends none, and each copy is an order.
      const keyed = metas.every((meta) => meta?.[CALL_KEY_META]);
      assert.equal(answer, keyed ? RECEIPT : 'Order #2 placed: 1 x socks.');
      assert.equal(store.state.orders.length, keyed ? 1 : 2);
    });

    it('says the outcome is unknown while the site can\'t be reached, and finds out later', async () => {
      const page = cutOff();
      assert.match(String(await page.tools.callTool('place_order', socks)), /outcome is unknown.*can't be reached/s);
      assert.match(String(await page.tools.callTool('place_order', socks)), /^Tool error: This call was not sent/);
      const back = pageOn([]);
      assert.match(String(await back.tools.callTool(CHECK_TOOL.name, {})), /it went through, once.*Order #1 placed/s);
      assert.deepEqual(store.state.orders, ['socks']);
      assert.equal(await back.tools.callTool('place_order', socks), 'Order #2 placed: 1 x socks.');
    });

    it('tells the model of the earlier order before it places another, on the page that loads next', async () => {
      await cutOff().tools.callTool('place_order', socks);
      const next = pageOn([]);
      assert.match(String(await next.tools.callTool('place_order', { sku: 'socks', qty: 2 })),
        /^Tool error: This call was not sent\. An earlier place_order call.*Order #1 placed/s);
      assert.deepEqual(store.state.orders, ['socks']);
    });

    // The conversation holds no result for a call: the page went, or its visitor pressed Stop, before it got there.
    const conversationId = 'the visit';
    const placedWithoutAWord = () => cutOff().tools.callTool('place_order', socks, { callId: 'order', conversationId });

    for (const cut of ['a reload', 'Stop']) {
      it(`lets no order leave in silence after a check cut short by ${cut}`, async () => {
        await placedWithoutAWord();
        assert.match(String(await pageOn([]).tools.callTool(CHECK_TOOL.name, {}, { callId: 'check', conversationId })),
          /it went through, once/);
        const stop = new AbortController();
        const gone = pageOn([], { fetch: () => new Promise(() => {}), patienceMs: 40 });
        const check = gone.tools.callTool(CHECK_TOOL.name, {}, { callId: 'again', conversationId, signal: stop.signal });
        if (cut === 'Stop') {
          stop.abort();
          await assert.rejects(check, /abort/i);
        }
        const next = pageOn([]);
        assert.equal(next.tools.resume(CHECK_TOOL.name, 'again', { conversationId }), null);
        assert.match(String(await next.tools.callTool('place_order', socks, { callId: 'more', conversationId })),
          /^Tool error: This call was not sent\. An earlier place_order call.*Order #1 placed/s);
        assert.deepEqual(store.state.orders, ['socks']);
      });
    }

    for (const name of ['place_order', CHECK_TOOL.name]) {
      it(`tells of an earlier order again when the result of ${name} that told of it never got there`, async () => {
        await placedWithoutAWord();
        assert.match(String(await pageOn([]).tools.callTool(name, socks, { callId: 'second', conversationId })),
          /Order #1 placed/);
        const { tools } = pageOn([]);
        assert.equal(tools.resume(name, 'second', { conversationId }), null);
        assert.match(String(await tools.callTool('place_order', socks, { callId: 'third', conversationId })),
          /An earlier place_order call/);
        assert.deepEqual(store.state.orders, ['socks']);
        assert.equal(await tools.callTool('place_order', socks, { callId: 'fourth', conversationId }),
          'Order #2 placed: 1 x socks.');
      });
    }

    it('closes the call a visitor stops, so it can\'t arrive after that', async () => {
      const handler = serve(sdk, register);
      let release = () => {};
      const held = new Promise<void>((resolve) => { release = resolve; });
      const arrivals: Promise<Response>[] = [];
      const page = pageOn([], { fetch: async (url, init) => {
        const request = new Request(url as string, { method: init!.method, headers: init!.headers, body: init!.body });
        if (!String(init?.body).includes('"place_order","arguments"')) {
          return handler(request);
        }
        arrivals.push(held.then(() => handler(request)));
        return new Promise((_, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        });
      } });
      await page.tools.listTools();
      const stop = new AbortController();
      const call = page.tools.callTool('place_order', socks, { signal: stop.signal });
      await new Promise((resolve) => setTimeout(resolve, 20));
      stop.abort();
      await assert.rejects(call, /abort/i);
      await new Promise((resolve) => setTimeout(resolve, 20));
      release();
      assert.equal(arrivals.length, 1);
      assert.match(await (await arrivals[0]!).text(), /did not run/);
      assert.deepEqual(store.state.orders, []);
      assert.match(String(await page.tools.callTool(CHECK_TOOL.name, {})), /did not happen, and can't happen later/);
    });

    it('lets one chat of a page check while another one orders', async () => {
      const handler = serve(sdk, register);
      const slow = async (request: Request) => {
        const ordering = (await request.clone().text()).includes('"place_order","arguments"');
        await new Promise((resolve) => setTimeout(resolve, ordering ? 60 : 0));
        return handler(request);
      };
      const [one, other] = [pageOn([], {}, slow), pageOn([], {}, slow)];
      await Promise.all([one.tools.listTools(), other.tools.listTools()]);
      const order = one.tools.callTool('place_order', socks);
      const check = await other.tools.callTool(CHECK_TOOL.name, {});
      assert.match(String(check), /it went through, once/);
      assert.equal(await order, RECEIPT);
    });

    it('works without a storage, and with one that is full', async () => {
      const full = { ...tab(), setItem: () => { throw new DOMException('Full', 'QuotaExceededError'); } } as Storage;
      for (const each of [null, full]) {
        const page = pageOn(['reply lost'], { storage: each });
        assert.match(String(await page.tools.callTool('place_order', socks)), /^Order #\d placed/);
        assert.match(String(await page.tools.callTool(CHECK_TOOL.name, {})), /it went through, once/);
      }
      assert.equal(store.state.orders.length, 2);
    });

    it('waits once for a site that can\'t be reached, however many calls it checks', async () => {
      const page = pageOn([]);
      for (let order = 1; order <= 5; order += 1) {
        await page.tools.callTool('place_order', socks);
      }
      const away = pageOn(Array<Fate>(50).fill('lost'), { patienceMs: 40 });
      const check = String(await away.tools.callTool(CHECK_TOOL.name, {}));
      assert.equal(check.match(/it went through, once/g)?.length, 5);
      assert.ok(away.called.length <= 1, 'its patience ends with the first call, and the four others ask nothing');
    });

    it('settles no call by itself: the model can\'t reach the tool the page settles with', async () => {
      const { tools } = pageOn([]);
      const offered = await tools.listTools();
      assert.ok(!offered.some(({ name }) => name === SETTLE_TOOL));
    });

    // The whole path: AI Connect's own loop, its approval gate, and a model that tries again after a failure.
    async function converse(tools: ToolSource) {
      const heard: string[] = [];
      let approvals = 0;
      const session: ProviderSession = {
        providerId: 'script', model: 'script',
        async chat({ messages }) {
          const last = messages.at(-1)!;
          const tries = messages.filter((message) => message.role === 'tool').length;
          const again = last.role !== 'tool' || (String(last.content).startsWith('Tool error') && tries < 3);
          return { model: 'script', finishReason: again ? 'toolCalls' : 'stop',
            message: { role: 'assistant', content: again ? '' : `The shop says: ${String(last.content)}`,
              ...(again && { toolCalls: [{ id: `call_${tries}`, name: 'place_order', arguments: socks }] }) } };
        },
      };
      const messages: ChatMessage[] = [{ role: 'user', content: 'Order one pair of socks.' }];
      const added = await runConversation({ session, tools, messages, conversationId: 'one',
        approval: { policy: { mode: 'ask', rules: [{ tool: 'place_order', effect: 'ask' }] },
          ask: async () => { approvals += 1; return 'approve'; } },
        onToolResult: (_call, content) => { heard.push(String(content)); } });
      return { heard, approvals, last: String(added.at(-1)!.content) };
    }

    it('turns one approval into one order, where AI Connect alone makes two of a lost answer', async () => {
      const page = pageOn(['reply lost']);
      assert.deepEqual(await converse(page.tools), { heard: [RECEIPT], approvals: 1, last: `The shop says: ${RECEIPT}` });
      assert.deepEqual(store.state.orders, ['socks']);

      const bare = new McpToolSource(URL, 'shop', { fetch: way(serve(sdk, register), ['reply lost']).fetch, announce: false });
      const { heard, approvals } = await converse(bare);
      assert.deepEqual([heard.length, heard.at(-1)], [2, 'Order #3 placed: 1 x socks.']);
      assert.equal(approvals, 2);
      assert.deepEqual(store.state.orders, ['socks', 'socks', 'socks']);
    });
  });
}
