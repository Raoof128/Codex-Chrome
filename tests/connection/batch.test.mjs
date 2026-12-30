import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { Client } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { InMemoryTransport } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js';
import { createSharedTabServer, SharedTabSession } from '../../spikes/connection/shared_tab_mcp.mjs';

const jpeg = (size = 100) => '/9j/' + 'A'.repeat(size - size % 4);

async function connect(t, session, options) {
  const server = createSharedTabServer(session, options);
  const client = new Client({ name: 'batch-check', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(b);
  await client.connect(a);
  const call = (actions, extra) => client.callTool({ name: 'tab_batch', arguments: { actions } }, undefined, extra);
  return Object.assign(call, { tool: (name, args) => client.callTool({ name, arguments: args }) });
}

function fake(answer = op => ({ op }), requestedYolo = true) {
  const seen = [];
  return { seen, requestedYolo, close() {}, async request(op, params, signal) {
    seen.push([op, params]);
    return answer(op, params, signal, seen.length);
  } };
}

const report = reply => reply.structuredContent ?? JSON.parse(reply.content.at(-1).text);

test('actions run in order with the same requests as their single tools', async t => {
  const session = fake();
  const batch = await connect(t, session);
  const reply = await batch([
    { op: 'fill', ref: 'a1', text: 'one\r\ntwo' },
    { op: 'select_option', ref: 'a2', option: 'Large' },
    { op: 'form', fields: [{ ref: 'a3', checked: true }] },
    { op: 'computer', action: 'left_click', ref: 'a4' },
    { op: 'computer', action: 'key', key: 'cmd+a' },
    { op: 'click', ref: 'a5' },
    { op: 'dialog', action: 'status' },
    { op: 'wait', durationMs: 50 },
    { op: 'scroll', direction: 'down' },
  ]);
  assert.ok(!reply.isError, reply.content[0].text);
  assert.deepEqual(session.seen, [
    ['fill', { ref: 'a1', text: 'one\ntwo' }],
    ['select_option', { ref: 'a2', option: 'Large' }],
    ['form', { fields: [{ ref: 'a3', checked: true }] }],
    ['computer', { action: 'left_click', ref: 'a4' }],
    ['pixel', { action: 'key', keys: 'cmd+a' }],
    ['click', { ref: 'a5' }],
    ['dialog', { action: 'status' }],
    ['scroll', { direction: 'down' }],
  ]);
  assert.equal(report(reply).results.length, 9);
});

test('a batch of twelve forms fits the server input limit', async t => {
  const session = fake();
  const batch = await connect(t, session);
  const fields = Array.from({ length: 25 }, (_, i) => ({ ref: 'f' + i, text: 'x' }));
  const reply = await batch(Array(12).fill({ op: 'form', fields }));
  assert.ok(!reply.isError, reply.content[0].text);
  assert.equal(session.seen.length, 12);
});

test('an invalid or excluded step means nothing runs', async t => {
  const session = fake();
  const batch = await connect(t, session);
  const excluded = ['script', 'upload', 'download', 'close', 'stop', 'share', 'open', 'select', 'list', 'browsers',
    'select_browser', 'switch_browser', 'gif', 'resize', 'javascript', 'shortcut_run', 'batch'];
  for (const op of excluded)
    assert.equal((await batch([{ op: 'click', ref: 'a' }, { op }])).isError, true, op);
  for (const bad of [{ op: 'click' }, { op: 'click', ref: 'a', js: 'x' }, { op: 'click', ref: 'a b' },
    { op: 'navigate', url: 'http://example.org' }, { op: 'computer', action: 'drag', x: 1, y: 1 },
    { op: 'fill', ref: 'a' }, { op: 'read', limit: 5 }, { op: 'click', ref: 'a', userIntent: 'chrome_yolo' }])
    assert.equal((await batch([{ op: 'click', ref: 'ok' }, bad])).isError, true, JSON.stringify(bad));
  assert.equal((await batch(Array(13).fill({ op: 'status' }))).isError, true);
  assert.equal((await batch(Array(4).fill({ op: 'screenshot' }))).isError, true);
  assert.deepEqual(session.seen, []);
});

test('the first error stops the batch and names what ran, what failed and what did not', async t => {
  const session = fake((op, params) => {
    if (params.ref === 'bad') throw new Error('Outcome unknown. Check the page.');
    return { done: params.ref };
  });
  const batch = await connect(t, session);
  const reply = await batch([{ op: 'click', ref: 'first' }, { op: 'click', ref: 'bad' }, { op: 'click', ref: 'never' }, { op: 'status' }]);
  assert.equal(reply.isError, true);
  assert.deepEqual(report(reply), {
    results: [{ done: 'first' }],
    failed: { step: 2, op: 'click', error: 'Outcome unknown. Check the page.' },
    notRun: [{ step: 3, op: 'click' }, { step: 4, op: 'status' }],
  });
  assert.equal(session.seen.length, 2);
});

test('refs cannot follow a step that replaces them, and coordinates need a look after navigation', async t => {
  const session = fake(op => op === 'screenshot' ? { width: 10, height: 10, jpeg: jpeg() } : { op });
  const batch = await connect(t, session);
  const url = 'https://example.org/next';
  for (const first of [{ op: 'navigate', url }, { op: 'back' }, { op: 'forward' }, { op: 'reload' },
    { op: 'read' }, { op: 'locate', query: 'Buy' }, { op: 'scroll', direction: 'down' }]) {
    for (const later of [{ op: 'click', ref: 'old' }, { op: 'form', fields: [{ ref: 'old', checked: true }] },
      { op: 'computer', action: 'hover', ref: 'old' }]) {
      const reply = await batch([first, later]);
      assert.equal(reply.isError, true);
      assert.match(reply.content[0].text, /replaces refs.*No step ran/);
    }
  }
  for (const later of [{ op: 'computer', action: 'left_click', x: 5, y: 5 }, { op: 'computer', action: 'type', text: 'hi' }]) {
    const reply = await batch([{ op: 'navigate', url }, { op: 'wait' }, later]);
    assert.match(reply.content[0].text, /screenshot step.*No step ran/);
  }
  assert.deepEqual(session.seen, []);
  assert.ok(!(await batch([{ op: 'click', ref: 'a' }, { op: 'navigate', url }, { op: 'screenshot' },
    { op: 'computer', action: 'left_click', x: 5, y: 5 }])).isError);
  assert.deepEqual(session.seen.map(([op]) => op), ['click', 'navigate', 'screenshot', 'pixel']);
});

test('screenshots arrive as images between their steps', async t => {
  let shots = 0;
  const session = fake(op => op === 'screenshot' ? { width: 8, height: 6, jpeg: jpeg(100 * ++shots) } : { op });
  const batch = await connect(t, session);
  const reply = await batch([{ op: 'screenshot' }, { op: 'click', ref: 'a' }, { op: 'screenshot' }]);
  assert.deepEqual(reply.content.map(part => part.type), ['text', 'image', 'text', 'text', 'image']);
  assert.equal(reply.content[4].data, jpeg(200));
  assert.deepEqual(JSON.parse(reply.content[0].text), { step: 1, op: 'screenshot', result: { width: 8, height: 6 } });
  assert.equal(reply.structuredContent, undefined);
});

test('later images and then large results are dropped to stay within the reply limit', async t => {
  const session = fake(op => op === 'screenshot' ? { width: 8, height: 6, jpeg: jpeg(119000) } : { text: 'é'.repeat(60000) });
  const batch = await connect(t, session);
  const size = reply => Buffer.byteLength(JSON.stringify(reply));
  const pictures = await batch([{ op: 'screenshot' }, { op: 'screenshot' }, { op: 'screenshot' }, { op: 'click', ref: 'a' }]);
  assert.ok(!pictures.isError);
  assert.ok(size(pictures) <= 256 * 1024);
  assert.equal(pictures.content.filter(part => part.type === 'image').length, 1);
  assert.equal(pictures.content[1].type, 'image');
  assert.match(pictures.content.map(part => part.text ?? '').join(''), /Left out/);
  const words = await batch(Array(6).fill({ op: 'text' }));
  assert.ok(!words.isError);
  assert.ok(size(words) <= 256 * 1024);
  assert.equal(words.structuredContent.results.length, 6);
  assert.ok(words.structuredContent.results.some(result => result.omitted));
});

test('outside YOLO a step that may wait for the user is not started without time for it', async t => {
  for (const [yolo, ran] of [[false, 1], [true, 2]]) {
    const session = fake(op => ({ op }), yolo);
    const batch = await connect(t, session, { budgetMs: 40000 });
    const reply = await batch([{ op: 'click', ref: 'a' }, { op: 'click', ref: 'b' }]);
    assert.equal(session.seen.length, ran);
    assert.equal(!!reply.isError, !yolo);
    if (!yolo) assert.deepEqual(report(reply).notRun, [{ step: 2, op: 'click' }]);
  }
});

test('a cancelled call stops before the next step', async t => {
  const controller = new AbortController();
  const session = fake(() => { controller.abort(); return new Promise(resolve => setTimeout(resolve, 30, {})); });
  const batch = await connect(t, session);
  await assert.rejects(batch([{ op: 'click', ref: 'a' }, { op: 'click', ref: 'b' }], { signal: controller.signal }));
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(session.seen.length, 1);
});

test('losing the bridge during an action reports an unknown outcome and runs no more', async t => {
  const sent = [];
  const child = new EventEmitter();
  Object.assign(child, { stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null, signalCode: null });
  child.kill = signal => { child.signalCode = signal; queueMicrotask(() => child.emit('close')); return true; };
  child.stdin.on('data', bytes => {
    const request = JSON.parse(bytes);
    sent.push(request.op);
    if (request.op === 'start') child.stdout.write(JSON.stringify({ id: request.id, ok: true, data: {} }) + '\n');
    else child.emit('close');
  });
  const session = new SharedTabSession(() => child);
  await session.request('start');
  const batch = await connect(t, session);
  const reply = await batch([{ op: 'computer', action: 'left_click', x: 1, y: 1 }, { op: 'click', ref: 'b' }]);
  assert.equal(reply.isError, true);
  assert.match(report(reply).failed.error, /may have happened/);
  assert.deepEqual(report(reply).notRun, [{ step: 2, op: 'click' }]);
  assert.deepEqual(sent, ['start', 'pixel']);
});

test('a final screenshot follows the last step and never turns finished steps into an error', async t => {
  const actions = [{ op: 'click', ref: 'a' }];
  const session = fake(op => op === 'screenshot' ? { width: 8, height: 6, jpeg: jpeg() } : { op });
  const batch = await connect(t, session);
  const reply = await batch.tool('tab_batch', { actions, finalScreenshot: true });
  assert.ok(!reply.isError);
  assert.deepEqual(session.seen, [['click', { ref: 'a' }], ['screenshot', {}]]);
  assert.deepEqual(reply.content.map(part => part.type), ['text', 'text', 'image']);
  assert.deepEqual(JSON.parse(reply.content[1].text), { step: 'final', op: 'screenshot', result: { width: 8, height: 6 } });

  // It counts towards the cap, and a closing full view is not taken twice.
  const shots = Array(3).fill({ op: 'screenshot' });
  assert.match((await batch.tool('tab_batch', { actions: [...shots, ...actions], finalScreenshot: true })).content[0].text, /No step ran/);
  session.seen.length = 0;
  await batch.tool('tab_batch', { actions: shots, finalScreenshot: true });
  assert.equal(session.seen.length, 3);

  const blocked = fake(op => { if (op === 'screenshot') throw new Error('Capture refused.'); return { op }; });
  const failing = await connect(t, blocked);
  const kept = await failing.tool('tab_batch', { actions, finalScreenshot: true });
  assert.ok(!kept.isError);
  assert.deepEqual(kept.structuredContent.results[0], { op: 'click' });
  assert.match(kept.structuredContent.results[1].screenshot, /do not repeat them\. Capture refused\./);
});

test('the final image outlives earlier ones when a reply is too large', async t => {
  let shots = 0;
  const session = fake(op => op === 'screenshot' ? { shot: ++shots, jpeg: jpeg(119000) } : { op });
  const batch = await connect(t, session);
  const reply = await batch.tool('tab_batch', { finalScreenshot: true,
    actions: [{ op: 'screenshot' }, { op: 'screenshot' }, { op: 'click', ref: 'a' }] });
  assert.ok(Buffer.byteLength(JSON.stringify(reply)) <= 256 * 1024);
  assert.equal(reply.content.at(-1).type, 'image');
  assert.equal(JSON.parse(reply.content.at(-2).text).step, 'final');
});

test('a pointer action can return the page after it, but not inside a batch', async t => {
  const session = fake(op => op === 'screenshot' ? { width: 8, height: 6, jpeg: jpeg() } : { op });
  const batch = await connect(t, session);
  const point = { action: 'left_click', x: 5, y: 6 };
  const reply = await batch.tool('tab_computer', { ...point, screenshot: true });
  assert.ok(!reply.isError);
  assert.equal(reply.content.at(-1).type, 'image');
  assert.deepEqual(session.seen, [['pixel', point], ['screenshot', {}]]);
  session.seen.length = 0;
  await batch.tool('tab_computer', { ...point, screenshot: false });
  assert.deepEqual(session.seen, [['pixel', point]]);
  assert.match((await batch([{ op: 'computer', ...point, screenshot: true }])).content[0].text, /finalScreenshot.*No step ran/);
});

test('tab_stop passes closeTabs only when it was given', async t => {
  const session = fake(() => ({ state: 'idle' }));
  const batch = await connect(t, session);
  await batch.tool('tab_stop', {});
  await batch.tool('tab_stop', { closeTabs: true });
  assert.deepEqual(session.seen, [['stop', {}], ['stop', { closeTabs: true }]]);
  assert.ok((await batch.tool('tab_stop', { closeTabs: 'yes' })).isError);
});
