// Two disposable tabs in a new, isolated browser context. Never connect to an existing session.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const cli = fileURLToPath(new URL('./node_modules/@playwright/mcp/cli.js', import.meta.url));
const temp = await mkdtemp(path.join(tmpdir(), 'companion-index-'));
const client = new Client({ name: 'Fixture tab index test', version: '0.1.0' });
const transport = new StdioClientTransport({ command: process.execPath, cwd: temp, stderr: 'ignore',
  args: [cli, '--isolated', '--headless', '--sandbox', '--browser', 'chrome', '--no-webmcp',
    '--codegen', 'none', '--image-responses', 'omit', '--output-dir', temp] });

async function tabs(action, index) {
  const response = await client.callTool({ name: 'browser_tabs', arguments: { action, index } });
  if (response.isError) throw Error('Tab probe call failed');
  const text = response.content.filter(p => p.type === 'text').map(p => p.text).join('\n');
  const body = text.split(/^### /m).find(section => section.startsWith('Result\n')) ?? '';
  return body.split('\n').filter(line => /^- \d+:/.test(line));
}

try {
  await client.connect(transport);
  const first = await tabs('list');
  if (first.length !== 1 || !first[0].includes('(about:blank)')) throw Error('Expected one new blank tab');
  const two = await tabs('new');
  if (two.length !== 2 || !two.every(line => line.includes('(about:blank)'))) throw Error('Expected two synthetic tabs');
  // Close only the first of the two blank tabs created in this disposable session.
  const survivor = await tabs('close', 0);
  if (survivor.length !== 1 || !survivor[0].startsWith('- 0:') || !survivor[0].includes('(about:blank)'))
    throw Error('Unexpected remaining tab');
  console.log(JSON.stringify({ test: 'ordinal_reassignment', status: 'observed', surface: 'isolated_chrome',
    before: two, after: survivor, originalTabAtZeroClosed: true, survivingTabMovedFromOneToZero: true,
    observation: 'The original ordinal, URL and title are reused by another tab.' }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  try { await client.close(); }
  finally { await rm(temp, { recursive: true, force: true }); }
}
