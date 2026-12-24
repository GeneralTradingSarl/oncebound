// A shop to test with: an MCP server of either generation of the SDK, and the way to it, which a test can break.

import { McpServer as McpServer1 } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  WebStandardStreamableHTTPServerTransport as Transport1,
} from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createMcpHandler, McpServer as McpServer2 } from '@modelcontextprotocol/server';
import type { ToolServer } from '../src/server.ts';

export const SDKS = ['@modelcontextprotocol/sdk 1', '@modelcontextprotocol/server 2'] as const;
export type Sdk = typeof SDKS[number];

type Handler = (request: Request) => Promise<Response>;
const INFO = { name: 'shop', version: '1.0.0' };

// Serves the tools `register` gives a server, over HTTP as a page speaks it.
export function serve(sdk: Sdk, register: (server: ToolServer) => void): Handler {
  if (sdk === SDKS[1]) {
    const handler = createMcpHandler(() => {
      const server = new McpServer2(INFO);
      register(server);
      return server;
    });
    return (request) => handler.fetch(request);
  }
  return async (request) => {
    const server = new McpServer1(INFO);
    register(server);
    const transport = new Transport1({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  };
}

// What happens to one request: it reaches the shop, its answer reaches the page, or not.
export type Fate = 'fine' | 'reply lost' | 'lost' | 'twice' | 'late' | '502';

export interface Way {
  fetch: (url: string | URL, init?: RequestInit) => Promise<Response>;
  // The tools called so far, in order.
  called: string[];
  // The late requests, which reach the shop when a test says so.
  arrive(): Promise<Response[]>;
}

const failed = () => new TypeError('Failed to fetch');

// Each call of a tool meets the next fate of `fates`, then every other one is fine.
export function way(handler: Handler, fates: Fate[] = []): Way {
  const called: string[] = [];
  const late: Request[] = [];
  return {
    called,
    arrive: () => Promise.all(late.splice(0).map((request) => handler(request))),
    async fetch(url, init = {}) {
      init.signal?.throwIfAborted();
      const message = typeof init.body === 'string' ? JSON.parse(init.body) : {};
      const request = () => new Request(url, { method: init.method, headers: init.headers, body: init.body });
      if (message.method !== 'tools/call') {
        return handler(request());
      }
      called.push(message.params.name);
      const fate = fates.shift() ?? 'fine';
      if (fate === 'lost') {
        throw failed();
      }
      if (fate === 'late') {
        late.push(request());
        throw failed();
      }
      const response = await handler(request());
      if (fate === 'reply lost') {
        throw failed();
      }
      if (fate === '502') {
        return new Response('<h1>502 Bad Gateway</h1>', { status: 502, headers: { 'content-type': 'text/html' } });
      }
      return fate === 'twice' ? handler(request()) : response;
    },
  };
}

export const said = (words: string, isError = false) => ({ isError, content: [{ type: 'text', text: words }] });

// The storage of a browser tab.
export function tab(): Storage {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => { kept.set(key, value); },
    removeItem: (key: string) => { kept.delete(key); },
  } as Storage;
}
