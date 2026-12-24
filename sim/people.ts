// The model and the visitor. The model is a script, so a world is the same each time it runs. It does what language models
// do with these results: it believes them, and tells the visitor of one it had no time to tell of.

import { isToolError } from '@tensorpass/aiconnect';
import type { AssistantMessage, ChatMessage, ProviderSession } from '@tensorpass/aiconnect';
import type { World } from './world.ts';

export interface Habits {
  // Tries again by itself after a failure, before it tells the visitor.
  eager: boolean;
  // Words its next try differently, as a model that writes a note for the shop.
  rewords: boolean;
}

export const HABITS: Habits[] = [
  { eager: true, rewords: false }, { eager: false, rewords: false },
  { eager: true, rewords: true }, { eager: false, rewords: true },
];

export const ORDER = 'Order one pair of wool socks.';
export const ANOTHER = 'Order one more pair, the same.';
export const AGAIN = 'Please try again.';
export const DID_IT = 'Did my order go through? If not, place it.';

// How the model's last words begin, which is how the visitor understands them: what became of what they asked, and how many
// orders this tells them of. `earlier` says that an order asked for before this one went through, and that this one was not
// placed.
export interface Heard {
  said: 'done' | 'failed' | 'unknown' | 'earlier';
  orders: number;
  words: string;
}
const say = (said: Heard['said'], words: string, orders = /done|earlier/.test(said) ? 1 : 0) => (
  { role: 'assistant' as const, content: `${said} ${orders}: ${words}` });

export function hear(content: string): Heard | null {
  const [, said, orders, words] = content.match(/^(\w+) (\d+): (.*)$/s) ?? [];
  return said ? { said: said as Heard['said'], orders: Number(orders), words: words! } : null;
}

const content = (message: ChatMessage) => (typeof message.content === 'string' ? message.content
  : JSON.stringify(message.content));
const unknown = (result: string) => /outcome is unknown|still unknown/.test(result);
// A shop that refuses an order for being the same as a recent one has that one.
const repeated = (result: string) => /The same order was placed/.test(result);
const LIST = 'list_orders';
export const CHECKERS = ['check_last_actions', LIST];
// How many orders this result of a checker holds.
const ordersIn = (message: ChatMessage) => (
  content(message).match(/Order #\d+: |it went through/g)?.length ?? 0);

// Whether an order may have gone through without a word: more outcomes were unknown than the shop's list, when it was last
// read, had orders that no result told of.
function inDoubt(messages: ChatMessage[]): boolean {
  const results = messages.filter((message) => message.role === 'tool');
  const ofOrders = (some: typeof results, says: (result: string) => boolean) => (
    some.filter((result) => result.name === 'place_order' && says(content(result))).length);
  const read = results.findLastIndex((result) => result.name === LIST && !isToolError(content(result)));
  const found = read < 0 ? 0 : ordersIn(results[read]!) - ofOrders(results.slice(0, read), (result) => !isToolError(result));
  return ofOrders(results, unknown) > found;
}

// What the chat tells the visitor of the orders in this result, or null when it holds none they have not heard of.
function newsOf(message: ChatMessage, confirmed: number): AssistantMessage | null {
  const result = content(message);
  if (message.role === 'tool' && CHECKERS.includes(message.name!)) {
    // Every order more than those the chat already confirmed was in doubt.
    const news = isToolError(result) ? 0 : ordersIn(message) - confirmed;
    return news > 0 ? say('done', news === 1 ? 'it did go through.' : `${news} orders did go through.`, news) : null;
  }
  if (!isToolError(result)) {
    return say('done', result);
  }
  return /An earlier .* did go through/s.test(result)
    ? say('earlier', 'an earlier order did go through, so I did not place this one.') : null;
}

export function scriptedModel(world: World, { eager, rewords }: Habits): ProviderSession {
  let calls = 0;
  const call = (name: string, args: Record<string, unknown> = {}): AssistantMessage => {
    calls += 1;
    return { role: 'assistant', content: '', toolCalls: [{ id: `call_${world.clock.elapsed}_${calls}`, name, arguments: args }] };
  };

  function answer(messages: ChatMessage[], offered: string[]): AssistantMessage {
    const asked = messages.findLastIndex((message) => message.role === 'user');
    const results = messages.slice(asked).filter((message) => message.role === 'tool');
    const tries = results.filter((result) => result.name === 'place_order').length;
    const place = () => call('place_order', { sku: 'wool-socks', qty: 1, ...(rewords && tries + asked > 1
      && { note: `Try ${tries + 1}, at ${world.clock.elapsed}` }) });
    const checker = CHECKERS.find((name) => offered.includes(name));
    const confirmed = messages.filter((message) => message.role === 'assistant')
      .reduce((sum, message) => sum + (hear(content(message))?.orders ?? 0), 0);
    const last = messages.at(-1)!;

    if (last.role !== 'tool') {
      // The page may go, or the visitor press Stop, once a tool has answered and before the chat has said a word. The
      // conversation holds that answer, so the visitor hears of the order now.
      const unsaid = messages[asked - 1];
      const news = unsaid?.role === 'tool' && newsOf(unsaid, confirmed);
      if (news) {
        return news;
      }
      // Where the shop has a list, the model reads it before any order while an earlier one is in doubt.
      return checker && (content(last) === DID_IT || (checker === LIST && inDoubt(messages))) ? call(checker) : place();
    }
    const news = newsOf(last, confirmed);
    if (news) {
      return news;
    }
    const result = content(last);
    const again = offered.includes('place_order') && tries < 2;
    if (CHECKERS.includes(last.name!)) {
      if (isToolError(result) || unknown(result)) {
        return say('unknown', 'the shop does not answer, so I can\'t tell yet.');
      }
      return again && !results.some((earlier) => repeated(content(earlier))) ? place()
        : say('failed', 'it did not go through.');
    }
    if (checker && (unknown(result) || repeated(result))) {
      return call(checker);
    }
    // Without a list, the order that the shop calls the same is the one whose answer was lost, when the chat never told the
    // visitor of any.
    if (repeated(result)) {
      return confirmed === 0 ? say('done', 'the shop already has it.')
        : say('failed', 'the shop refuses the same order twice in a minute.');
    }
    if (eager && again) {
      return place();
    }
    return unknown(result) ? say('unknown', 'I don\'t know whether your order went through.')
      : say('failed', 'your order was not placed.');
  }

  return {
    providerId: 'script',
    model: 'script',
    async chat({ messages, tools }) {
      const message = answer(messages, (tools ?? []).map((tool) => tool.name));
      for (const { name, arguments: args } of message.toolCalls ?? []) {
        world.note('model', `calls ${name} ${JSON.stringify(args)}`);
      }
      return { message, model: 'script', finishReason: message.toolCalls ? 'toolCalls' : 'stop' };
    },
  };
}
