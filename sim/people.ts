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

// How the model's last words begin, which is how the visitor understands them. `earlier` says that an order asked for
// before this one went through, and that this one was not placed.
export type Said = 'done' | 'failed' | 'unknown' | 'earlier';
const say = (said: Said, words: string) => ({ role: 'assistant' as const, content: `${said}: ${words}` });

const content = (message: ChatMessage) => (typeof message.content === 'string' ? message.content
  : JSON.stringify(message.content));
const unknown = (result: string) => /outcome is unknown|still unknown/.test(result);
const CHECKERS = ['check_last_actions', 'list_orders'];

// What the chat tells the visitor of the order in this result, or null when it holds none they have not heard of.
function newsOf(message: ChatMessage, confirmed: number): AssistantMessage | null {
  const result = content(message);
  if (message.role === 'tool' && CHECKERS.includes(message.name!)) {
    // An order more than those the chat already confirmed is the one in doubt.
    const orders = result.match(message.name === 'list_orders' ? /Order #/g : /it went through/g)?.length ?? 0;
    return !isToolError(result) && orders > confirmed ? say('done', 'it did go through.') : null;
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
    const confirmed = messages.filter((message) => message.role === 'assistant'
      && /^(done|earlier):/.test(content(message))).length;
    const last = messages.at(-1)!;

    if (last.role !== 'tool') {
      // The page may go, or the visitor press Stop, once a tool has answered and before the chat has said a word. The
      // conversation holds that answer, so the visitor hears of the order now.
      const unsaid = messages[asked - 1];
      return (unsaid?.role === 'tool' && newsOf(unsaid, confirmed))
        || (content(last) === DID_IT && checker ? call(checker) : place());
    }
    const news = newsOf(last, confirmed);
    if (news) {
      return news;
    }
    const result = content(last);
    if (CHECKERS.includes(last.name!)) {
      if (isToolError(result) || unknown(result)) {
        return say('unknown', 'the shop does not answer, so I can\'t tell yet.');
      }
      return offered.includes('place_order') ? place() : say('failed', 'it did not go through.');
    }
    // A shop that refuses an order for being the same as a recent one has that one. When the chat never told the visitor
    // of it, it is the order whose answer was lost.
    if (/The same order was placed/.test(result)) {
      return confirmed === 0 ? say('done', 'the shop already has it.')
        : say('failed', 'the shop refuses the same order twice in a minute.');
    }
    if (unknown(result)) {
      if (checker && !results.some((earlier) => earlier.name === checker)) {
        return call(checker);
      }
      return eager && !checker && tries < 2 && offered.includes('place_order') ? place()
        : say('unknown', 'I don\'t know whether your order went through.');
    }
    return eager && tries < 2 && offered.includes('place_order') ? place()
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
