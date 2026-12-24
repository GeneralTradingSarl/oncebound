// The page's memory of the calls it sent: written before a call leaves the page, so whatever stops the page after that,
// the next one knows which key to ask about.

import type { Outcome } from './wire.ts';

export interface Call {
  key: string;
  tool: string;
  args: Record<string, unknown>;
  // The call of the conversation it was sent for, and then the one whose result said what became of it.
  callId?: string;
  conversationId?: string;
  at: number;
  // What became of it, once the site has said so.
  outcome?: Exclude<Outcome, 'running'>;
  // Whether the conversation was given that outcome. A call it was not given is still in doubt for the model, and so is one
  // the model asks about again, until it hears the answer.
  told?: boolean;
}

// The calls kept once they are settled and told, for the visitor who asks what became of them.
const KEPT = 20;

export class CallBook {
  private readonly name: string;
  private readonly storage: Storage | null;
  private fallback: Call[] = [];

  constructor(name: string, storage: Storage | null) {
    this.name = name;
    this.storage = storage;
  }

  // Read from the storage each time: two chats of one page share it.
  all(): Call[] {
    try {
      const kept = this.storage?.getItem(this.name);
      return kept ? JSON.parse(kept) as Call[] : this.fallback;
    } catch {
      return this.fallback;
    }
  }

  inDoubt(tool: string): Call[] {
    return this.all().filter((call) => call.tool === tool && !call.told);
  }

  open(tool: string, args: Call['args'], callId?: string, conversationId?: string): Call {
    // 128 random bits. `crypto.randomUUID` would do, on secure pages alone.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    const call: Call = { key, tool, args, at: Date.now(), ...(callId !== undefined && { callId }),
      ...(conversationId !== undefined && { conversationId }) };
    this.write([...this.all(), call]);
    return call;
  }

  change(key: string, changes: Partial<Call>): void {
    this.write(this.all().map((call) => (call.key === key ? { ...call, ...changes } : call)));
  }

  // Drops a call that never happened: nobody needs to hear of it.
  forget(key: string): void {
    this.write(this.all().filter((call) => call.key !== key));
  }

  private write(calls: Call[]): void {
    const settled = calls.filter((call) => call.told);
    const dropped = new Set(settled.slice(0, Math.max(0, settled.length - KEPT)));
    const kept = calls.filter((call) => !dropped.has(call));
    this.fallback = kept;
    try {
      // Removed first, so a storage too full for the new list doesn't answer with the old one. The calls then stay in
      // this page's memory, and a reload forgets them.
      this.storage?.removeItem(this.name);
      this.storage?.setItem(this.name, JSON.stringify(kept));
    } catch {}
  }
}
