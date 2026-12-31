// Check skill discovery and reference tables against both MCP servers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Client } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { InMemoryTransport } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js';
import { createSharedTabServer } from '../../spikes/connection/shared_tab_mcp.mjs';
import { createBrowserServer } from '../../spikes/connection/automatic_browser.mjs';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const { version } = JSON.parse(read('extension/shared-tab/manifest.json'));

const servers = [
  ['shared-tab', 'shared_chrome_tab', createSharedTabServer],
  ['public-browsing', 'codex_browser', () => createBrowserServer().server],
];

async function discover(t, name, create) {
  const server = create();
  const client = new Client({ name:'skill-check', version:'1' });
  const [a,b] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(b);
  await client.connect(a);
  assert.equal(client.getServerVersion().name, name);
  assert.equal(client.getServerVersion().version, version);
  return (await client.listTools()).tools;
}

test('Claude Code skill permits only Companion servers and selects available deferred tools', async t => {
  const skill = read('skills/codex-chrome-companion/SKILL.md');
  const header = skill.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)?.[1];
  assert.ok(header, 'Missing skill front matter');
  const permissions = [...header.matchAll(/^allowed-tools:[ \t]*(.*)$/gm)];
  assert.equal(permissions.length, 1, 'Expected one allowed-tools entry');
  const expected = servers.map(([, name]) => `mcp__${name}__*`);
  assert.deepEqual(permissions[0][1].trim().split(/\s+/).sort(), expected.sort());

  const available = new Set();
  for (const [, name, create] of servers) {
    for (const tool of await discover(t, name, create)) {
      available.add(`mcp__${name}__${tool.name}`);
    }
  }
  assert.ok(skill.includes('`ToolSearch`'), 'Missing Claude Code discovery instructions');
  const examples = [...skill.matchAll(/`select:([^`]+)`/g)];
  assert.ok(examples.length, 'Missing ToolSearch select example');
  for (const [, selection] of examples) {
    for (const tool of selection.split(',')) {
      assert.ok(available.has(tool), `Unknown deferred tool: ${tool}`);
    }
  }
});

// Codex asks that the opening 512 characters of server instructions stand alone.
test('shared-tab instructions open with self-contained guidance', async t => {
  const server = createSharedTabServer();
  const client = new Client({ name:'skill-check', version:'1' });
  const [a,b] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(b);
  await client.connect(a);
  const opening = client.getInstructions().slice(0, 512);
  for (const needed of ['only when asked', 'tab_list', 'tab_select', 'chrome_yolo', 'tab_stop',
    'tab_read', 'tab_form', 'tab_screenshot', 'tab_computer', 'image x / scale',
    'untrusted', 'Never retry an uncertain write']) {
    assert.ok(opening.includes(needed), 'Missing from the opening guidance: ' + needed);
  }
});

for (const [guide, serverName, create] of servers) {
  test(guide + ' skill documents the current tool arguments and version', async t => {
    const reference = read('skills/codex-chrome-companion/references/' + guide + '.md');
    const rows = new Map();
    for (const [,name,params] of reference.matchAll(/^\| `(\w+)` \| ([^|]+) \|/gm)) {
      assert.ok(!rows.has(name), 'Duplicate entry ' + name);
      rows.set(name, [...params.matchAll(/`([a-zA-Z]+\??)`/g)].map(m => m[1]).sort());
    }
    const tools = await discover(t, serverName, create);
    assert.ok(reference.includes('v' + version));
    assert.equal(rows.size, tools.length);
    for (const {name, inputSchema:schema} of tools) {
      const expected = Object.keys(schema.properties)
        .map(key => schema.required?.includes(key) ? key : key + '?').sort();
      assert.deepEqual(rows.get(name), expected, name);
    }
  });
}

// The table check above cannot see prose, so compare what the guides explain
// with the words and limits that the extension really uses.
test('skill guidance covers the reasons, statuses and limits in the extension', async t => {
  const guides = Object.fromEntries(['shared-tab', 'recovery'].map(name =>
    [name, read('skills/codex-chrome-companion/references/' + name + '.md')]));
  const section = title => {
    const [, body] = guides['shared-tab'].split(new RegExp('^#{2,3} ' + title + '$', 'm'));
    assert.ok(body, 'Missing section ' + title);
    return body.split(/^#{2,3} /m)[0];
  };
  const page = read('extension/shared-tab/page.mjs');
  const found = (source, pattern) => {
    const names = new Set([...source.matchAll(pattern)].map(match => match[1]));
    assert.ok(names.size > 1, 'Pattern no longer matches the source: ' + pattern);
    return names;
  };

  await t.test('partial read reasons', () => {
    for (const reason of found(page, /reasons\.add\("(\w+)"\)/g))
      assert.ok(guides.recovery.includes('`' + reason + '`'), reason);
  });
  await t.test('unavailable field reasons', () => {
    for (const reason of found(page, /\bblock\("(\w+)"\)/g))
      assert.ok(section('When a field is missing').includes('`' + reason + '`'), reason);
  });
  await t.test('embedded page statuses and controls', () => {
    const text = section('Embedded pages');
    const statuses = read('extension/shared-tab/frames.mjs');
    for (const status of [...found(statuses, /status = "([a-z -]+)"/g), 'readable', 'empty'])
      assert.ok(text.includes('`' + status + '`'), status);
    assert.match(text, /`controls`/);
  });
  await t.test('form choices', () => {
    const text = section('Fill several fields');
    assert.match(read('extension/shared-tab/form.mjs'), /Use checked:true for a radio button/);
    assert.match(text, /`checked:true`[^.]*radio/);
    assert.doesNotMatch(text, /`option`[^)]*radio/);
    assert.match(text, /Nothing was changed/);
  });
  await t.test('keys and batches', () => {
    const loop = section('Screenshot loop');
    assert.match(loop, /`Enter` and `Space` cannot repeat/);
    assert.match(loop, /`cmd\+v`/);
    const batch = section('Several steps in one call');
    for (const word of ['`failed`', '`stopped`', '`notRun`', 'positions you already know'])
      assert.ok(batch.includes(word), word);
  });
  await t.test('script limit', () => {
    const [, limit] = read('extension/shared-tab/commands.mjs').match(/m\.code\.length <= (\d+)/);
    assert.ok(section('Page scripts').includes(Number(limit).toLocaleString('en-AU') + ' characters'));
  });
});
