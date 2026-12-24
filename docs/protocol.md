# The protocol

An approved action has to survive four parties that each try to help by doing it again: the browser, which sends a
request again when its connection dies; the model, which calls the tool again when it reads an error; the visitor, who
asks again when the chat seems stuck; and the page that loads next, which finds a call with no result. Oncebound gives
all four the same thing to hold on to, a key, and one question to ask about it before anything else happens.

## The five rules

**1. The page draws the key, once per call the visitor approved.** The model can't draw it: its next try is a new call
with a new id, which would be a second key and a second order. The browser can't lose it: the key is in the body of the
request, so a request it sends again carries the same one.

**2. The key is written in the tab before the call leaves.** Whatever stops the page after that, the next page of the tab
knows which key to ask about.

**3. The server writes the key in the transaction of the action.** An entry means the action ran. No entry means it did
not. No crash can fall between the two, because there is nothing between them.

**4. Asking about a key closes it.** `once_settle` answers `done`, `refused`, `closed` or `running`. When no call has used
the key, it writes `closed` in the same transaction as the question, and a call that arrives later finds it closed and does
not run. A server that only looked would have to say "nothing yet", which nobody can act on.

**5. Nothing is sent while an outcome is unknown.** The page asks until the site answers, for 30 seconds by default. An
action that went through gives its result again, read under the same key. An action that was closed is sent again under a
new key, up to three sends in all. And when the site can't be reached at all, the model reads that the outcome is unknown,
with a tool to find out later, `check_last_actions`. An outcome is known once the conversation holds it. A check that a
reload or Stop cuts short leaves the action in doubt, and if it went through, the next call of that tool is not sent: the
model reads the result of the earlier one in its place.

```mermaid
sequenceDiagram
    participant Model
    participant Page
    participant Shop
    Model->>Page: place_order(socks)
    Note over Page: draws key 7f3a, writes it in the tab
    Page--xShop: place_order(socks), key 7f3a
    Note over Page,Shop: held somewhere on the way, and the page hears an error
    Page->>Shop: what became of 7f3a?
    Note over Shop: no entry: writes "closed"
    Shop->>Page: closed
    Page->>Shop: place_order(socks), key b21c
    Note over Shop: writes the order and b21c together
    Shop->>Page: Order #1
    Page->>Model: Order #1
    Page--)Shop: 7f3a arrives now, and is turned away
```

## The life of a key

```mermaid
stateDiagram-v2
    [*] --> done: a call, and the action succeeds
    [*] --> refused: a call, and the action fails
    [*] --> closed: a question
    [*] --> running: a call, for an action at a provider
    running --> running: no answer yet, sent again with the same key
    running --> done
    running --> refused
```

`done`, `refused` and `closed` are final. Every call that carries a final key gets the same answer and runs nothing. A key
belongs to one call: the same key with other arguments, another tool or another `owner` is turned away.

## Each rule is needed

The simulator runs the same worlds on versions of Oncebound with one rule taken out. If it did not notice, its silence
about the sound version would mean nothing.

| Taken out | Orders nobody asked for, in the 236 worlds with one fault |
| --- | --- |
| Nothing | **0** |
| Rule 2: the page keeps its calls in memory alone | 12 |
| Rule 3: the order and its entry are written in two transactions | 12 |
| Rule 4: a key no call has used is said to be closed, and stays open | 24 |

<picture>
  <source media="(max-width: 600px)" srcset="../figures/sabotaged-narrow.svg">
  <img src="../figures/sabotaged.svg" width="880" alt="What gets past Oncebound, one rule short. Worlds that end wrong: Oncebound 0 of 236; forgets on reload 12 of 236; keeps the entry apart 12 of 236; closes nothing 24 of 236.">
</picture>

Without rule 1 there is no key, which is AI Connect 0.1.27 alone. Its next release draws one for each call, and the page does
not keep it: a copy the browser sends gets the first one's answer, and nobody can ask when no answer comes. Without rule 5
the page sends a second key while the first one may still arrive, which is the case rule 4 exists for.

No rule is the model's to keep. One that never calls `check_last_actions` ends all of these worlds just as well: it reads
what became of its earlier call in the place of the next one.

## An action at another service

A payment provider is not in your database, and no transaction of yours can undo a charge. `outside` turns rule 3 around:
the entry is written first, as `running`, and the action goes forward from there.

```js
once.registerTool('pay', config, outside(async ({ invoice }, { key }) => {
  const charge = await provider.charges.create({ invoice }, { idempotencyKey: key });
  return { content: [{ type: 'text', text: `Paid, receipt ${charge.receipt}.` }] };
}));
```

When `send` throws, the provider may have acted. The entry stays `running`, and the next question about the key sends the
action again with the same key, until the provider says how it ended. This is only as sound as the provider's own promise
about its keys: read how long it keeps them. One attempt has 30 seconds before another may start, and `outside(send,
leaseMs)` changes that.

## On the wire

- A guarded call carries its key in the `_meta` of `tools/call`, as `io.github.generaltradingsarl/onceKey`: 32 hexadecimal
  digits, 128 random bits.
- `once_settle` is a tool of the same server. It takes `{ key, tool }` and answers with one word. The `enum` of `tool` lists
  the guarded tools, which is how the page learns which calls need a key.
- The page takes `once_settle` out of the catalog the model reads, and puts `check_last_actions` in, which asks the site
  about the last calls of the tab.
- A call that has no such key runs under the one AI Connect gives it, `app.tensorpass/idempotencyKey`, since its pull request
  [1361](https://github.com/tensorpass/aiconnect/pull/1361). Every copy of the call then gets the same answer, on a page
  without Oncebound too. No release has it yet.
- An MCP client that sends no key at all is served as before. Its call runs under a key nobody else knows, so two of its
  calls are two actions.
- An approval token of AI Connect travels beside the key, in the place AI Connect gives it.

## What the simulator covers

[`sim/`](../sim) runs AI Connect's published `runConversation`, `McpToolSource` and approval gate, the published MCP client
and server, and Oncebound, on a clock of its own. A world is a list of choices: what happens to each request, what the
visitor does meanwhile, whether they reload the page at the approval card. The same list gives the same world, down to
the last line of its story.

- **A request** can meet twelve kinds of trouble: lost with an error or in silence, before or after the shop acted, held for
  75 seconds, answered by a proxy, cut in half, sent again by the browser once or with a second loss, cut by the death of the
  shop's process before its commit, or followed by 50 seconds in which nothing gets through.
- **The visitor** can reload the page or press Stop while a call is on its way, or while the chat answers, and asks again
  when it has no answer.
- **The model** believes what its tools say, and tells the visitor of a result it had no time to tell of. Where the shop
  lists its orders, it reads the list before it orders again, each time an earlier order is in doubt. It comes in four
  kinds: one that tries again by itself or one that waits to be asked, each wording its next try the same or differently.
- **AI Connect** is its latest release, 0.1.27. Two pull requests merged on 24 December 2026 are in no release yet:
  [952](https://github.com/tensorpass/aiconnect/pull/952), by which a lost answer reads as unknown, and
  [1361](https://github.com/tensorpass/aiconnect/pull/1361), by which each call carries a key. The defences that count on them
  have them added, as they were merged.

A world goes wrong when the shop holds an order nobody asked for, when the visitor is told an order failed and the shop
has it, when they are told of an order the shop does not have, when an order they want is never placed once the network
is well again, or when the shop has an order they were never told of.

It does not cover a database that loses a commit it confirmed, a tab whose storage is wiped, or a visitor who goes on from
another device.
