// What the page and the server agree on. Nothing else about a key crosses between them.

// Where the key of a call travels: in the `_meta` of its `tools/call` request, beside the model's arguments.
export const KEY_META = 'io.github.generaltradingsarl/onceKey';

// The key AI Connect itself gives each call since its pull request #1361, which no release has yet. The server takes it for a
// call that has no key of ours: every copy the browser sends then gets the first one's answer, though a page without our half
// can't ask what became of a call.
export const CALL_KEY_META = 'app.tensorpass/idempotencyKey';

// The tool that says what became of a key. The server registers it beside the guarded tools, and lists their names in
// its input schema, which is how the page learns them. The page keeps it from the model.
export const SETTLE_TOOL = 'once_settle';

// What became of a key:
//   done      the action ran, once, and every later call with the key gets the same result
//   refused   the action failed and left nothing behind, and every later call with the key gets the same refusal
//   closed    no call with the key ever ran, and none can run from now on
//   running   the action started, and its end is not known yet
export type Outcome = 'done' | 'refused' | 'closed' | 'running';

export const OUTCOMES: readonly string[] = ['done', 'refused', 'closed', 'running'] satisfies Outcome[];
