[![One click on Approve. Three orders.](demo/card.png)](https://generaltradingsarl.github.io/oncebound/)

# Oncebound

[![CI](https://github.com/GeneralTradingSarl/oncebound/actions/workflows/ci.yml/badge.svg)](https://github.com/GeneralTradingSarl/oncebound/actions/workflows/ci.yml)

One click on Approve in an [AI Connect](https://github.com/tensorpass/aiconnect) chat can place three orders, and the chat
says "Done". Oncebound makes an approved action run once, and finds out what became of it when its answer is lost.

**[Watch both, side by side](https://generaltradingsarl.github.io/oncebound/)**, in AI Connect's own chat.

## What happens

A shop writes an order, and its process stops before the answer leaves, as in any crash or careless deployment. The
browser finds its connection dead and sends the same `POST` again, by itself. The page made one `fetch`, the visitor
approved one card, and the shop has two orders.

<picture>
  <source media="(max-width: 600px)" srcset="figures/film-narrow.gif">
  <img src="figures/film.gif" width="880" alt="The same order in two chats, and the first two answers are lost. With AI Connect alone: 1 approval, 3 orders, and the chat says Done. With Oncebound: 1 approval, 1 order.">
</picture>

The same order in both chats, filmed in Chrome 159, with the first two answers lost on their way. The chats, the browser, the
shop and its orders are real. The model is a script, so both chats are told the same.

[`proof/`](proof) does it for real: the published `<aiconnect-chat>`, an HTTP server, a SQLite database, and a script in the
model's place that believes what its tools tell it. This is what the shop had
in [a run of the CI](https://github.com/GeneralTradingSarl/oncebound/actions/runs/51602162597), over HTTP/1.1:

<picture>
  <source media="(max-width: 600px)" srcset="figures/browsers-narrow.svg">
  <img src="figures/browsers.svg" width="880" alt="One order in five browsers. Alone, AI Connect leaves two or three orders in the shop when answers are lost. With Oncebound there is one, for one approval.">
</picture>

<details>
<summary>The same, in numbers</summary>

| What is lost | Chrome 159, Edge 159, Chromium 161, Firefox 162 | WebKit 27.2 | All of them, with Oncebound |
| --- | --- | --- | --- |
| One answer | 1 approval, **2 orders**, "Done" | 2 approvals, **2 orders**, "Done" | 1 approval, 1 order, "Done" |
| Two answers | 1 approval, **3 orders**, "Done" | 2 approvals, **2 orders**, "Your order was not placed" | 1 approval, 1 order, "Done" |
| One, and a proxy answers 502 | 2 approvals, **2 orders**, "Done" | 2 approvals, **2 orders**, "Done" | 1 approval, 1 order, "Done" |

</details>

HTTP/1.1 and HTTP/2 give the same numbers, but for one: when two answers are lost over HTTP/2, Chrome, Edge and Chromium get
as far as a second approval. The shop still has three orders.

Chromium [resends on any connection it had used before][chromium], whatever the method. Firefox
[does too][firefox], under a comment that warns of "dire consequences including repeated purchases". HTTP
[advises against it][rfc], and `fetch` has no option to turn it off. WebKit does not resend, and behind a proxy no browser
needs to: there the model reads an error, tries again, and asks the visitor to approve an order the shop already has.

[chromium]: https://github.com/chromium/chromium/blob/2920ef6141939c7db0ad5af64e765e3c4602166a/net/http/http_network_transaction.cc#L2503-L2510
[firefox]: https://github.com/mozilla-firefox/firefox/blob/dda4d5c3661e65d2cf7f4fe65c3fc8b7b7c202df/netwerk/protocol/http/nsHttpTransaction.cpp#L1701-L1713
[rfc]: https://www.rfc-editor.org/rfc/rfc9110#section-9.2.2-5

## Use it

```sh
npm install https://github.com/GeneralTradingSarl/oncebound/releases/download/v0.1.0/oncebound-0.1.0.tgz
```

On the page, `OnceToolSource` takes the place of `McpToolSource`, with the same arguments. In React, it is the `tools` of a
module or of `useAiChat`.

```js
import { OnceToolSource } from 'oncebound';

document.querySelector('aiconnect-chat').tools = new OnceToolSource('/mcp');
```

On the MCP server, of either generation of the SDK, register the tools that must run once through `bindOnce`, and write
through the transaction they are given:

```js
import { bindOnce } from 'oncebound/server';
import { postgresStore, POSTGRES_TABLE } from 'oncebound/postgres';

await pool.query(POSTGRES_TABLE); // once, with your migrations
const store = postgresStore(pool);

// For each server your MCP handler makes:
const once = bindOnce(server, store);
once.registerTool('place_order', config, async ({ sku, qty }, { tx }) => {
  const { rows } = await tx.query('INSERT INTO orders (sku, qty) VALUES ($1, $2) RETURNING id', [sku, qty]);
  return { content: [{ type: 'text', text: `Order #${rows[0].id} is placed.` }] };
});
```

`sqliteStore(db)`, from `oncebound/sqlite`, does the same for `node:sqlite` and `better-sqlite3`. For a payment provider, see
[`outside`](docs/protocol.md#an-action-at-another-service). `bindOnce(server, store, { owner })` ties each key to a visitor.
Your other tools stay as they are, and so do the other clients of your server.

## How it works

1. The page draws a key for each call the visitor approved, and writes it in the tab before the call leaves.
2. The shop writes the key in the same transaction as the order. A request that comes twice finds the key, and gets the first
   one's receipt.
3. When an answer is lost, the page asks what became of the key. If no call has used it, the question itself closes it, and a
   request that comes late is turned away. "It did not happen" is then a fact, and the action can be sent again.

<picture>
  <source media="(max-width: 600px)" srcset="figures/wires-narrow.svg">
  <img src="figures/wires.svg" width="880" alt="Three troubles with Oncebound. A request that comes twice finds its key, and gets the same receipt. When an answer is lost, the page asks what became of the key. A request that comes after the question finds its key closed, and is turned away.">
</picture>

The model never sees a key, and never has to guess. [The protocol](docs/protocol.md) says why each part is there, and what
goes wrong when one is taken out.

## What the usual advice lets through

AI Connect [says plainly](https://github.com/tensorpass/aiconnect#actions-that-must-run-once) that a chat can't guarantee that
an action runs once. It advises an approval card, a one time token and a short window without repeats, and its pull request
[952](https://github.com/tensorpass/aiconnect/pull/952) makes a lost answer read as unknown, so the model looks before it
orders again. All of it helps. [`sim/`](sim) runs the published packages on a clock of its own and lives every world in which
one thing goes wrong:

| Defence | Worlds | An order nobody asked for | Told it failed, and the shop has it |
| --- | --- | --- | --- |
| Approval card | 236 | 144 | 48 |
| One time token | 236 | 144 | 54 |
| No repeat within a minute | 540 | 66 | 76 |
| Lost reads as unknown, and the model lists the orders first | 236 | 48 | 0 |
| All four together | 540 | 8 | 8 |
| **Oncebound** | **236** | **0** | **0** |

Each lamp here is one of those worlds, in the row of what went wrong. One that ends with both is red.

<picture>
  <source media="(max-width: 600px)" srcset="figures/troubles-narrow.svg">
  <img src="figures/troubles.svg" width="880" alt="What gets past each defence. Worlds that end wrong: approval card 144 of 236, one time token 144 of 236, one minute window 90 of 540, look first 48 of 236, all four 8 of 540, Oncebound 0 of 236.">
</picture>

What each of them lets through as things go wrong more often:

<picture>
  <source media="(max-width: 600px)" srcset="figures/rates-narrow.svg">
  <img src="figures/rates.svg" width="880" alt="Worlds that end wrong as trouble gets more frequent. When it strikes every other time, approval card 64.9%, one time token 64.9%, one minute window 57.1%, look first 7.2%, all four together 1.5%, oncebound 0.0%.">
</picture>

Each point is 20,000 worlds, in [a run on GitHub](https://github.com/GeneralTradingSarl/oncebound/actions/runs/51646512873), and
Oncebound is the line at zero. It has 253,156 worlds with up to three things going wrong, and
[every one of them](https://github.com/GeneralTradingSarl/oncebound/actions/runs/51646518843) ends with the orders the visitor
wanted and the truth about them.

What gets past all four is a request that is held on its way. The visitor reloads, the model lists the orders and finds none,
so it orders again, and then the first request arrives. No amount of looking finds a request that is still travelling, which
is why the question closes the key. `node sim/replay.ts 'all four' 0 1 0,0,8,1` tells that story, and the
[page](https://generaltradingsarl.github.io/oncebound/#worlds) lives hundreds of others in your browser.

## Check it yourself

Node 22.18 or later, and nothing to configure:

```sh
git clone https://github.com/GeneralTradingSarl/oncebound && cd oncebound && npm ci --ignore-scripts
npm test                                            # 103 tests, and 14 more with POSTGRES_URL
npm run proof -- chrome                             # or msedge, or any browser of Playwright's
npm run simulate -- --seeds 0                       # the table above
npm run simulate -- --only Oncebound --faults 2     # every world with up to two faults
npm run figures                                     # the figures of this page, from the numbers beside them
```

The smallest case is one `callTool`, in [`proof/one-call.mjs`](proof/one-call.mjs). It runs on AI Connect's own main
branch, where it is reported as [1324](https://github.com/tensorpass/aiconnect/issues/1324).

## What it does not do

- The keys live in the tab. A visitor who closes it, or goes on from another device, starts without them.
- The action has to write through its transaction, or go to a provider that takes an idempotency key.
- A guarded tool answers in its own request. MCP tasks are not covered yet.
- The table of keys grows. A row matters for as long as a request can be held on its way, so rows older than a month can go.
- AI Connect has no option yet for a page to add to the `_meta` of a call, so the key leaves the page's `fetch` in the place of
  the approval token, and takes its own place there. One option in `callTool` would do away with that.

## Credits

Oncebound is built on AI Connect by TensorPass, and is not a product of theirs. The ground was laid by its contributors:
Razaaw3 in [952](https://github.com/tensorpass/aiconnect/pull/952), and 72F-Studio in
[1267](https://github.com/tensorpass/aiconnect/issues/1267).

[Apache License 2.0](LICENSE), by Ismael LADJOHOUNLOU.
