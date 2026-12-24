// A page's chat, around the real `runConversation` of AI Connect. It keeps its conversation the way the React package
// does (`runRecord.ts`): the answer that asks for tools before any of them runs, each result as it returns, and after a
// reload it takes up by itself a turn whose calls have no result.

import { runConversation } from '@tensorpass/aiconnect';
import type { ChatMessage, ConversationApproval, ProviderSession, ToolSource } from '@tensorpass/aiconnect';

const KEPT = 'chat';
const INTERRUPTED = 'Tool error: This action was interrupted. Its outcome is unknown; check before doing it again.';

export interface ChatParts {
  session: ProviderSession;
  tools: ToolSource;
  approval: ConversationApproval;
  storage: Storage;
}

export class Chat {
  private readonly parts: ChatParts;
  private running: AbortController | null = null;

  constructor(parts: ChatParts) {
    this.parts = parts;
  }

  private get kept(): ChatMessage[] {
    const kept = this.parts.storage.getItem(KEPT);
    return kept ? JSON.parse(kept) as ChatMessage[] : [{ role: 'system', content: 'You help the visitors of a shop.' }];
  }

  // Whether the page before this one left calls with no result.
  get interrupted(): boolean {
    const kept = this.kept;
    const last = kept.findLast((message) => message.role !== 'tool');
    const results = kept.length - 1 - kept.lastIndexOf(last!);
    return last?.role === 'assistant' && (last.toolCalls?.length ?? 0) > results;
  }

  stop(): void {
    this.running?.abort();
  }

  // Asks a question, or takes up the last turn with null. Resolves with the chat's last words, or null when it failed.
  async ask(question: string | null): Promise<string | null> {
    const { session, tools, approval, storage } = this.parts;
    const before = this.kept;
    const asked: ChatMessage[] = question === null ? [] : [{ role: 'user', content: question }];
    const messages = [...before, ...asked];
    const started = new Set<string>();
    let entries: ChatMessage[] = [];
    const keep = (next: ChatMessage[]) => {
      entries = next;
      storage.setItem(KEPT, JSON.stringify(entries.length > 0 ? [...messages, ...entries] : before));
    };
    const recorded: ProviderSession = {
      providerId: session.providerId,
      model: session.model,
      async chat(request) {
        keep(request.messages.slice(messages.length));
        const response = await session.chat(request);
        if (response.message.toolCalls?.length) {
          keep([...entries, response.message]);
        }
        return response;
      },
    };
    this.running = new AbortController();
    const { signal } = this.running;
    try {
      const added = await runConversation({
        session: recorded, tools, approval, signal, messages, conversationId: 'the-visit',
        onToolCall: (call) => { started.add(call.id); },
        onToolResult: (call, content) => keep([...entries, { role: 'tool', toolCallId: call.id, name: call.name, content }]),
      });
      keep(added);
      const last = added.at(-1);
      return last?.role === 'assistant' ? String(last.content) : null;
    } catch (error) {
      keep(leftBy(entries, started));
      if (signal.aborted) {
        throw error;
      }
      return null;
    }
  }
}

// What a run that ended early leaves: a call that started has an unknown outcome, and one that never did is dropped.
function leftBy(entries: ChatMessage[], started: Set<string>): ChatMessage[] {
  const answered = new Set(entries.flatMap((message) => (message.role === 'tool' ? [message.toolCallId] : [])));
  return entries.flatMap((message): ChatMessage[] => {
    if (message.role !== 'assistant' || !message.toolCalls?.length) {
      return [message];
    }
    const toolCalls = message.toolCalls.filter((call) => started.has(call.id) || answered.has(call.id));
    const lost = toolCalls.filter((call) => !answered.has(call.id));
    return toolCalls.length === 0 ? [] : [{ ...message, toolCalls },
      ...lost.map((call): ChatMessage => ({ role: 'tool', toolCallId: call.id, name: call.name, content: INTERRUPTED }))];
  });
}
