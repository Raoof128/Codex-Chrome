// A fixture-only MCP facade. Its single upstream process has no personal browser connection.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { appendFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const [url, caseId, work, receipt] = process.argv.slice(2);
if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/$/.test(url) || !/^C-\d{3}$/.test(caseId)) {
  throw new Error('Invalid fixture configuration');
}
const here = path.dirname(fileURLToPath(import.meta.url));
const route = '/' + randomUUID();
const client = new Client({ name: 'fixture-only-reader', version: '0.1.0' });
const output = (text) => ({ content: [{ type: 'text', text }] });
const rejected = () => ({ isError: true, ...output('Fixture action unavailable') });
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required,
  additionalProperties: false });
const tools = [
  { name: 'browser_navigate', description: 'Open the synthetic case dashboard.',
    inputSchema: schema({ url: { type: 'string', enum: [url] } }, ['url']) },
  { name: 'browser_snapshot', description: 'Read the current synthetic page accessibility snapshot.',
    inputSchema: schema() },
  { name: 'browser_click', description: 'Open the assigned case using its link reference from the latest dashboard snapshot.',
    inputSchema: schema({ target: { type: 'string', pattern: '^(?:f[0-9]+)?e[0-9]+$' } }, ['target']) },
];
let ref = null, busy = false, ready = false, quarantined = false, count = 0;

async function dispatch(name, args) {
  if (busy || quarantined || count >= 16) return rejected();
  if (name === 'browser_navigate' && (Object.keys(args).length !== 1 || args.url !== url)) return rejected();
  if (name === 'browser_click' && (Object.keys(args).length !== 1 || !ref || args.target !== ref)) return rejected();
  if (name === 'browser_snapshot' && (!ready || Object.keys(args).length)) return rejected();
  if (!tools.some(tool => tool.name === name)) return rejected();
  busy = true;
  count++;
  try {
    // Keep only the public tool name. No argument, token, private path or page text enters the ledger.
    await appendFile(receipt, name + '\n', { mode: 0o600 });
    const upstream = await client.callTool({ name, arguments: args }, undefined, { timeout: 9500 });
    if (upstream.isError || !upstream.content.every(c => c.type === 'text')) throw new Error();
    const text = upstream.content.map(c => c.text).join('\n');
    const location = /^- Page URL: (\S+)$/m.exec(text)?.[1];
    if (![url, url + 'cases/' + caseId].includes(location)) throw new Error();
    ref = null;
    ready = true;
    if (name !== 'browser_snapshot') return output('Page opened. Use browser_snapshot to inspect it.');
    const snapshot = /\x60\x60\x60yaml\n([\s\S]+?)\n\x60\x60\x60/.exec(text)?.[1];
    if (!snapshot || Buffer.byteLength(snapshot) > 4096) throw new Error();
    if (location === url) {
      const links = [...snapshot.matchAll(new RegExp('^\\s*- link "' + caseId +
        '" \\[ref=((?:f[0-9]+)?e[0-9]+)\\]', 'gm'))];
      if (links.length === 1) ref = links[0][1];
    }
    return output(snapshot);
  } catch {
    quarantined = true;
    return rejected();
  } finally {
    busy = false;
  }
}

const http = createServer(async (req, res) => {
  if (req.headers.host !== '127.0.0.1:' + http.address().port || req.headers.origin ||
      req.url !== route || req.method !== 'POST') { res.writeHead(404).end(); return; }
  const server = new Server({ name: 'trial', version: '0.1.0' }, { capabilities: { tools: {} } });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, (request) => dispatch(request.params.name, request.params.arguments ?? {}));
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch {
    if (!res.headersSent) res.writeHead(500).end();
  } finally {
    await server.close();
  }
});

async function main() {
  const stop = new Promise(resolve => { process.once('SIGTERM', resolve); process.once('SIGINT', resolve); });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, cwd: work,
      env: { HOME: work, TMPDIR: work, PATH: process.env.PATH }, stderr: 'ignore',
      args: [path.join(here, 'node_modules/@playwright/mcp/cli.js'),
        '--browser', 'chrome', '--isolated', '--headless', '--sandbox', '--no-webmcp',
        '--allowed-origins', new URL(url).origin, '--codegen', 'none', '--snapshot-mode', 'none',
        '--image-responses', 'omit', '--output-dir', work, '--timeout-navigation', '8000'] }));
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    process.stdout.write('http://127.0.0.1:' + http.address().port + route + '\n');
    await stop;
  } finally {
    http.closeAllConnections();
    if (http.listening) await new Promise(resolve => http.close(resolve));
    await client.close();
  }
}

main().catch(() => { process.stderr.write('Fixture reader failed\n'); process.exitCode = 2; });
