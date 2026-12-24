// The ledger: one entry per key, written in the same transaction as the action it stands for. That transaction is the
// whole guarantee. An entry means the action ran, no entry means it did not, and nothing can stop between the two.

// The result of an MCP tool, as its handler returns it.
export interface ToolResult {
  content: { type: string; [field: string]: unknown }[];
  isError?: boolean;
  [field: string]: unknown;
}

export type Entry =
  // `call` is the call the key was first used for, as text: its owner, its tool and its arguments.
  | { state: 'done' | 'refused'; call: string; result: ToolResult }
  // An action outside the database, which may be sent again with the same key once `until` has passed.
  | { state: 'running'; call: string; until: number }
  | { state: 'closed' };

export interface Store<Tx> {
  // Runs `work` in one transaction that holds the key, so two of them on one key run one after the other. `work` reads
  // the entry the key has and returns the one it keeps. What it writes through `tx` is kept with that entry, and when it
  // throws, neither is.
  atomically(key: string, work: (tx: Tx, known: Entry | undefined) => Entry | Promise<Entry>): Promise<Entry>;
}

// A store in memory, for tests and demos: it forgets everything when the process ends. `state` is your data, and an
// action changes it through `tx`, a copy that takes its place when the action ends well.
export function memoryStore<State extends object>(state: State): Store<State> & { readonly state: State } {
  const entries = new Map<string, Entry>();
  let last: Promise<unknown> = Promise.resolve();
  return {
    get state() {
      return state;
    },
    atomically(key, work) {
      const turn = last.then(async () => {
        const draft = structuredClone(state);
        const entry = await work(draft, entries.get(key));
        state = draft;
        entries.set(key, entry);
        return entry;
      });
      last = turn.catch(() => {});
      return turn;
    },
  };
}
