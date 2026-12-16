import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';

const command = fileURLToPath(new URL('../../companion', import.meta.url));
async function connect(t) {
  const temp = await mkdtemp('/tmp/cc-auto-mcp-');
  const client = new Client({ name: 'lifecycle-check', version: '1' });
  t.after(async () => {
    await client.close();
    await rm(temp, { recursive: true, force: true });
  });
  await client.connect(new StdioClientTransport({
    command, args: ['browser-mcp'], env: { TMPDIR: temp, PATH: '/usr/bin:/bin' },
  }));
  return {
    client,
    call: (name, args = {}) => client.callTool({ name, arguments: args }),
    profiles: async () => (await readdir(temp)).filter(name => name.startsWith('playwright_chromiumdev_profile-')),
  };
}

test('stdio discovery stays idle, clients own separate profiles, and disconnect retires Chrome', { timeout: 45000 }, async t => {
  const first = await connect(t);
  const second = await connect(t);
  const catalog = (await first.client.listTools()).tools;
  assert.equal(catalog.length, 9);
  const main = catalog.find(tool => tool.name === 'browser_open_main');
  assert.ok(main, 'Expected the main Chrome launcher in the catalog');
  assert.deepEqual(Object.keys(main.inputSchema.properties).sort(), ['url','userIntent']);
  assert.equal(main.inputSchema.properties.url.type, 'string');
  assert.deepEqual(main.inputSchema.required ?? [], []);
  assert.equal(main.inputSchema.additionalProperties, false);
  assert.equal((await first.call('browser_open_main', { url: 42 })).isError, true);
  assert.equal((await first.call('browser_open', { profile: 'existing' })).isError, true);
  assert.equal((await first.call('browser_read')).isError, true);
  assert.deepEqual(await first.profiles(), []);
  assert.deepEqual(await second.profiles(), []);

  const start = await first.call('browser_open');
  assert.equal(start.structuredContent?.title, 'Companion library');
  assert.equal((await first.profiles()).length, 1);
  assert.equal((await second.call('browser_read')).isError, true);
  const secondStart = await second.call('browser_open');
  assert.equal(secondStart.structuredContent?.title, 'Companion library');
  const extracted = await first.call('browser_read', {extract:'main',query:'offline library'});
  assert.match(extracted.structuredContent?.text ?? '',/offline library/);
  assert.equal(extracted.structuredContent.matches,1);
  assert.equal(extracted.structuredContent.links,undefined);
  assert.equal((await first.call('browser_read',{query:'missing scope'})).isError,true);
  const firstChunk = (await first.call('browser_read',{extract:'page',limit:12})).structuredContent;
  const rest = (await first.call('browser_read',{extract:'page',offset:firstChunk.nextOffset,snapshot:firstChunk.snapshot})).structuredContent;
  assert.equal(firstChunk.text.length+rest.text.length,firstChunk.totalUnits);
  const link = start.structuredContent.links.find(item => item.label === 'Reading guide');
  assert.equal((await second.call('browser_follow', { ref: link.ref })).isError, true);
  await first.client.close();
  for (let i = 0; i < 40 && (await first.profiles()).length; i++) await delay(100);
  assert.deepEqual(await first.profiles(), []);
  assert.equal((await second.call('browser_read')).structuredContent?.title, 'Companion library');
  await second.call('browser_close');
  assert.deepEqual(await second.profiles(), []);
});
