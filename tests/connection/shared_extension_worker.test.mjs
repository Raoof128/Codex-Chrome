import assert from "node:assert/strict";
import {setImmediate as turn} from "node:timers/promises";
import test from "node:test";

function event() {
  const listeners = [];
  return {addListener: fn => listeners.push(fn), emit: (...args) => listeners.map(fn => fn(...args))};
}

async function controls(t) {
  const origin = "https://shop.example";
  const tab = {id:1,windowId:5,active:true,url:origin+"/pens",status:"complete"};
  const port = {onMessage:event(), onDisconnect:event(), sent:[], ended:false,
    postMessage(message){ this.sent.push(message); }, disconnect(){ this.ended=true; }};
  const scripts = [], onUpdated = event(), onMessage = event(), onActivated = event();
  const prefix = "chrome-extension://napjlmnohemcckhlcdjamdppcpheajaa/";
  const chrome = {
    runtime:{id:"napjlmnohemcckhlcdjamdppcpheajaa",getURL:f=>prefix+f,onMessage,sendMessage:async()=>{},connectNative:()=>port},
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{},openPopup:async()=>{}},
    tabs:{query:async()=>[tab],get:async()=>tab,onUpdated,onActivated,onReplaced:event(),onRemoved:event(),onDetached:event()},
    windows:{getLastFocused:async()=>({id:5,state:"normal"}),onFocusChanged:event(),WINDOW_ID_NONE:-1},
    scripting:{executeScript:async ({target,args}) => {
      const phase = args[2];
      scripts.push({target,phase,command:args[3]});
      const data = phase === "prepare" ? {kind:"button",label:"Add to basket",autoLink:false} : {};
      return [{documentId:"doc1",frameId:0,result:{ok:true,data}}];
    }}
  };
  const previous=globalThis.chrome;
  globalThis.chrome=chrome;
  await import("../../extension/shared-tab/worker.mjs?instance="+crypto.randomUUID());
  const sender = {id:chrome.runtime.id,url:prefix+"popup.html"};
  const ui = request => new Promise(resolve=>onMessage.emit({tabId:tab.id,origin,...request},sender,resolve));
  t.after(async () => {
    try { await ui({ui:"stop"}); }
    finally { if (previous) globalThis.chrome=previous; else delete globalThis.chrome; }
  });
  const pair = async (follow=false) => {
    assert.ok((await ui({ui:"share",code:"01234567",follow})).ok);
    assert.deepEqual(port.sent[0],{type:"pair",code:"01234567",origin});
    port.onMessage.emit({type:"paired"});
    await turn();
  };
  const command = async (id, op, extra={}) => {
    port.onMessage.emit({type:"command",id,op,...extra});
    await turn();
  };
  return {tab,chrome,ui,port,scripts,pair,command,onUpdated,onActivated};
}

test("only the paired document can apply a write after an exact popup decision", async t => {
  const {ui,pair,command,port,scripts} = await controls(t);
  await pair();
  await command("read","read",{query:"pens"});
  assert.deepEqual(scripts[0].target,{tabId:1,frameIds:[0]});
  assert.equal(scripts[0].command.query,"pens");
  await command("a","click",{ref:"elem"});
  const first=(await ui({ui:"status"})).pending;
  assert.equal(first.label,"Add to basket");
  assert.equal(scripts.filter(s=>s.phase==="apply").length,0);
  assert.equal((await ui({ui:"decision",token:"stale",allow:true})).ok,false);
  await ui({ui:"decision",token:first.token,allow:false});
  assert.equal(port.sent.at(-1).ok,false);
  await command("b","click",{ref:"elem"});
  const second=(await ui({ui:"status"})).pending;
  await ui({ui:"decision",token:second.token,allow:true});
  assert.deepEqual(scripts.at(-1).target,{tabId:1,documentIds:["doc1"]});
  assert.equal(scripts.filter(s=>s.phase==="apply").length,1);
  assert.equal((await ui({ui:"decision",token:second.token,allow:true})).ok,false);
});

test("loss of activeTab URL on a navigation ends the existing share", async t => {
  const {tab,pair,command,ui,port,onUpdated,scripts} = await controls(t);
  await pair();
  await command("read","read");
  await command("c","click",{ref:"elem"});
  const pending=(await ui({ui:"status"})).pending;
  tab.url=undefined;
  onUpdated.emit(tab.id,{status:"complete"},tab);
  assert.ok(port.ended);
  tab.url="https://shop.example/pens";
  assert.equal((await ui({ui:"status"})).shared,false);
  assert.equal((await ui({ui:"decision",token:pending.token,allow:true})).ok,false);
  assert.equal(scripts.filter(s=>s.phase==="apply").length,0);
});

test("switching tabs stops sharing", async t => {
  const first=await controls(t);
  await first.pair();
  first.onActivated.emit({windowId:first.tab.windowId,tabId:9});
  assert.ok(first.port.ended);
});

test("an unavailable URL during a fresh check revokes access", async t => {
  const second=await controls(t);
  await second.pair();
  second.tab.url=undefined;
  await second.command("r","read");
  assert.ok(second.port.ended);
  assert.equal(second.scripts.length,0);
});

test("an interactive document can be read while external resources load; an action waits for completion", async t => {
  const {tab,pair,command,ui,port,scripts} = await controls(t);
  await pair();
  tab.status = "loading";
  await command("r","read");
  assert.equal(port.sent.at(-1).ok,true);
  await command("action","click",{ref:"elem"});
  assert.match(port.sent.at(-1).error,/still loading/);
  assert.equal((await ui({ui:"status"})).pending,null);
  assert.equal(scripts.length,1);
});

test("a newly refused read invalidates actions against earlier observations", async t => {
  const {pair,command,chrome,port} = await controls(t);
  await pair();
  await command("r1","read");
  let injected = 0;
  chrome.scripting.executeScript = async () => {
    injected++;
    return [{documentId:"doc1",frameId:0,result:{ok:false,error:"This page contains a protected field."}}];
  };
  await command("r2","read");
  assert.equal(port.sent.at(-1).ok,false);
  await command("act","click",{ref:"elem"});
  assert.equal(injected,1);
  assert.equal(port.sent.at(-1).ok,false);
});
