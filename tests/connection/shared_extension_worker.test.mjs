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
  const background = {onMessage:event(), onDisconnect:event(), sent:[], postMessage(message){this.sent.push(message);},disconnect(){}};
  const alarm = event(), retries = [];
  let opens = 0;
  const chrome = {
    commands:{onCommand:event()},
    alarms:{onAlarm:alarm,clear:async()=>{},create:async name=>retries.push(name)},
    runtime:{id:"napjlmnohemcckhlcdjamdppcpheajaa",getURL:f=>prefix+f,onMessage,sendMessage:async()=>{},onStartup:event(),onInstalled:event(),connectNative:()=>opens++ === 0 ? background : port},
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{},openPopup:async()=>{}},
    tabs:{query:async()=>[tab],get:async()=>tab,onUpdated,onActivated,onReplaced:event(),onRemoved:event(),onDetached:event()},
    windows:{getLastFocused:async()=>({id:5,state:"normal"}),onFocusChanged:event(),WINDOW_ID_NONE:-1},
    scripting:{executeScript:async ({target,args}) => {
      const phase = args[2] ?? "scroll";
      scripts.push({target,phase,command:args[3] ?? args[0].command});
      const data = phase === "prepare" ? {kind:"button",label:"Add to basket",autoLink:false} : {};
      return [{documentId:"doc1",frameId:0,result:{ok:true,data}}];
    }}
  };
  const previous=globalThis.chrome;
  globalThis.chrome=chrome;
  await import("../../extension/shared-tab/worker.mjs?instance="+crypto.randomUUID());
  background.onMessage.emit({type:"ready"});
  const sender = {id:chrome.runtime.id,url:prefix+"popup.html"};
  const ui = request => new Promise(resolve=>onMessage.emit({tabId:tab.id,origin,...request},sender,resolve));
  t.after(async () => {
    try { await ui({ui:"stop"}); }
    finally { if (previous) globalThis.chrome=previous; else delete globalThis.chrome; }
  });
  const pair = async (follow=false,keepPaired=false) => {
    assert.ok((await ui({ui:"share",code:"01234567",follow,keepPaired})).ok);
    const {resumeKey,...pairing} = port.sent[0];
    assert.match(resumeKey,/^[a-f0-9]{32}$/);
    assert.deepEqual(pairing,{type:"pair",code:"01234567",origin});
    port.onMessage.emit({type:"paired"});
    await turn();
  };
  const command = async (id, op, extra={}) => {
    port.onMessage.emit({type:"command",id,op,...extra});
    await turn();
  };
  return {tab,chrome,ui,port,scripts,pair,command,onUpdated,onActivated,background,alarm,retries};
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

test("standby connects without reading a tab and reconnects on the scheduled alarm", async t => {
  const {chrome, ui, scripts, background, port, alarm, retries} = await controls(t);
  assert.deepEqual(background.sent,[{type:"standby"},{type:"offers"}]);
  assert.equal((await ui({ui:"status"})).hostReady,true);
  await ui({ui:"offers"});
  assert.deepEqual(background.sent.at(-1),{type:"offers"});
  background.onMessage.emit({type:"offers",codes:["01234567"]});
  assert.deepEqual((await ui({ui:"status"})).offers,["01234567"]);
  background.onDisconnect.emit();
  assert.deepEqual(retries,["codex-standby-reconnect"]);
  assert.equal((await ui({ui:"status"})).hostReady,false);
  alarm.emit({name:retries[0]});
  chrome.runtime.onStartup.emit();
  assert.deepEqual(port.sent,[{type:"standby"}]);
  port.onMessage.emit({type:"ready"});
  assert.equal((await ui({ui:"status"})).hostReady,true);
  assert.equal(scripts.length,0);
});

test("keeping an idle grant clears document references and cannot carry an approval across a switch", async t => {
  const {tab,pair,command,port,scripts,onActivated} = await controls(t);
  await pair(false,true);
  await command("r","read");
  tab.active=false;
  onActivated.emit({windowId:tab.windowId,tabId:9});
  await command("hidden","read");
  assert.equal(port.sent.at(-1).ok,false);
  tab.active=true;
  await command("old","click",{ref:"elem"});
  assert.equal(scripts.length,1);
  await command("fresh","read");
  await command("review","click",{ref:"elem"});
  onActivated.emit({windowId:tab.windowId,tabId:9});
  assert.equal(port.ended,true);
  assert.equal(scripts.some(script=>script.phase==="apply"),false);
});

test("shortcut uses only a fresh sole offer and never auto-approves a click", async t => {
  const {chrome,tab,background,port,ui,command} = await controls(t);
  const shortcut = () => {
    chrome.commands.onCommand.emit("share-selected-tab",tab);
    const request = background.sent.at(-1);
    assert.equal(request.type,"quick");
    return request.id;
  };
  background.onMessage.emit({type:"offers",codes:["12345678"]});
  const first = shortcut();
  background.onMessage.emit({type:"quick",id:first,codes:["12345678","88888888"]});
  await turn();
  assert.equal(port.sent.length,0);
  const second = shortcut();
  background.onMessage.emit({type:"quick",id:first,codes:["12345678"]});
  await turn();
  assert.equal(port.sent.length,0);
  background.onMessage.emit({type:"quick",id:second,codes:["87654321"]});
  await turn();
  assert.equal(port.sent[0].code,"87654321");
  port.onMessage.emit({type:"paired"});
  await command("r","read");
  await command("c","click",{ref:"elem"});
  assert.ok((await ui({ui:"status"})).pending);
});

test("a switch or Stop during a shortcut cancels the grant", async t => {
  const {chrome,tab,background,port,ui,onActivated} = await controls(t);
  for (const cancel of [() => onActivated.emit({windowId:tab.windowId,tabId:7}), () => ui({ui:"stop"})]) {
    chrome.commands.onCommand.emit("share-selected-tab",tab);
    const {id} = background.sent.at(-1);
    await cancel();
    background.onMessage.emit({type:"quick",id,codes:["87654321"]});
    await turn();
    assert.equal(port.sent.length,0);
  }
});

test("scroll requires a fresh document, rejects invalid distances and never follows another tab", async t => {
  const {pair,command,tab,port,scripts} = await controls(t);
  await pair();
  await command("start","scroll",{direction:"down"});
  assert.equal(port.sent.at(-1).ok,false);
  await command("r","read");
  await command("bad","scroll",{direction:"down",pixels:10001});
  assert.equal(scripts.length,1);
  tab.active=false;
  await command("s","scroll",{direction:"top"});
  assert.equal(port.sent.at(-1).ok,false);
  assert.equal(scripts.length,1);
});
