// One callTool, two orders: a browser sends a POST again when its connection dies before the answer.
//
// From the root of AI Connect's repository, after `npm ci`, `npm run build` and `npx playwright install`:
//
//   node one-call.mjs chromium|firefox|webkit
//
// Since AI Connect's pull request #1361, the two requests carry the same key in their `_meta`. This server doesn't read it.

import { createServer } from 'node:http';
import playwright from '@playwright/test';
import { build } from 'esbuild';

const deliveries = [];
const answers = {
  initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'shop', version: '1.0.0' } }),
  'tools/list': () => ({ tools: [{ name: 'place_order', inputSchema: { type: 'object' } }] }),
  'tools/call': () => ({ content: [{ type: 'text', text: `Order #${deliveries.length} is placed.` }] }),
};

const { outputFiles: [aiconnect] } = await build({ bundle: true, format: 'esm', write: false,
  stdin: { contents: "export { McpToolSource } from '@tensorpass/aiconnect';", resolveDir: process.cwd() } });
const files = { '/': ['text/html', '<!doctype html><title>Shop</title>'], '/aiconnect.js': ['text/javascript', aiconnect.text] };

const server = createServer({ keepAliveTimeout: 60_000 }, async (request, response) => {
  if (request.method !== 'POST') {
    const [type, file] = files[request.url] ?? [];
    response.writeHead(file ? 200 : 405, type && { 'content-type': type }).end(file);
    return;
  }
  const body = (await Array.fromAsync(request)).join('');
  const { id, method, params } = JSON.parse(body);
  if (method === 'tools/call' && deliveries.push(body) === 1) {
    request.socket.destroy(); // The shop has the first order, and restarts before its answer leaves.
    return;
  }
  const result = answers[method]?.(params);
  const answer = result ? { result } : { error: { code: -32601, message: 'Method not found' } };
  response.writeHead(id === undefined ? 202 : 200, { 'content-type': 'application/json' });
  response.end(id === undefined ? '' : JSON.stringify({ jsonrpc: '2.0', id, ...answer }));
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });

const [name = 'chromium'] = process.argv.slice(2);
const browser = await playwright[name].launch();
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}`);
const said = await page.evaluate(async () => {
  const { McpToolSource } = await import('/aiconnect.js');
  const tools = new McpToolSource('/mcp');
  await tools.listTools();
  return tools.callTool('place_order', { item: 'wool socks' }).catch((error) => `an error: ${error.message}`);
});
await page.waitForTimeout(300);

console.log(`${name} ${browser.version()}`);
console.log(`callTool ran once, and gave ${said}`);
console.log(`The server placed ${deliveries.length}:`);
deliveries.forEach((body) => console.log(`  ${body}`));
await browser.close();
server.close();
