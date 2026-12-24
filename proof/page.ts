// The page of the proof: AI Connect's own chat, whose tools are AI Connect's own or Oncebound's.

import { McpToolSource } from '@tensorpass/aiconnect';
import { playWallet } from '../demo/wallet.ts';
import { OnceToolSource } from '../src/index.ts';

playWallet();
const chat = document.querySelector('aiconnect-chat')!;
const guarded = new URLSearchParams(location.search).get('tools') === 'oncebound';
Object.assign(chat, {
  tools: guarded ? new OnceToolSource('/mcp', 'shop') : new McpToolSource('/mcp?plain', 'shop'),
  approval: { mode: 'ask', rules: [{ tool: 'place_order', effect: 'ask' }] },
});
