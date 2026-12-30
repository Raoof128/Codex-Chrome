import assert from "node:assert/strict";
import {setImmediate as turn} from "node:timers/promises";
import test from "node:test";

function event() {
  const listeners = [];
  return {addListener: fn => listeners.push(fn), emit: (...args) => listeners.map(fn => fn(...args))};
}

// Two automatic chats on two tabs, driven through the real worker.
async function worker(t) {
  const tabs = new Map([
    [1, {id:1,windowId:5,active:true,url:"https://shop.example/private/path?q=secret",title:"private title",status:"complete"}],
    [2, {id:2,windowId:6,active:false,url:"https://docs.example/draft",title:"another title",status:"complete"}],
  ]);
  const port = {onMessage:event(), onDisconnect:event(), sent:[], postMessage(m){ this.sent.push(m); }, disconnect(){}};
  const background = {onMessage:event(), onDisconnect:event(), postMessage(){}, disconnect(){}};
  const prefix = "chrome-extension://napjlmnohemcckhlcdjamdppcpheajaa/";
  const updates = [], onMessage = event();
  let opens = 0, active = 1, minimized = false;
  const chrome = {
    commands:{onCommand:event()},
    alarms:{onAlarm:event(),clear:async()=>{},create:async()=>{}},
    runtime:{id:"napjlmnohemcckhlcdjamdppcpheajaa",getURL:f=>prefix+f,onMessage,sendMessage:async()=>{},
      onStartup:event(),onInstalled:event(),connectNative:()=>opens++ === 0 ? background : port},
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{},openPopup:async()=>{}},
    permissions:{onAdded:event(),onRemoved:event(),contains:async()=>true},
    tabs:{query:async()=>[tabs.get(active)],get:async id=>tabs.get(id),onUpdated:event(),onActivated:event(),
      onReplaced:event(),onRemoved:event(),onDetached:event(),
      update:async(id,change)=>{ updates.push(["tab",id,change]); }},
    windows:{getLastFocused:async()=>({id:5,state:"normal"}),onFocusChanged:event(),WINDOW_ID_NONE:-1,
      get:async id=>({id,state:id===6&&minimized?"minimized":"normal"}),
      update:async(id,change)=>{ updates.push(["window",id,change]); }},
    scripting:{executeScript:async()=>[{documentId:"doc",frameId:0,result:{ok:true,data:{}}}]},
  };
  const previous = globalThis.chrome;
  globalThis.chrome = chrome;
  await import("../../extension/shared-tab/worker.mjs?tasks=" + crypto.randomUUID());
  background.onMessage.emit({type:"ready"});
  const send = (request, page = "panel.html", id = chrome.runtime.id) => new Promise(resolve => {
    const kept = onMessage.emit(request, {id, url:prefix+page}, resolve);
    if (!kept.includes(true)) resolve(undefined);
  });
  await turn();
  port.onMessage.emit({type:"ready"});
  for (const [index, id] of [[0,1],[1,2]]) {
    active = id;
    port.onMessage.emit({type:"command",id:"s"+index,op:"start",channel:String(index).repeat(32)});
    await turn(); await turn();
  }
  active = 1;
  t.after(async () => {
    await send({ui:"stop"}, "popup.html");
    chrome.permissions.contains = async () => false;
    await send({ui:"access"}, "popup.html");
    if (previous) globalThis.chrome = previous; else delete globalThis.chrome;
  });
  const tasks = async () => (await send({ui:"status"}, "popup.html")).tasks;
  return {send, tasks, updates, tabs, port, minimize:() => { minimized = true; }};
}

test("the task list carries origins and fixed flags, never paths, titles or tab numbers", async t => {
  const {tasks, minimize} = await worker(t);
  const list = await tasks();
  assert.deepEqual(list.map(task => [task.origin, task.background]),
    [["https://shop.example", false], ["https://docs.example", true]]);
  assert.deepEqual(Object.keys(list[0]).sort(), ["activity","background","debugging","hasTab","id","inspecting",
    "mode","origin","recording","shared"]);
  for (const secret of ["private","secret","title","draft"]) assert.ok(!JSON.stringify(list).includes(secret));
  minimize();
  assert.equal((await tasks())[1].background, true);
});

test("Show tab and Stop accept only extension pages and a live task", async t => {
  const {send, tasks, updates} = await worker(t);
  const [first, second] = await tasks();
  for (const action of ["showTask","stopTask"]) {
    const request = {action, task:second.id};
    assert.equal(await send(request, "panel.html", "someone-else"), undefined);
    assert.equal(await send(request, "../https://shop.example"), undefined);
    assert.equal((await send({action, task:"not-a-task"})).ok, false);
    assert.equal((await send({action})).ok, false);
  }
  assert.deepEqual(updates, []);
  assert.equal((await tasks()).length, 2);
  assert.deepEqual(await send({action:"showTask", task:second.id}), {ok:true});
  assert.deepEqual(updates, [["tab",2,{active:true}], ["window",6,{focused:true}]]);
  assert.deepEqual(await send({action:"stopTask", task:second.id}, "popup.html"), {ok:true});
  assert.deepEqual((await tasks()).map(task => task.id), [first.id]);
  assert.equal((await send({action:"showTask", task:second.id})).ok, false);
});

test("Show tab restores a minimised window and reports a Chrome failure plainly", async t => {
  const {send, tasks, updates, minimize} = await worker(t);
  const [, second] = await tasks();
  minimize();
  await send({action:"showTask", task:second.id});
  assert.deepEqual(updates.at(-1), ["window",6,{focused:true,state:"normal"}]);
  globalThis.chrome.tabs.update = async () => { throw Error("internal detail"); };
  assert.deepEqual(await send({action:"showTask", task:second.id}), {ok:false,error:"Chrome could not show that tab."});
});
