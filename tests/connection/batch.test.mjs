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

test('one MCP call groups options and returns fresh controls and a screenshot', async t => {
  const session = fake(op => ({
    screenshot:{jpeg:jpeg()},
    form:{status:'filled',done:3},
    read:{controls:[{ref:'btn-new',label:'Preview'}]},
    click:{status:'dispatched'},
  })[op]);
  const call = await connect(t,session);
  const fields = [{ref:'hour1',spin:14},{ref:'minute1',spin:0},{ref:'share2',checked:false}];
  const result = await call.tool('tab_form',{fields,after:'both'});
  assert.ok(!result.isError,result.content[0].text);
  assert.deepEqual(session.seen.map(([op])=>op),['form','read','screenshot']);
  assert.deepEqual(session.seen[0][1],{fields});
  assert.equal(result.content.filter(item=>item.type==='image').length,1);
  const [applied,updated]=result.content.filter(item=>item.type==='text')
    .map(item=>JSON.parse(item.text).result);
  assert.equal(applied.done,3);
  assert.equal(updated.controls[0].ref,'btn-new');
  const reply = await call.tool('tab_click',{ref:updated.controls[0].ref,after:'read'});
  assert.ok(!reply.isError);
  assert.deepEqual(session.seen.slice(3).map(([op])=>op),['click','read']);
  for (const spin of [-1,60,1.2,true,'14']) {
    const invalid = await call.tool('tab_form',{fields:[{ref:'hour1',spin}]});
    assert.equal(invalid.isError,true);
  }
  assert.equal(session.seen.length,5);
});

test('a failed follow-up read preserves the action receipt and never repeats it', async t => {
  const session = fake(op => {if(op === 'read') throw Error('Page moved');return {status:'dispatched'};});
  const call = await connect(t,session);
  const answer = report(await call.tool('tab_click',{ref:'btn1',after:'read'}));
  assert.equal(answer.results[0].status,'dispatched');
  assert.equal(answer.failed.step,2);
  assert.deepEqual(session.seen.map(([op])=>op),['click','read']);
});

test('an incomplete form permits verification and stops before any later change', async t => {
  const session = fake(op=>op==='form'?{status:'incomplete'}:{op});
  const call = await connect(t,session);
  const result = report(await call([
    {op:'form',fields:[{ref:'hour1',spin:14}]},{op:'read'},
    {op:'computer',action:'left_click',x:60,y:20}
  ]));
  assert.match(result.stopped,/incomplete/);
  assert.deepEqual(session.seen.map(([op])=>op),['form','read']);
  assert.equal(result.notRun[0].step,3);
});

const site = 'https://fixture.example';
const tab = 'c02b8253-eb8d-487a-8343-568029360e8c';
const candidate = {tab,origin:site,selected:false};
const paired = {state:'paired',mode:'automatic',origin:site};
const single = {state:'connected',mode:'automatic',tabs:[candidate],truncated:false};
test('one call lists, selects the sole eligible tab and verifies origin before reading',async t=>{
  const session = fake(op => ({list:single,select:paired,read:{origin:site,controls:[{ref:'button'}]}})[op]);
  const call = await connect(t,session);
  const reply = await call.tool('tab_list',{origin:site,userIntent:'chrome_yolo',ifSingle:'read'});
  assert.ok(!reply.isError,reply.content[0].text);
  assert.deepEqual(session.seen,[['list',{origin:site,userIntent:'chrome_yolo'}],['select',{tab}],['read',{}]]);
  assert.equal(report(reply).origin,site);
  assert.equal(report(reply).view.controls[0].ref,'button');
  assert.equal(report(reply).tabs[0].selected,true);
});
test('partial, ambiguous, frozen and mismatched listings never trigger a selection',async t=>{
  for(const listing of [{...single,truncated:true},{...single,tabs:[]},{...single,tabs:[candidate,candidate]},
      {...single,tabs:[{...candidate,frozen:true}]},{...single,tabs:[{...candidate,origin:'https://other.example'}]}]){
    const session=fake(()=>listing);
    const call=await connect(t,session);
    assert.deepEqual(report(await call.tool('tab_list',{origin:site,ifSingle:'read'})),listing);
    assert.equal(session.seen.length,1);
  }
  const session=fake();
  const call=await connect(t,session);
  for(const [name,args] of [['tab_list',{ifSingle:'read'}],['tab_select',{tab,after:'read'}],
      ['tab_fill',{ref:'t',signIn:'chrome',origin:site,after:'read'}]]){
    assert.equal((await call.tool(name,args)).isError,true);
  }
  assert.equal(session.seen.length,0);
});
test('a changed origin blocks reading and a failed read preserves the opened tab receipt',async t=>{
  const session=fake(op=>{
    if(op==='select')return {...paired,origin:'https://other.example'};
    if(op==='open')return paired;
    throw Error('No page yet');
  });
  const call=await connect(t,session);
  const wrong=report(await call.tool('tab_select',{tab,expectOrigin:site,after:'read'}));
  assert.ok(wrong.viewError && !wrong.view);
  const failed=report(await call.tool('tab_open',{url:site+'/example',after:'regions'}));
  assert.equal(failed.origin,site);
  assert.match(failed.viewError,/No page yet/);
  assert.deepEqual(session.seen.map(([op])=>op),['select','open','regions']);
});
test('a draft gets controls in the same call, a bounded wait repeats only the requested observation',async t=>{
  let reads=0;
  const session=fake(op=>{
    if (op!=='read') return {status:'dispatched'};
    reads++;
    return {origin:site,text:'',controls:reads===2?[]:[{ref:'field'+reads,label:reads===1?'Draft':'Complete'}]};
  });
  const call=await connect(t,session);
  const result=report(await call.tool('tab_fill',{ref:'draft',text:'Notes',after:'read'}));
  assert.equal(result.results[0].status,'dispatched');
  const complete=report(await call.tool('tab_read',{query:'Complete',timeoutMs:2000}));
  assert.equal(result.results[1].controls[0].ref,'field1');
  assert.deepEqual(complete.controls,[{ref:'field3',label:'Complete'}]);
  assert.equal(complete.timedOut,false);
  assert.deepEqual(session.seen.map(([op])=>op),['fill','read','read','read']);
});
test('bounded read returns the latest snapshot on timeout and tab_stop aborts a pending wait',async t=>{
  const started=Promise.withResolvers();
  let waiting=false;
  const session=fake(op=>{
    if(waiting && op==='read') started.resolve();
    return {origin:site,text:'',controls:[],op};
  });
  const call=await connect(t,session);
  assert.equal((await call.tool('tab_read',{timeoutMs:300})).isError,true);
  const timed=report(await call.tool('tab_read',{query:'Later',timeoutMs:250}));
  assert.equal(timed.timedOut,true);
  assert.equal(timed.origin,site);
  waiting=true;
  const pending=call.tool('tab_read',{query:'Later',timeoutMs:5000});
  await started.promise;
  await call.tool('tab_stop',{});
  assert.equal((await pending).isError,true);
  assert.equal(session.seen.at(-1)[0],'stop');
});
test('form byte limits account for encoded UTF-8 before any step, even in a batch',async t=>{
  const session=fake();
  const call=await connect(t,session);
  for(const letter of ['a','界','"']){
    const fields=Array.from({length:25},(_,i)=>({ref:'x'+i,text:letter.repeat(8000)}));
    assert.equal((await call.tool('tab_form',{fields})).isError,true);
    const invalid=await call([{op:'click',ref:'once'},{op:'form',fields}]);
    assert.ok(invalid.isError);
    assert.match(invalid.content[0].text,/size|byte|large/i);
  }
  assert.equal(session.seen.length,0);
});
test('a missing or changed read origin never returns the view or repeats an open',async t=>{
  for(const origin of [undefined, 'https://redirect.example']){
    const session=fake(op=>op==='open'?paired:{origin,text:'unverified'});
    const call=await connect(t,session);
    const answer=report(await call.tool('tab_open',{url:site,after:'read'}));
    assert.ok(!answer.view);
    assert.match(answer.viewError,/origin/);
    assert.deepEqual(session.seen.map(([op])=>op),['open','read']);
  }
});
test('ifSingle reuses an active target and leaves other active tasks alone',async t=>{
  for (const selected of [true,false]){
    const prior={...paired,tabs:[{...candidate,selected}],truncated:false};
    const session=fake(op=>op==='list'?prior:{regions:[]});
    const call=await connect(t,session);
    const reply=report(await call.tool('tab_list',{origin:site,ifSingle:'regions'}));
    assert.equal(!!reply.view,selected);
    assert.deepEqual(session.seen.map(([op])=>op),selected?['list','regions']:['list']);
  }
});

test('one action can watch a label without sending a second write or changing the first request',async t=>{
  const session=fake(op=>op==='read'
    ? {origin:site,controlState:'ready',controls:[{label:'Minutes',ref:'new'}]}
    : {status:'dispatched'});
  const call=await connect(t,session);
  const result=report(await call.tool('tab_click',{ref:'open',waitFor:'Minutes',timeoutMs:750}));
  assert.equal(result.results[0].status,'dispatched');
  assert.equal(result.results[1].controls[0].ref,'new');
  assert.deepEqual(session.seen,[['click',{ref:'open'}],['read',{query:'Minutes',timeoutMs:750}]]);
});
test('invalid waits are rejected before acting, including sign-in and screenshot-only use',async t=>{
  const session=fake();
  const call=await connect(t,session);
  for (const opts of [{waitFor:' '},{waitFor:'X',timeoutMs:249},{waitFor:'X',timeoutMs:5001},
    {timeoutMs:700},{waitFor:'X',after:'screenshot'},{waitFor:'X',timeoutMs:250.1}])
    assert.ok((await call.tool('tab_click',{ref:'open',...opts})).isError);
  assert.ok((await call.tool('tab_fill',{origin:site,signIn:'chrome',ref:'open',waitFor:'Login'})).isError);
  assert.equal(session.seen.length,0);
});
test('a wait on an old worker preserves the receipt and never replays the action',async t=>{
  const session=fake(op=>{
    if(op==='read') throw Error('Unsupported shared-tab request.');
    return {status:'dispatched'};
  });
  const call=await connect(t,session);
  const receipt=report(await call.tool('tab_click',{ref:'open',waitFor:'Settings',after:'both'}));
  assert.equal(receipt.results[0].status,'dispatched');
  assert.equal(receipt.failed.step,2);
  assert.deepEqual(session.seen.map(([op])=>op),['click','read']);
});
test('the pointer wait returns a visual confirmation and sends no wait parameters to input',async t=>{
  const session=fake(op=>({
    pixel:{status:'dispatched'},
    read:{controlState:'ready',origin:site,controls:[{ref:'next',label:'Schedule'}]},
    screenshot:{jpeg:jpeg()},
  })[op]);
  const call=await connect(t,session);
  const point={action:'left_click',x:20,y:25};
  const result=await call.tool('tab_computer',{...point,screenshot:true,waitFor:'Schedule'});
  assert.ok(!result.isError,result.content[0].text);
  assert.deepEqual(session.seen,[['pixel',point],['read',{query:'Schedule',timeoutMs:2000}],['screenshot',{}]]);
  assert.equal(result.content.filter(item=>item.type==='image').length,1);
  assert.equal(JSON.parse(result.content[1].text).result.controlState,'ready');
  const invalid=await call.tool('tab_computer',{...point,timeoutMs:500});
  assert.ok(invalid.isError);
  assert.equal(session.seen.length,3);
});
test('a stop during the control observation cancels the screenshot and keeps the action receipt',async t=>{
  const active=Promise.withResolvers();
  const session=fake((op,args,signal)=>{
    if(op!=='read') return {status:'dispatched'};
    return new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      active.resolve();
    });
  });
  const call=await connect(t,session);
  const pending=call.tool('tab_click',{ref:'open',waitFor:'Hours',after:'both'});
  await active.promise;
  await call.tool('tab_stop',{});
  const receipt=report(await pending);
  assert.equal(receipt.results[0].status,'dispatched');
  assert.equal(receipt.failed.step,2);
  assert.deepEqual(session.seen.map(([op])=>op),['click','read','stop']);
});
test('a control wait declared within a batch rejects the whole plan before an earlier write',async t=>{
  const session=fake();
  const call=await connect(t,session);
  const reply=await call([{op:'click',ref:'once'},{op:'click',ref:'next',waitFor:'Label'}]);
  assert.ok(reply.isError);
  assert.equal(session.seen.length,0);
});

const controlId = i => 'ctrl_00000000-0000-4000-8000-' + String(i).padStart(12,'0');
const known = {expectOrigin:site,settings:[
  {label:'Hours',spin:14},{label:'Share',checked:false},{label:'Audience',option:'Friends'}
]};
const current = {state:'paired',mode:'automatic',origin:site,extensionVersion:'0.15.4'};
const settingsView = () => ({origin:site,truncated:false,controls:[
  {label:'Hours',kind:'field',role:'spinbutton',ref:controlId(1)},
  {label:'Share',kind:'checkbox',checked:true,ref:controlId(2)},
  {label:'Audience',kind:'select',options:['Friends','All'],ref:controlId(3)}
]});
test('known settings use one fresh view then one normal form with only validated refs',async t=>{
  const session=fake(op=>op==='status'?current:op==='read'?settingsView():{status:'filled',done:3},false);
  const call=await connect(t,session);
  assert.equal(report(await call.tool('tab_form',known)).status,'filled');
  assert.deepEqual(session.seen,[['status',{}],['read',{}],['form',{fields:[
    {ref:controlId(1),spin:14},{ref:controlId(2),checked:false},{ref:controlId(3),option:'Friends'}
  ]}]]);
  const result=report(await call.tool('tab_form',{...known,after:'read'}));
  assert.equal(result.results[0].status,'filled');
  assert.deepEqual(session.seen.slice(3).map(([op])=>op),['status','read','form','read']);
});
test('named settings never accept free text, refs, overlong labels, mode changes or nested batches',async t=>{
  const session=fake(),call=await connect(t,session);
  for(const invalid of [
    {},{...known,expectOrigin:undefined},{...known,expectOrigin:site+'/path'},{...known,userIntent:'chrome_yolo'},
    {...known,fields:[{ref:'r',checked:false}]},{...known,settings:[]},
    ...[[{label:'Title',text:'Hello'}],[{label:'Share',checked:true,spin:5}],
      [{label:' ',checked:true}],[{label:'A'.repeat(140),checked:true}],[{label:'A',spin:60}],
      [{label:'Share',checked:true},{label:'share',checked:false}],
      Array.from({length:26},(_,i)=>({label:'Item '+i,checked:true}))]
      .map(settings=>({expectOrigin:site,settings}))
  ]) assert.equal((await call.tool('tab_form',invalid)).isError,true);
  assert.equal((await call([{op:'form',...known}])).isError,true);
  assert.deepEqual(session.seen,[]);
});
test('named settings require an existing paired automatic target and full unambiguous site view',async t=>{
  let status,view;
  const session=fake(op=>op==='status'?status:view),call=await connect(t,session);
  for(const bad of [{state:'connected'},{mode:'manual'},{origin:'https://other.example'},{dialog:true}]) {
    status={...current,...bad};
    assert.equal((await call.tool('tab_form',known)).isError,true);
  }
  assert.deepEqual(session.seen.map(([op])=>op),Array(4).fill('status'));
  status=current;
  for(const mutate of [
    v=>v.origin='https://other.example',v=>v.signIn={},v=>v.truncated=true,v=>delete v.truncated,
    v=>v.controls[0].inferredLabel=true,v=>v.controls[1].submitsTo='https://other.example',
    v=>v.controls.push({...v.controls[1],label:'SHARE',ref:controlId(5)}),
    v=>v.unavailable=[{label:'Share',reason:'disabled'}],v=>v.controls[0].label='Hours left',
    v=>v.controls[0].ref=controlId(2),v=>v.controls[1].kind='link',v=>v.controls[1].checked='mixed',
    v=>v.controls[2].options.push('Friends'),v=>v.controls[2].optionCount=151,
    v=>v.controls[2].options=[],v=>v.controls[0].role='textbox',v=>v.controls.pop(),
    v=>v.controls[1].disabled=true,v=>v.controls[1].ref='invalid'
  ]) {
    view=settingsView(); mutate(view);
    const result=await call.tool('tab_form',known);
    assert.equal(result.isError,true,String(mutate));
    assert.doesNotMatch(result.content[0].text,/other[.]example/);
  }
  assert.ok(!session.seen.some(([op])=>op==='form'));
});
test('settings hold the session until observation and do not replay uncertain writes',async t=>{
  const start=Promise.withResolvers(),release=Promise.withResolvers();
  const session=fake(async op=>{
    if(op==='status') return current;
    if(op==='read') { start.resolve();await release.promise;return settingsView(); }
    if(op==='form') throw Error('Write outcome unknown');
    return {state:'idle'};
  });
  const call=await connect(t,session);
  const pending=call.tool('tab_form',known);
  await start.promise;
  assert.equal((await call.tool('tab_read',{})).isError,true);
  await call.tool('tab_stop',{});
  release.resolve();
  assert.equal((await pending).isError,true);
  assert.deepEqual(session.seen.map(([op])=>op),['status','read','stop']);
  assert.equal((await call.tool('tab_form',known)).isError,true);
  assert.equal(session.seen.filter(([op])=>op==='form').length,1);
});
test('only a compatible automatic session gets the native literal wait',async t=>{
  let status=current;
  const session=fake((op,args)=>op==='read'?{text:'Ready',origin:site,...(args.literalWait?{timedOut:false}:{})}:status);
  const call=await connect(t,session);
  for(const [extensionVersion,timeoutMs,enabled] of [['0.15.4',5000,true],['0.15.4',5001,false],['0.15.3',500,false],[undefined,500,false]]) {
    status={...current,extensionVersion};
    await call.tool('tab_status',{});
    const data=report(await call.tool('tab_read',{query:'Ready',timeoutMs}));
    assert.equal(data.timedOut,false);
    assert.deepEqual(session.seen.at(-1),['read',enabled?{query:'Ready',timeoutMs,literalWait:true}:{query:'Ready'}]);
  }
});
test('settings refuse older workers and keep the review budget after inspecting the view',async t=>{
  const older=fake(()=>({...current,extensionVersion:'0.15.3'}));
  const old=await connect(t,older);
  assert.equal((await old.tool('tab_form',known)).isError,true);
  assert.deepEqual(older.seen,[['status',{}]]);
  const session=fake(op=>op==='status'?current:settingsView(),false);
  const short=await connect(t,session,{budgetMs:5000});
  for(const args of [known,{...known,after:'both'}])
    assert.equal((await short.tool('tab_form',args)).isError,true);
  assert.ok(!session.seen.some(([op])=>op==='form'));
});
