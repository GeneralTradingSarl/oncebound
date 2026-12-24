// A stand-in for the visitor's AI: the wallet AI Connect looks for on the page, with a script for its model. It does
// what language models do with the results of tools: it believes them.

import type { AssistantMessage, ChatEvent, ChatMessage, ToolDefinition } from '@tensorpass/aiconnect';

const MODEL = { providerName: 'Scripted model', model: 'script' };

// The chat's guard wraps what a tool returned, so the model can tell it from the site's instructions.
const contentOf = (message: ChatMessage) => (typeof message.content === 'string' ? message.content : '')
  .replace(/^<tool-result-[^>]+>\n([^]*)\n<\/tool-result-[^>]+>$/, '$1');

export function scripted(messages: ChatMessage[], tools: ToolDefinition[]): AssistantMessage {
  const say = (content: string): AssistantMessage => ({ role: 'assistant', content });
  const call = (name: string, args = {}): AssistantMessage => (
    { role: 'assistant', content: '', toolCalls: [{ id: `call_${messages.length}`, name, arguments: args }] });
  const place = () => call('place_order', { item: 'wool socks', qty: 1 });

  const last = messages.at(-1)!;
  if (last.role === 'user') {
    return /did (it|my order)/i.test(contentOf(last)) && tools.some(({ name }) => name === 'check_last_actions')
      ? call('check_last_actions') : place();
  }
  const result = contentOf(last);
  if (last.role === 'tool' && last.name === 'check_last_actions') {
    return /it went through/.test(result) ? say('I checked: your order did go through, once.')
      : /still unknown/.test(result) ? say('The shop does not answer yet. Ask me again in a moment.') : place();
  }
  if (!result.startsWith('Tool error:')) {
    return say(`Done. ${result}`);
  }
  const question = messages.findLastIndex(({ role }) => role === 'user');
  const tries = messages.slice(question).filter(({ role }) => role === 'tool').length;
  if (/outcome is unknown/.test(result)) {
    return say('I don\'t know yet whether your order went through. Ask me again in a moment.');
  }
  return tries < 2 ? place() : say(`Your order was not placed. ${result.replace('Tool error: ', '')}`);
}

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

export interface WalletOptions {
  // How long the model takes to answer.
  thinkMs?: number;
  // Told of each answer of the model, with the messages it read.
  heard?: (messages: ChatMessage[], answer: string) => void;
}

// Puts the wallet on the page. It has to be there before the script of AI Connect runs.
export function playWallet({ thinkMs = 0, heard }: WalletOptions = {}): void {
  Object.assign(window, { aiwallet: {
    isAIWallet: true,
    host: 'extension',
    onLink: () => () => {},
    async request(method: string, params: any, onEvent?: (event: ChatEvent) => void, signal?: AbortSignal) {
      if (method !== 'chat') {
        return { connected: true, ...MODEL };
      }
      onEvent?.({ kind: 'start', ...MODEL });
      await pause(thinkMs);
      const message = scripted(params.messages, params.tools ?? []);
      heard?.(params.messages, message.content);
      for (const word of message.content.split(/(?<=\s)/)) {
        signal?.throwIfAborted();
        onEvent?.({ kind: 'text', delta: word });
        await pause(thinkMs / 20);
      }
      return { message, model: MODEL.model, finishReason: message.toolCalls ? 'toolCalls' : 'stop' };
    },
  } });
}
