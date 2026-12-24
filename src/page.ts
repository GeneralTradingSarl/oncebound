// The page's half: `McpToolSource` of AI Connect, whose guarded tools run once.
//
// Each guarded call leaves with a key drawn here, once per action the visitor approved. When its answer is lost, the
// site is asked what became of the key before anything else happens. The site either gives the answer that was lost, or
// closes the key, and only then is the action sent again, under a new key. A key is never drawn by the model: it would
// draw another one for its next try, which is a second order.

import { APPROVAL_TOKEN_META, isToolError, McpToolSource, toolError } from '@tensorpass/aiconnect';
import type {
  McpFetch, McpToolSourceOptions, ToolCallOptions, ToolDefinition, ToolListOptions, ToolResultPart, ToolResumeOptions,
  ToolSource,
} from '@tensorpass/aiconnect';
import { CallBook } from './book.ts';
import type { Call } from './book.ts';
import { KEY_META, OUTCOMES, SETTLE_TOOL } from './wire.ts';
import type { Outcome } from './wire.ts';
import {
  CHECK_TOOL, didNotRun, DONE_UNREAD, earlierDone, inDoubt, INTERRUPTED, stillUnknown,
} from './words.ts';

export interface OnceToolSourceOptions extends McpToolSourceOptions {
  // How long a call whose answer was lost waits for its outcome before the model reads that it is unknown.
  patienceMs?: number;
  // Where the calls in doubt are kept, for the page that loads next: `sessionStorage` when left out, and this page's
  // memory alone with null.
  storage?: Storage | null;
}

type Content = string | ToolResultPart[];

// How often an action whose key the site closed is sent again before the visitor is told it did not run.
const SENDS = 3;
// How long the site has to answer a question about a key, or to give an answer again, before it is asked once more.
const ANSWER_MS = 5_000;
const FIRST_WAIT_MS = 250;
const LONGEST_WAIT_MS = 4_000;

// One guarded call at a time for each tool of a site, across the chats of this page, which share its storage. A second
// one would find the first in doubt while it is only under way, and close it.
type Turns = Map<string, Promise<unknown>>;
const turnsOf = new WeakMap<Storage, Turns>();

const failureOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const textOf = (content: Content): string => (typeof content === 'string' ? content
  : content.map((part) => (part.type === 'text' ? part.text : `[${part.type}]`)).join('\n'));

// `McpToolSource` puts one value of the page's in the `_meta` of a call: the approval token. The key travels in it as far
// as the page's own `fetch`, which gives each of the two its place.
const CARRIED = 'oncebound:';
const carry = (key: string, approvalToken?: string): string => CARRIED + JSON.stringify([key, approvalToken]);

function withKey(fetch: McpFetch): McpFetch {
  return (url, init) => {
    if (typeof init?.body !== 'string' || !init.body.includes(CARRIED)) {
      return fetch(url, init);
    }
    const message = JSON.parse(init.body);
    const meta = message.params?._meta;
    const carried: unknown = meta?.[APPROVAL_TOKEN_META];
    if (typeof carried !== 'string' || !carried.startsWith(CARRIED)) {
      return fetch(url, init);
    }
    const [key, approvalToken] = JSON.parse(carried.slice(CARRIED.length));
    delete meta[APPROVAL_TOKEN_META];
    Object.assign(meta, { [KEY_META]: key }, approvalToken && { [APPROVAL_TOKEN_META]: approvalToken });
    return fetch(url, { ...init, body: JSON.stringify(message) });
  };
}

function tabStorage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

// Waits, unless `signal` aborts first, which rejects with its reason.
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

// What a sent call gave: an answer to give the model, or what went wrong. `heard` says the site itself answered with that
// failure, so sending the same call again would fail the same way.
type Sent = { answer: Content } | { failure: string; heard: boolean };

export class OnceToolSource implements ToolSource {
  private readonly source: McpToolSource;
  private readonly address: string;
  private readonly calls: CallBook;
  private readonly turns: Turns;
  private readonly patienceMs: number;
  // The tools the server guards, as its last catalog named them.
  private guarded: Set<string> | null = null;

  // The arguments of `McpToolSource`, with two more options.
  constructor(url: string | URL, clientName?: string, options: OnceToolSourceOptions = {}) {
    const { patienceMs = 30_000, storage = tabStorage(), fetch, ...rest } = options;
    this.source = new McpToolSource(url, clientName, {
      ...rest, fetch: withKey(fetch ?? ((address, init) => globalThis.fetch(address, init))),
    });
    this.address = String(url);
    this.calls = new CallBook(`oncebound:${this.address}`, storage);
    this.turns = (storage && turnsOf.get(storage)) ?? new Map();
    if (storage) {
      turnsOf.set(storage, this.turns);
    }
    this.patienceMs = patienceMs;
  }

  authorizationChanged(): void {
    this.source.authorizationChanged();
  }

  // The site's catalog, with the tool the page settles calls with taken out, and the one the model checks with put in.
  async listTools(options?: ToolListOptions): Promise<ToolDefinition[]> {
    const tools = await this.source.listTools(options);
    const settle = tools.find((tool) => tool.name === SETTLE_TOOL);
    const properties = settle?.inputSchema.properties as { tool?: { enum?: string[] } } | undefined;
    this.guarded = new Set(properties?.tool?.enum);
    return settle ? [...tools.filter((tool) => tool !== settle), CHECK_TOOL] : tools;
  }

  async callTool(name: string, args: Record<string, unknown>, options: ToolCallOptions = {}): Promise<Content> {
    if (name === CHECK_TOOL.name) {
      return this.check(options);
    }
    if (!this.guarded) {
      await this.listTools({ signal: options.signal });
    }
    if (!this.guarded!.has(name)) {
      return this.source.callTool(name, args, options);
    }
    const lane = `${this.address} ${name}`;
    const turn = (this.turns.get(lane) ?? Promise.resolve()).then(() => this.callOnce(name, args, options));
    this.turns.set(lane, turn.catch(() => {}));
    return turn;
  }

  // The conversation asks for the result of a call it holds none for. When that result was to say what became of an action,
  // it never got there, even if this source handed it over just before the page went. The model reads that the outcome is
  // unknown, and checks. Waiting for it here would show the visitor a card to approve an action that may already have
  // happened, and AI Connect tells the model that a declined one did not run.
  resume(name: string, callId: string, options?: ToolResumeOptions): Promise<Content> | null {
    const untold = this.calls.all().filter((call) => (
      call.callId === callId && call.conversationId === options?.conversationId));
    untold.forEach(({ key }) => this.calls.change(key, { told: false }));
    return untold.length > 0 ? null : this.source.resume(name, callId, options);
  }

  private async callOnce(name: string, args: Record<string, unknown>, options: ToolCallOptions): Promise<Content> {
    const { signal, callId, conversationId } = options;
    const earlier = await this.settleEarlier(name, options);
    if (earlier !== null) {
      return earlier;
    }
    let failure = '';
    for (let sends = 0; sends < SENDS; sends += 1) {
      const call = this.calls.open(name, args, callId, conversationId);
      const sent = await this.send(call, options);
      if ('answer' in sent) {
        this.told(call, 'done', options);
        return sent.answer;
      }
      const outcome = await this.outcomeOf(call, signal);
      if (outcome === null) {
        return stillUnknown(name);
      }
      if (outcome === 'done' || outcome === 'refused' || sent.heard) {
        const answer = sent.heard && outcome !== 'done' ? sent.failure : await this.answerOf(call, options);
        this.told(call, outcome, options);
        return answer;
      }
      // Closed: the call never arrived, and never will.
      this.calls.forget(call.key);
      failure = sent.failure;
    }
    return didNotRun(failure);
  }

  // Finds out what became of the earlier calls of this tool the model was told nothing certain about. Returns what the
  // model reads in place of the new call, or null when the new call may leave. One that went through stops the new call,
  // whatever the arguments of the two: a second try may be worded differently, and a second order may be worded the
  // same. Only the model and its visitor know which of the two this is, once they know that the first one is done.
  private async settleEarlier(name: string, options: ToolCallOptions): Promise<Content | null> {
    options.signal?.throwIfAborted();
    for (const call of this.calls.inDoubt(name)) {
      const outcome = await this.outcomeOf(call, options.signal);
      if (outcome === null) {
        return inDoubt(name);
      }
      if (outcome === 'done') {
        const answer = await this.answerOf(call, options);
        this.told(call, outcome, options);
        return earlierDone(name, textOf(answer));
      }
      this.calls.forget(call.key);
    }
    return null;
  }

  // The conversation is given what became of a call, as the result of its call `callId`. Nothing comes between this and that
  // result, so no page can go with one and not the other.
  private told(call: Call, outcome: Call['outcome'], { callId, conversationId }: ToolCallOptions): void {
    this.calls.change(call.key, { outcome, told: true, callId, conversationId });
  }

  private async send(call: Call, options: ToolCallOptions): Promise<Sent> {
    options.signal?.throwIfAborted();
    try {
      const content = await this.source.callTool(call.tool, call.args,
        { ...options, approvalToken: carry(call.key, options.approvalToken) });
      return typeof content === 'string' && isToolError(content)
        ? { failure: content, heard: content !== INTERRUPTED } : { answer: content };
    } catch (error) {
      if (options.signal?.aborted) {
        this.stopped(call, options.signal);
        throw error;
      }
      // An error of the protocol has a number for its code, and came from the site. Any other is the network's.
      return { failure: toolError(failureOf(error)), heard: typeof (error as { code?: unknown }).code === 'number' };
    }
  }

  // The visitor's Stop closes the key of a call still on its way, so Stop stops it. A chat that only leaves the page
  // lets the action run, and the next page finds out how it ended.
  private stopped(call: Call, signal: AbortSignal): void {
    if ((signal.reason as Error | undefined)?.name === 'AbortError') {
      this.outcomeOf(call).catch(() => {});
    }
  }

  // The answer the site gave a call that is done or refused, read again under the same key. It runs nothing.
  private async answerOf(call: Call, options: ToolCallOptions, deadline = Date.now() + this.patienceMs): Promise<Content> {
    for (let wait = FIRST_WAIT_MS; Date.now() < deadline; wait = Math.min(2 * wait, LONGEST_WAIT_MS)) {
      const sent = await this.inTime(options.signal, (signal) => this.send(call, { ...options, signal }));
      if (sent && 'answer' in sent) {
        return sent.answer;
      }
      if (sent?.heard) {
        return sent.failure;
      }
      await pause(wait, options.signal);
    }
    return DONE_UNREAD;
  }

  // Asks the site what became of a call until it says so, or null once patience runs out.
  private async outcomeOf(call: Call, signal?: AbortSignal, deadline = Date.now() + this.patienceMs):
    Promise<Call['outcome'] | null> {
    if (call.outcome) {
      return call.outcome;
    }
    for (let wait = FIRST_WAIT_MS; ; wait = Math.min(2 * wait, LONGEST_WAIT_MS)) {
      const outcome = await this.ask(call, signal);
      if (outcome && outcome !== 'running') {
        this.calls.change(call.key, { outcome });
        return outcome;
      }
      if (Date.now() + wait > deadline) {
        return null;
      }
      await pause(wait, signal);
    }
  }

  private async ask(call: Call, signal?: AbortSignal): Promise<Outcome | null> {
    const said = await this.inTime(signal, (asking) => (
      this.source.callTool(SETTLE_TOOL, { key: call.key, tool: call.tool }, { signal: asking })));
    return typeof said === 'string' && OUTCOMES.includes(said) ? said as Outcome : null;
  }

  // What the site answers, or null when it fails to or takes too long. Rejects only once `signal` aborts.
  private async inTime<Answer>(signal: AbortSignal | undefined, ask: (signal: AbortSignal) => Promise<Answer>):
    Promise<Answer | null> {
    signal?.throwIfAborted();
    const asking = new AbortController();
    const stop = () => asking.abort(signal!.reason);
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(() => asking.abort(new DOMException('No answer in time', 'TimeoutError')), ANSWER_MS);
    try {
      return await ask(asking.signal);
    } catch {
      signal?.throwIfAborted();
      return null;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  }

  // What the model's check reads: each of the latest calls, and what became of it. All of them share one patience.
  private async check(options: ToolCallOptions): Promise<Content> {
    // A model that asks was not told, or its visitor was not. So the last call of each tool is in doubt until this check
    // answers. One that is cut short, by a reload or by Stop, then lets no other call leave in silence.
    const last = new Map(this.calls.all().map(({ tool, key }) => [tool, key]));
    last.forEach((key) => this.calls.change(key, { told: false }));
    // Another chat of this page may have a call on its way, whose key the question would close.
    await Promise.all(this.turns.values());
    options.signal?.throwIfAborted();
    const calls = this.calls.all();
    if (calls.length === 0) {
      return 'No action was done on this site from this tab.';
    }
    const deadline = Date.now() + this.patienceMs;
    const lines: string[] = [];
    const settled: [Call, Call['outcome']][] = [];
    for (const call of calls) {
      const outcome = await this.outcomeOf(call, options.signal, deadline);
      if (outcome && !call.told) {
        settled.push([call, outcome]);
      }
      lines.push(`- ${call.tool} ${JSON.stringify(call.args)}, asked at ${new Date(call.at).toISOString()}: `
        + await this.report(call, outcome, options, deadline));
    }
    settled.forEach(([call, outcome]) => this.told(call, outcome, options));
    return `The latest actions of this tab, oldest first:\n${lines.join('\n')}`;
  }

  private async report(call: Call, outcome: Call['outcome'] | null, options: ToolCallOptions, deadline: number):
    Promise<string> {
    if (!outcome) {
      return 'still unknown, the site can\'t be reached right now.';
    }
    if (outcome === 'done') {
      return `it went through, once. The site answered: ${textOf(await this.answerOf(call, options, deadline))}`;
    }
    return `it did not happen, and can't happen later.${call.told ? '' : ' Do it again if the visitor still wants it.'}`;
  }
}
