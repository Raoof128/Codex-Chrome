// Keep Codex's reference tables executable against the servers it discovers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Client } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { InMemoryTransport } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js';
import { createSharedTabServer } from '../../spikes/connection/shared_tab_mcp.mjs';
import { createBrowserServer } from '../../spikes/connection/automatic_browser.mjs';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const { version } = JSON.parse(read('extension/shared-tab/manifest.json'));

for (const [guide, create] of [
  ['shared-tab', createSharedTabServer],
  ['public-browsing', () => createBrowserServer().server],
]) {
  test(guide + ' skill documents the current tool arguments and version', async t => {
    const reference = read('skills/codex-chrome-companion/references/' + guide + '.md');
    const rows = new Map();
    for (const [,name,params] of reference.matchAll(/^\| `(\w+)` \| ([^|]+) \|/gm)) {
      assert.ok(!rows.has(name), 'Duplicate entry ' + name);
      rows.set(name, [...params.matchAll(/`([a-zA-Z]+\??)`/g)].map(m => m[1]).sort());
    }
    const server = create();
    const client = new Client({ name:'skill-check', version:'1' });
    const [a,b] = InMemoryTransport.createLinkedPair();
    t.after(async () => { await client.close(); await server.close(); });
    await server.connect(b);
    await client.connect(a);
    assert.equal(client.getServerVersion().version, version);
    assert.ok(reference.includes('v' + version));
    const {tools} = await client.listTools();
    assert.equal(rows.size, tools.length);
    for (const {name, inputSchema:schema} of tools) {
      const expected = Object.keys(schema.properties)
        .map(key => schema.required?.includes(key) ? key : key + '?').sort();
      assert.deepEqual(rows.get(name), expected, name);
    }
  });
}
