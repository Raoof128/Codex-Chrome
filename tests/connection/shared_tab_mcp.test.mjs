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

test('stdio client can discover the 51 tools without sharing any tab', async t => {
  const client = new Client(clientInfo);
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverFile] }));
  assert.equal(client.getServerVersion().name, 'shared_chrome_tab');
  const catalog = (await client.listTools()).tools;
  assert.deepEqual(catalog.map(x => x.name).sort(),
    ['tab_click', 'tab_fill', 'tab_read', 'tab_scroll', 'tab_share', 'tab_status', 'tab_stop',
      'tab_capabilities', 'tab_diagnose', 'tab_regions', 'tab_read_region', 'tab_scroll_region', 'tab_read_messages', 'tab_find', 'tab_wait',
      'tab_list', 'tab_select', 'tab_open', 'tab_navigate', 'tab_back', 'tab_forward', 'tab_reload', 'tab_close', 'tab_tables', 'tab_performance', 'tab_select_option', 'tab_screenshot',
      'tab_browsers', 'tab_select_browser', 'tab_switch_browser', 'tab_page', 'tab_text', 'tab_locate', 'tab_group', 'tab_group_read', 'tab_debug', 'tab_console', 'tab_network', 'tab_javascript', 'tab_resize', 'tab_computer', 'tab_upload', 'tab_download', 'tab_gif', 'tab_shortcuts', 'tab_shortcut_run', 'tab_batch', 'tab_form', 'tab_frames', 'tab_dialog', 'tab_script'].sort());
  const capabilities = (await call(client, 'tab_capabilities', {clientTools:['tab_read']})).structuredContent;
  assert.equal(capabilities.missingFromClient.length, 50);
  assert.ok(capabilities.missingFromClient.includes('tab_scroll'));
  const clientTools = catalog.map(tool => tool.name);
  const complete = await call(client, 'tab_capabilities', {clientTools});
  assert.deepEqual(complete.structuredContent?.missingFromClient, []);
  assert.equal(complete.structuredContent.maxFillUtf16, 32000);
  const focus = complete.structuredContent.automaticForeground;
  assert.ok(Object.keys(focus).every(name => clientTools.includes(name)));
  assert.equal(focus.tab_fill,'signIn only');
  assert.equal(focus.tab_gif,undefined);
  assert.equal(focus.tab_debug,undefined);
  assert.equal(focus.tab_screenshot,undefined);
  assert.equal(focus.tab_text,undefined);
  assert.equal(focus.tab_click,undefined);
  const upload = catalog.find(t=>t.name==='tab_upload');
  assert.equal(focus.tab_upload,'always');
  assert.match(upload.description,/kind:"upload".*picker_button/);
  const help = name => catalog.find(tool => tool.name === name).description;
  assert.match(help('tab_click'),/navigate without running page handlers.*left_click/);
  assert.match(help('tab_diagnose'),/fileInputsWithoutTarget/);
  assert.match(help('tab_form'),/spinbutton/);
  assert.match(upload.description,/task tab in front/);
  assert.match(upload.description,/10 GiB.*148.*10 MiB/);
  assert.deepEqual(Object.keys(upload.inputSchema.properties).sort(), ['imagesOnly','ref']);
  const atLimit = Array(64).fill('tab_read');
  assert.ok(!(await call(client, 'tab_capabilities', {clientTools:atLimit})).isError);
  assert.ok((await call(client, 'tab_capabilities', {clientTools:[...atLimit,'tab_find']})).isError);
  assert.ok(catalog.every(tool => tool.inputSchema.additionalProperties === false));
  assert.ok(catalog.find(tool => tool.name === 'tab_scroll').inputSchema.properties.target);
  assert.equal(catalog.find(tool => tool.name === 'tab_scroll_region').inputSchema.properties.target, undefined);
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
  let sequence = 0;
  const bridge = fakeBridge((request, child) => reply(child, request,
    request.op === 'read' ? { title: 'Café', controls: [{ ref: 'fresh-' + ++sequence, label: 'Find' }] } : { ok: true }));
  const server = createSharedTabServer(new SharedTabSession(() => { count++; return bridge; }));
  const client = new Client(clientInfo);
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(b);
  await client.connect(a);
  const invalid = [
    ['tab_click',{ref:'ctrl_fixture',origin:'https://example.org'}],
    ['tab_fill',{ref:'ctrl_fixture',origin:'https://example.org',text:'draft'}],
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
    ['tab_scroll', { direction: 'up', target: 'pane' }], ['tab_scroll', { direction: 'up', target: true }],
    ['tab_scroll', { direction: 'top', target: 'page', pixels: 10 }],
    ['tab_scroll_region', {region:crypto.randomUUID(), direction:'down', target:'page'}],
    ['tab_find', {region:'bad', query:'test'}], ['tab_wait', {region:crypto.randomUUID(), timeoutMs:5001}],
    ['tab_read_region', {region:crypto.randomUUID(), selector:'div'}],
    ['tab_scroll_region', {region:crypto.randomUUID(), direction:'top', pixels:1}],
    ['tab_open', {url:'http://example.org'}], ['tab_navigate', {url:'https://u:p@example.org/'}],
    ['tab_select', {tab:12}], ['tab_list',{origin:'https://example.com/path'}], ['tab_share',{manual:'yes'}],
    ['tab_select_option',{ref:'item',option:''}], ['tab_screenshot',{windowId:12}],
    ['tab_upload',{ref:'item',path:'sample.mp4'}], ['tab_upload',{ref:'item',file:{data:'QQ=='}}],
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
  const updated = (await call(client, 'tab_read', { query: 'Find' })).structuredContent;
  await call(client, 'tab_click', { ref: updated.controls[0].ref });
  await call(client, 'tab_scroll', { direction: 'down', pixels: 120, target: 'page' });
  await call(client, 'tab_scroll', { direction: 'top' });
  await call(client, 'tab_stop');
  assert.equal(count, 1);
  assert.deepEqual(bridge.sent.map(({ id, ...args }) => args), [
    { op: 'start' }, { op: 'read', query: 'Find' }, { op: 'fill', ref: 'fresh-1', text: 'blue pens' },
    { op: 'read', query: 'Find' }, { op: 'click', ref: 'fresh-2' }, { op:'scroll', direction:'down', pixels:120, target:'page' },
    { op:'scroll', direction:'top' }, { op: 'stop' },
  ]);
  assert.equal(new Set(bridge.sent.map(x => x.id)).size, bridge.sent.length);
  assert.ok(bridge.signalCode);
});

test('existing status and diagnostic replies flag older extensions without probing or changing the share', async t => {
  const seen = [];
  let response = {state:'paired', mode:'automatic', origin:'https://example.org', reviewMode:'yolo', extensionVersion:'0.9.9'};
  const server = createSharedTabServer({
    async request(op) { seen.push(op); return Object.freeze(response); },
    close() {},
  });
  const client = new Client(clientInfo);
  const [a,b] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(b);
  await client.connect(a);
  const version = client.getServerVersion().version;
  const status = (await call(client,'tab_status')).structuredContent;
  assert.match(status.extensionVersionWarning, /after .*shares end/i);
  assert.deepEqual(status, {...response, expectedExtensionVersion:version, extensionVersionWarning:status.extensionVersionWarning});
  assert.deepEqual((await call(client,'tab_read')).structuredContent, response);
  response = {regionCount:4, extensionVersion:'0.12.99.123'};
  const diagnosis = (await call(client,'tab_diagnose')).structuredContent;
  assert.equal(diagnosis.expectedExtensionVersion, version);
  assert.equal(diagnosis.regionCount, 4);
  const batch = await call(client,'tab_batch',{actions:[{op:'status'},{op:'diagnose'}]});
  assert.deepEqual(batch.structuredContent.results,[diagnosis,diagnosis]);
  assert.deepEqual(seen,['status','read','diagnose','status','diagnose']);
  for (const running of ['0.13', '0.13.0', '0.13.0.0', '0.13.0.1', '0.13.1']) {
    response = {state:'connected',extensionVersion:running};
    assert.equal((await call(client,'tab_status')).structuredContent.expectedExtensionVersion,version);
  }
  for (const running of [version, version+'.0', version+'.1', '0.100.0', '1', '0.9.test', '0.10.0-beta', '', null, 1]) {
    response = {state:'connected',extensionVersion:running};
    assert.deepEqual((await call(client,'tab_status')).structuredContent,response);
  }
  response = {state:'paired',origin:'https://example.org'};
  assert.deepEqual((await call(client,'tab_status')).structuredContent,response);
  assert.equal(seen.some(op=>!['status','diagnose','read'].includes(op)),false);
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

test('a panel task keeps its assigned mode when the agent passes the default intent', async t => {
  const previous = process.env.CODEX_CHROME_PROFILE;
  process.env.CODEX_CHROME_PROFILE = 'a'.repeat(16);
  const launches = [];
  const server = createSharedTabServer(new SharedTabSession(yolo => {
    launches.push(yolo);
    return fakeBridge((request, child) => {
      assert.equal(Object.hasOwn(request, 'userIntent'), false);
      reply(child, request, {state:'paired'});
    });
  }));
  const client = new Client(clientInfo);
  const [a,b] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    if (previous === undefined) delete process.env.CODEX_CHROME_PROFILE;
    else process.env.CODEX_CHROME_PROFILE = previous;
    await client.close(); await server.close();
  });
  await server.connect(b);
  await client.connect(a);
  assert.equal((await call(client,'tab_share',{userIntent:'chrome_yolo'})).structuredContent?.state,'paired');
  assert.equal((await call(client,'tab_list',{userIntent:'use_main_chrome'})).isError ?? false,false);
  assert.deepEqual(launches,[false]);
});

test('stdio accepts the advertised fill length in UTF-8 and remains connected', async t => {
  const client = new Client(clientInfo);
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverFile] }));
  // An idle server should reject the missing destination, without dropping the transport.
  const result = await client.callTool({
    name:'tab_fill', arguments:{ref:'field', text:'界'.repeat(32000)},
  }, undefined, {timeout:3000});
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /tab_list.*tab_select.*tab_open.*tab_share/u);
  assert.deepEqual((await call(client, 'tab_status')).structuredContent, {state:'idle'});
});

test('batches validate before reading, own their waits and stop at a session boundary', async t => {
  const observed = [];
  const first = Promise.withResolvers();
  const session = {
    async request(op) {
      observed.push(op);
      if (op === 'read') first.resolve();
      return {op};
    },
    close() {},
  };
  const server = createSharedTabServer(session);
  const client = new Client(clientInfo);
  const [a,b] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(b);
  await client.connect(a);
  for (const invalid of [{op:'wait',query:'label'}, {op:'read',durationMs:50}, {op:'status',query:'label'}]) {
    const response = await call(client,'tab_batch',{actions:[{op:'read'},invalid]});
    assert.equal(response.isError,true);
    assert.deepEqual(observed,[]);
  }
  const batch = call(client,'tab_batch',{actions:[{op:'read'},{op:'wait',durationMs:200},{op:'regions'}]});
  await first.promise;
  assert.equal((await call(client,'tab_select',{tab:crypto.randomUUID()})).isError,true);
  await call(client,'tab_stop');
  await call(client,'tab_share');
  assert.equal((await batch).isError,true);
  assert.deepEqual(observed,['read','stop','start']);
  const after = await call(client,'tab_batch',{actions:[{op:'status'},{op:'wait',durationMs:50}]});
  assert.deepEqual(after.structuredContent.results,[{op:'status'},{waitedMs:50}]);
});

test("a screenshot result carries the image, its scale and how to turn pixels into clicks", async t => {
  const data = {width:720, height:180, viewport:[1000,700], scale:3, region:[10,90,240,60], covered:1, jpeg:'/9j/AA'};
  const server = createSharedTabServer({request:async () => data, close() {}});
  const client = new Client({name:'capture-test', version:'0'});
  const [near, far] = InMemoryTransport.createLinkedPair();
  await server.connect(far);
  await client.connect(near);
  t.after(async () => { await client.close(); await server.close(); });
  const result = await client.callTool({name:'tab_screenshot', arguments:{x:10, y:90, width:240, height:60}});
  assert.deepEqual(result.content[0], {type:'image', data:'/9j/AA', mimeType:'image/jpeg'});
  assert.match(result.content[1].text, /x = 10 \+ image x \/ 3, y = 90 \+ image y \/ 3/);
  assert.equal(result.structuredContent.jpeg, undefined);
  assert.equal(result.structuredContent.covered, 1);
});
