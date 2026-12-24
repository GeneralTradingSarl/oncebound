// The page of the proof: AI Connect's own chat, whose tools are AI Connect's own or Oncebound's. Its model answers at once,
// or after as many milliseconds as `think` says.

import { McpToolSource } from '@tensorpass/aiconnect';
import { playWallet } from '../demo/wallet.ts';
import { OnceToolSource } from '../src/index.ts';

const asked = new URLSearchParams(location.search);
playWallet({ thinkMs: Number(asked.get('think')) });
const chat = document.querySelector('aiconnect-chat')!;
const guarded = asked.get('tools') === 'oncebound';
Object.assign(chat, {
  tools: guarded ? new OnceToolSource('/mcp', 'shop') : new McpToolSource('/mcp?plain', 'shop'),
  approval: { mode: 'ask', rules: [{ tool: 'place_order', effect: 'ask' }] },
});
