// The server's half: a tool registered here runs once per key, however many times its call is delivered, and says what
// became of a key when asked.
//
// Asking is what makes the answer true. A server that only looked would have to say "nothing yet", since the call may
// still be on its way: a proxy holds it, a phone changes network, a browser sends it again. So a key that was never
// used is closed by the question itself, in one transaction, and a call that arrives later finds it closed and does not
// run. "It did not happen" is then a fact and not a guess.

import { z } from 'zod';
import type { Entry, Store, ToolResult } from './store.ts';
import { CALL_KEY_META, KEY_META, SETTLE_TOOL } from './wire.ts';
import type { Outcome } from './wire.ts';

export { memoryStore } from './store.ts';
export type { Entry, Store, ToolResult } from './store.ts';

// The server of either generation of the MCP SDK: `@modelcontextprotocol/server` 2, or `@modelcontextprotocol/sdk` 1.
export interface ToolServer {
  registerTool(name: string, config: any, handler: any): any;
}

export interface ToolConfig<Schema extends z.ZodType> {
  title?: string;
  description?: string;
  inputSchema?: Schema;
  annotations?: Record<string, unknown>;
  [field: string]: unknown;
}

export interface OnceContext<Tx> {
  // The transaction the action's writes go through, so they are kept with its entry or not at all.
  tx: Tx;
  // The key of the call: the page's, or AI Connect's, or one of its own for a client that sends none.
  key: string;
  // What the MCP SDK gives a handler with each call.
  request: any;
}

// An action in your database: what it writes through `tx` and its entry are kept together. One that throws, or returns
// a result with `isError`, leaves nothing behind.
export type Action<Args, Tx> = (args: Args, context: OnceContext<Tx>) => ToolResult | Promise<ToolResult>;

// An action at another service, which no transaction of yours reaches: see `outside`.
export interface OutsideAction<Args> {
  send: (args: Args, context: { key: string; request: any }) => Promise<ToolResult>;
  leaseMs: number;
}

export interface OnceOptions {
  // Who a call belongs to, such as the id of the signed in visitor: a key then answers its owner alone.
  owner?: (request: any) => string | undefined;
}

export interface OnceServer<Tx> {
  // `registerTool` of your server, for a tool that must run once.
  registerTool<Schema extends z.ZodType>(name: string, config: ToolConfig<Schema>,
    action: Action<z.output<Schema>, Tx> | OutsideAction<z.output<Schema>>): void;
}

// An action at another service that refuses to repeat a key, such as a payment provider that takes an idempotency key.
// `send` passes it `context.key`. Your server can't undo what the provider did, so this action goes forward: when an
// answer is lost, it is sent again with the same key until the provider says how it ended. `leaseMs` is how long one
// attempt has before another may start.
export function outside<Args>(send: OutsideAction<Args>['send'], leaseMs = 30_000): OutsideAction<Args> {
  return { send, leaseMs };
}

// A key shorter than this can be guessed, and nobody needs a longer one.
const KEY_LENGTH = { min: 16, max: 200 };
const isKey = (value: unknown): value is string => (
  typeof value === 'string' && value.length >= KEY_LENGTH.min && value.length <= KEY_LENGTH.max);

const text = (words: string): ToolResult['content'] => [{ type: 'text', text: words }];
const refusal = (words: string): ToolResult => ({ isError: true, content: text(words) });

// Thrown inside the transaction, so a result that says the action failed undoes what the action wrote.
class Refused extends Error {
  readonly result: ToolResult;
  constructor(result: ToolResult) {
    super('The action returned an error');
    this.result = result;
  }
}

function answerOf(entry: Entry, call: string): ToolResult {
  if (entry.state === 'closed') {
    return refusal('This call arrived after its key was closed, so it did not run.');
  }
  if (entry.call !== call) {
    return refusal('This key belongs to another call, so this one did not run.');
  }
  return entry.state === 'running' ? refusal('This action started, and its end is not known yet.') : entry.result;
}

// Runs `work` for a key no call has used, and gives every other call of the key the entry of the first.
async function runOnce<Tx>(store: Store<Tx>, key: string, call: string,
  work: (tx: Tx) => ToolResult | Promise<ToolResult>): Promise<Entry> {
  const finished = (result: ToolResult): Entry => {
    if (result.isError) {
      throw new Refused(result);
    }
    return { state: 'done', call, result };
  };
  try {
    return await store.atomically(key, (tx, known) => {
      if (known) {
        return known;
      }
      const result = work(tx);
      return result instanceof Promise ? result.then(finished) : finished(result);
    });
  } catch (error) {
    // Rolled back, so nothing happened. The key may have been closed since, or the commit may have gone through with
    // its answer lost, and the entry the key has now says which.
    const result = error instanceof Refused ? error.result
      : refusal(error instanceof Error ? error.message : String(error));
    return store.atomically(key, (_tx, known) => known ?? { state: 'refused', call, result });
  }
}

// Sends an action to another service, unless an attempt under way still has time. Every attempt reads the arguments from
// the entry, so the first one gets what a later one would.
async function runOutside<Tx>(store: Store<Tx>, key: string, call: string, action: OutsideAction<any>,
  request: any): Promise<Entry> {
  let mine = false;
  const claimed = await store.atomically(key, (_tx, known) => {
    mine = !known || (known.state === 'running' && known.call === call && known.until <= Date.now());
    return mine ? { state: 'running', call, until: Date.now() + action.leaseMs } : known!;
  });
  if (!mine) {
    return claimed;
  }
  const settled = (next: Entry) => store.atomically(key, (_tx, known) => (known?.state === 'running' ? next : known!));
  try {
    const [, , args] = JSON.parse(call) as [string, string, unknown];
    const result = await action.send(args, { key, request });
    return await settled({ state: result.isError ? 'refused' : 'done', call, result });
  } catch {
    // The service may have acted before its answer was lost. The next question about the key sends it again.
    return settled({ state: 'running', call, until: 0 });
  }
}

const SETTLE_DESCRIPTION = 'Used by the site\'s own page, not by a model. Says what became of the call that carried a '
  + 'key, and closes a key no call has used, so a call that arrives late does not run.';

// Gives `server` tools that run once, kept in `store`. Make one store for your process, and call this on each server
// your MCP handler makes.
export function bindOnce<Tx>(server: ToolServer, store: Store<Tx>, { owner }: OnceOptions = {}): OnceServer<Tx> {
  const outsideActions = new Map<string, OutsideAction<any>>();
  const guarded: string[] = [];
  let settleTool: { remove(): void } | undefined;

  async function settle({ key }: { key: string }, request: any): Promise<{ content: ToolResult['content'] }> {
    let entry = await store.atomically(key, (_tx, known) => known ?? { state: 'closed' });
    if (entry.state === 'running') {
      const [, tool] = JSON.parse(entry.call) as [string, string, unknown];
      const action = outsideActions.get(tool);
      entry = action ? await runOutside(store, key, entry.call, action, request) : entry;
    }
    return { content: text(entry.state satisfies Outcome) };
  }

  // Lists one more tool in the schema of the settle tool. The two generations of the SDK take a changed schema in
  // different forms and a new tool in the same one, so the settle tool is made again.
  function guard(name: string): void {
    guarded.push(name);
    settleTool?.remove();
    settleTool = server.registerTool(SETTLE_TOOL, {
      title: 'Settle a call',
      description: SETTLE_DESCRIPTION,
      inputSchema: z.object({ key: z.string().min(KEY_LENGTH.min).max(KEY_LENGTH.max), tool: z.enum(guarded) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, settle);
  }

  return {
    registerTool(name, config, action) {
      const elsewhere = typeof action === 'function' ? undefined : action;
      if (elsewhere) {
        outsideActions.set(name, elsewhere);
      }
      async function handle(args: any, request: any): Promise<ToolResult> {
        const meta = request?._meta ?? request?.mcpReq?._meta;
        // Another MCP client of the same server sends no key. Its call runs under one nobody else knows.
        const key = [meta?.[KEY_META], meta?.[CALL_KEY_META]].find(isKey) ?? crypto.randomUUID();
        const call = JSON.stringify([owner?.(request) ?? '', name, args]);
        const entry = elsewhere
          ? await runOutside(store, key, call, elsewhere, request)
          : await runOnce(store, key, call, (tx) => (action as Action<any, Tx>)(args, { tx, key, request }));
        return answerOf(entry, call);
      }
      // The SDK gives a tool with no input schema its context as the only argument.
      server.registerTool(name, config, config.inputSchema ? handle : (request: any) => handle({}, request));
      guard(name);
    },
  };
}
