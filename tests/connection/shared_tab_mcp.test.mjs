import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { InMemoryTransport } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js';
import { createSharedTabServer, SharedTabSession } from '../../spikes/connection/shared_tab_mcp.mjs';

const serverFile = fileURLToPath(new URL('../../spikes/connection/shared_tab_mcp.mjs', import.meta.url));
const clientInfo = { name: 'selected-tab-check', version: '1' };
const call = (client, name, args = {}) => client.callTool({ name, arguments: args });

test('stdio client can discover the 47 tools without sharing any tab', async t => {
  const client = new Client(clientInfo);
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverFile] }));
  assert.equal(client.getServerVersion().name, 'shared_chrome_tab');
  const catalog = (await client.listTools()).tools;
  assert.deepEqual(catalog.map(x => x.name).sort(),
    ['tab_click', 'tab_fill', 'tab_read', 'tab_scroll', 'tab_share', 'tab_status', 'tab_stop',
      'tab_capabilities', 'tab_diagnose', 'tab_regions', 'tab_read_region', 'tab_scroll_region', 'tab_read_messages', 'tab_find', 'tab_wait',
      'tab_list', 'tab_select', 'tab_open', 'tab_navigate', 'tab_back', 'tab_forward', 'tab_reload', 'tab_close', 'tab_tables', 'tab_performance', 'tab_select_option', 'tab_screenshot',
      'tab_browsers', 'tab_select_browser', 'tab_switch_browser', 'tab_page', 'tab_text', 'tab_locate', 'tab_group', 'tab_group_read', 'tab_debug', 'tab_console', 'tab_network', 'tab_javascript', 'tab_resize', 'tab_computer', 'tab_upload', 'tab_download', 'tab_gif', 'tab_shortcuts', 'tab_shortcut_run', 'tab_batch'].sort());
  const capabilities = (await call(client, 'tab_capabilities', {clientTools:['tab_read']})).structuredContent;
  assert.equal(capabilities.missingFromClient.length, 46);
  assert.ok(capabilities.missingFromClient.includes('tab_scroll'));
  const clientTools = catalog.map(tool => tool.name);
  const complete = await call(client, 'tab_capabilities', {clientTools});
  assert.deepEqual(complete.structuredContent?.missingFromClient, []);
  assert.equal(complete.structuredContent.maxFillUtf16, 32000);
  const atLimit = Array(64).fill('tab_read');
  assert.ok(!(await call(client, 'tab_capabilities', {clientTools:atLimit})).isError);
  assert.ok((await call(client, 'tab_capabilities', {clientTools:[...atLimit,'tab_find']})).isError);
  assert.ok(catalog.every(tool => tool.inputSchema.additionalProperties === false));
  assert.deepEqual((await call(client, 'tab_status')).structuredContent, { state: 'idle' });
  assert.deepEqual((await call(client, 'tab_stop')).structuredContent, { state: 'idle' });
  assert.equal((await call(client, 'tab_read')).isError, true);
});

function fakeBridge(replyTo) {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  child.sent = [];
  child.kill = signal => {
    child.signalCode = signal;
    queueMicrotask(() => child.emit('close'));
    return true;
  };
  child.stdin.on('data', bytes => {
    const request = JSON.parse(bytes);
    child.sent.push(request);
    replyTo(request, child);
  });
  return child;
}

function reply(child, request, data) {
  const frame = Buffer.from(JSON.stringify({ id: request.id, ok: true, data }) + '\n');
  child.stdout.write(frame.subarray(0, 3));
  child.stdout.write(frame.subarray(3));
}

test('SDK validates inputs before dispatch and opaque references round-trip through the bridge', async t => {
  let count = 0;
  const bridge = fakeBridge((request, child) => reply(child, request,
    request.op === 'read' ? { title: 'Café', controls: [{ ref: 'fresh-1', label: 'Find' }] } : { ok: true }));
  const server = createSharedTabServer(new SharedTabSession(() => { count++; return bridge; }));
  const client = new Client(clientInfo);
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(b);
  await client.connect(a);
  const invalid = [
    ['tab_fill',{ref:'x'}], ['tab_fill',{ref:'x',signIn:'chrome'}],
    ['tab_fill',{ref:'x',signIn:'chrome',origin:'https://example.org',text:'invalid'}],
    ['tab_fill',{ref:'x',signIn:'password',origin:'https://example.org'}],
    ['tab_fill',{ref:'x',signIn:'password',origin:'https://example.org',text:'a\nb'}],
    ['tab_fill',{ref:'x',signIn:'password',origin:'https://example.org/path',text:'invalid'}],
    ['tab_fill',{ref:'x',signIn:'read_password',origin:'https://example.org'}],
    ['tab_text',{region:crypto.randomUUID(),scope:'main'}], ['tab_text',{scope:'hidden'}],
    ['tab_text',{limit:24001}], ['tab_text',{offset:500001}], ['tab_text',{query:'  '}],
    ['tab_text',{snapshot:'bad'}], ['tab_text',{region:'selector'}],
    ['tab_scroll', { direction: 'top', pixels: 2 }], ['tab_scroll', { direction: 'down', pixels: 10001 }],
    ['tab_scroll', { direction: 'up', selector: 'main' }], ['tab_scroll', { direction: 'other' }],
    ['tab_find', {region:'bad', query:'test'}], ['tab_wait', {region:crypto.randomUUID(), timeoutMs:5001}],
    ['tab_read_region', {region:crypto.randomUUID(), selector:'div'}],
    ['tab_scroll_region', {region:crypto.randomUUID(), direction:'top', pixels:1}],
    ['tab_open', {url:'http://example.org'}], ['tab_navigate', {url:'https://u:p@example.org/'}],
    ['tab_select', {tab:12}], ['tab_list',{origin:'https://example.com/path'}], ['tab_share',{manual:'yes'}],
    ['tab_select_option',{ref:'item',option:''}], ['tab_screenshot',{windowId:12}],
    ['tab_share', { profile: 'main' }], ['tab_read', { tabId: 1 }], ['tab_read', { query: ' '.repeat(4) }],
    ['tab_read', { query: 'x'.repeat(81) }], ['tab_click', { ref: 'button > a' }],
    ['tab_click', { ref: 'x', js: 'unused' }], ['tab_fill', { ref: 'x', text: 'x'.repeat(32001) }],
    ['tab_fill', { ref: 'x', text: 'ordinary\u202etext' }], ['tab_fill', { ref: 'x', text: '' }],
  ];
  for (const [name, args] of invalid) assert.equal((await call(client, name, args)).isError, true);
  assert.equal(count, 0);
  await call(client, 'tab_share');
  const page = (await call(client, 'tab_read', { query: 'Find' })).structuredContent;
  assert.equal(page.title, 'Café');
  await call(client, 'tab_fill', { ref: page.controls[0].ref, text: 'blue pens' });
  await call(client, 'tab_click', { ref: page.controls[0].ref });
  await call(client, 'tab_stop');
  assert.equal(count, 1);
  assert.deepEqual(bridge.sent.map(({ id, ...args }) => args), [
    { op: 'start' }, { op: 'read', query: 'Find' }, { op: 'fill', ref: 'fresh-1', text: 'blue pens' },
    { op: 'click', ref: 'fresh-1' }, { op: 'stop' },
  ]);
  assert.equal(new Set(bridge.sent.map(x => x.id)).size, 5);
  assert.ok(bridge.signalCode);
});

test('stop interrupts a pending approval and new reads cannot silently restart the session', async () => {
  const bridge = fakeBridge((request, child) => {
    if (request.op === 'start') reply(child, request, { state: 'waiting', code: '12345678' });
  });
  let launches = 0;
  const session = new SharedTabSession(() => { launches++; return bridge; });
  await session.request('start');
  const pending = session.request('click', { ref: 'fresh-1' });
  await assert.rejects(session.request('read'), /Another command/u);
  const rejected = assert.rejects(pending, /may have happened/u);
  assert.deepEqual(await session.request('stop'), { state: 'idle' });
  await rejected;
  await assert.rejects(session.request('read'), /tab_share/u);
  assert.deepEqual(await session.request('status'), { state: 'idle' });
  assert.equal(launches, 1);
  assert.deepEqual(bridge.sent.map(x => x.op), ['start', 'click']);
});

test('timeout, cancellation and a lost connection never retry a write', async t => {
  for (const condition of ['timeout', 'cancel', 'disconnect']) {
    await t.test(condition, async () => {
      const bridge = fakeBridge((request, child) => {
        if (request.op === 'start') reply(child, request, { state: 'waiting' });
      });
      const session = new SharedTabSession(() => bridge, { read: 100, mutation: 20 });
      await session.request('start');
      const abort = new AbortController();
      const pending = session.request('fill', { ref: 'x', text: 'blue pens' }, abort.signal);
      const rejected = assert.rejects(pending, /may have happened/u);
      if (condition === 'cancel') abort.abort();
      if (condition === 'disconnect') bridge.stdout.end();
      await rejected;
      assert.deepEqual(bridge.sent.map(x => x.op), ['start', 'fill']);
      assert.deepEqual(await session.request('status'), { state: 'idle' });
    });
  }
});

test('malformed, unrelated and oversized bridge responses retire the connection without leaking contents', async t => {
  for (const [name, invalid] of [
    ['malformed', () => 'private-marker\n'],
    ['wrong ID', () => '{"id":"private-marker","ok":true,"data":{}}\n'],
    ['concatenated', request => JSON.stringify({ id: request.id, ok: true, data: {} }) + '\nprivate-marker'],
    ['oversized', () => 'private-marker'.repeat(25000)],
  ]) {
    await t.test(name, async () => {
      const bridge = fakeBridge((request, child) => child.stdout.write(invalid(request)));
      const session = new SharedTabSession(() => bridge);
      await assert.rejects(session.request('start'), error =>
        error.message.includes('Invalid response') && !error.message.includes('private-marker'));
      assert.equal(bridge.sent.length, 1);
      assert.deepEqual(await session.request('status'), { state: 'idle' });
    });
  }
});

test('direct user intent is scoped to a new bridge and cannot upgrade a bound tab', async t => {
  const launches = [];
  const session = new SharedTabSession(yolo => {
    launches.push(yolo);
    return fakeBridge((request, child) => {
      assert.equal(Object.hasOwn(request, 'userIntent'), false);
      reply(child, request, {yolo});
    });
  });
  const server = createSharedTabServer(session);
  const client = new Client(clientInfo);
  const [a,b] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(b);
  await client.connect(a);
  const direct = {userIntent:'use_main_chrome'};
  assert.ok((await call(client,'tab_share',{userIntent:'yes'})).isError);
  assert.ok((await call(client,'tab_share',{...direct,manual:true})).isError);
  assert.ok((await call(client,'tab_click',{...direct,ref:'item'})).isError);
  assert.deepEqual(launches,[]);
  await call(client,'tab_browsers');
  assert.ok((await call(client,'tab_open',{...direct,url:'https://example.com'})).structuredContent.yolo);
  assert.ok((await call(client,'tab_status')).structuredContent.yolo);
  await call(client,'tab_stop');
  assert.equal((await call(client,'tab_share')).structuredContent.yolo,false);
  assert.ok((await call(client,'tab_share',direct)).isError);
  assert.equal((await call(client,'tab_status')).structuredContent.yolo,false);
  assert.deepEqual(launches,[false,true,false]);
});
