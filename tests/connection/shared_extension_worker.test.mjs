import assert from "node:assert/strict";
import {setImmediate as turn} from "node:timers/promises";
import test from "node:test";

function event() {
  const listeners = [];
  return {addListener: fn => listeners.push(fn), emit: (...args) => listeners.map(fn => fn(...args))};
}

async function controls(t,{automatic=false,shortcuts,policy}={}) {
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
  if (automatic) chrome.permissions = {onAdded:event(),onRemoved:event(),enabled:false,
    contains:async () => chrome.permissions.enabled};
  if (shortcuts || policy) chrome.storage = {
    local:{get:async key=>key==="shortcuts"?{shortcuts}:{policy},set:async()=>{}},
    managed:{get:async()=>({})}, onChanged:event()
  };
  const previous=globalThis.chrome;
  globalThis.chrome=chrome;
  await import("../../extension/shared-tab/worker.mjs?instance="+crypto.randomUUID());
  background.onMessage.emit({type:"ready"});
  const sender = {id:chrome.runtime.id,url:prefix+"popup.html"};
  const ui = request => new Promise(resolve=>onMessage.emit({tabId:tab.id,origin,...request},sender,resolve));
  t.after(async () => {
    try { await ui({ui:"stop"}); if (automatic) { chrome.permissions.enabled=false; await ui({ui:"access"}); } }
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

test("automatic access waits for permission, binds on request and revokes pending work when turned off",async t => {
  const {chrome,tab,port,scripts,ui,command} = await controls(t,{automatic:true});
  assert.equal(port.sent.length,0);
  chrome.permissions.enabled = true;
  chrome.permissions.onAdded.emit();
  await turn();
  assert.deepEqual(port.sent,[{type:"automatic"}]);
  port.onMessage.emit({type:"ready"});
  assert.equal((await ui({ui:"status"})).online,true);
  assert.equal(scripts.length,0);
  const channel = "a".repeat(32);
  await command("first","start",{channel});
  assert.equal(port.sent.at(-1).data.mode,"automatic");
  assert.equal(port.sent.at(-1).data.origin,new URL(tab.url).origin);
  assert.equal(scripts.length,0);
  await command("read","read",{channel});
  await command("change","click",{channel,ref:"item"});
  const pending = (await ui({ui:"status"})).pending;
  assert.ok(pending);
  chrome.permissions.enabled = false;
  chrome.permissions.onRemoved.emit();
  await turn();
  assert.equal((await ui({ui:"status"})).online,false);
  assert.equal(port.ended,true);
  assert.equal((await ui({ui:"decision",token:pending.token,allow:true})).ok,false);
  await command("late","read",{channel});
  assert.equal(scripts.length,2);
  assert.equal(scripts.some(item => item.phase === "apply"),false);
});

test("automatic channels restrict tab metadata, URLs and close authority",async t => {
  const {chrome,tab,port,ui,command} = await controls(t,{automatic:true});
  chrome.permissions.enabled = true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel = "b".repeat(32);
  let opened = 0, closed = 0;
  chrome.tabs.create = async () => { opened++; };
  chrome.tabs.remove = async () => { closed++; };
  chrome.tabs.query = async () => [tab,{...tab,id:2,incognito:true},{...tab,id:3,url:"file:///private"},
    {...tab,id:4,url:"http://insecure.example/"},{...tab,id:5,url:"https://user:pw@site.example"}];
  tab.title = "private title";
  tab.splitViewId = 7;
  tab.frozen = true;
  await command("list","list",{channel});
  const inventory = port.sent.at(-1).data;
  assert.equal(inventory.tabs.length,1);
  assert.equal(inventory.tabs[0].splitView,7);
  assert.equal(inventory.tabs[0].frozen,true);
  tab.frozen = false;
  assert.ok(!JSON.stringify(inventory).includes("private title"));
  assert.ok(!JSON.stringify(inventory).includes("/pens"));
  await command("start","start",{channel});
  await command("close","close",{channel});
  assert.equal(port.sent.at(-1).ok,false);
  for (const url of ["file:///file","https://u:p@example.org","javascript:alert(1)","chrome://settings","http://site"]) {
    await command("open","open",{channel,url});
    assert.equal(port.sent.at(-1).ok,false);
  }
  assert.equal(opened+closed,0);
  await ui({ui:"stop"});
  assert.equal((await ui({ui:"status"})).chats,0);
});

test("reviewed shortcut hands the selected tab to the panel and passes its profile",async t=>{
  const shortcuts=[{id:"one",name:"Inspect",prompt:"Read this page"}];
  const {chrome,port,ui,command}=await controls(t,{automatic:true,shortcuts});
  chrome.permissions.enabled=true;
  chrome.permissions.onAdded.emit();
  await turn();
  const browser="a".repeat(16),channel="b".repeat(32);
  port.onMessage.emit({type:"ready",browser});
  const job={onMessage:event(),onDisconnect:event(),postMessage(data){this.data=data;},disconnect(){}};
  chrome.runtime.connectNative=()=>job;
  await command("first","shortcut_run",{channel,shortcut:"one"});
  const pending=(await ui({ui:"status"})).pending;
  assert.match(pending.context,/Read this page/);
  assert.equal(job.data,undefined);
  await ui({ui:"decision",token:pending.token,allow:true});
  assert.equal(job.data.browser,browser);
  assert.equal(job.data.prompt,shortcuts[0].prompt);
  assert.equal(port.sent.at(-1).data.tabReleased,true);
  assert.equal((await ui({ui:"status"})).shared,false);
  await command("second","start",{channel:"c".repeat(32)});
  assert.equal(port.sent.at(-1).data.state,"paired");
});

test("a stale reference on a newly switched browser preserves the connection without starting a chat", async t => {
  const {chrome,port,ui,command,scripts} = await controls(t,{automatic:true});
  chrome.permissions.enabled = true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel = "e".repeat(32);
  await command("old","select",{channel,tab:"a".repeat(32)});
  const denial = port.sent.at(-1);
  assert.equal(denial.type, "result");
  assert.equal(denial.id, "old");
  assert.equal(denial.ok, false);
  assert.match(denial.error,/tab_list/);
  assert.equal((await ui({ui:"status"})).chats,0);
  assert.equal(scripts.length,0);
  await command("new","start",{channel});
  assert.equal(port.sent.at(-1).data.state,"paired");
});

for (const [mode,host,active] of [["auto",true,true],["yolo",false,true],["manual",true,false],["auto","true",false]]) {
  test(`automatic review policy ${mode}, host ${JSON.stringify(host)}`,async t=>{
    const {chrome,port,ui,command,scripts}=await controls(t,{automatic:true,policy:{mode}});
    chrome.permissions.enabled=true;
    await ui({ui:"access"});
    port.onMessage.emit({type:"ready"});
    const channel="f".repeat(32);
    await command("first","start",{channel,chromeYolo:host});
    assert.equal(port.sent.at(-1).data.reviewMode,active?"yolo":undefined);
    await command("read","read",{channel});
    await command("click","click",{channel,ref:"item",chromeYolo:!active});
    const status=await ui({ui:"status"});
    assert.equal(status.yolo,active);
    assert.equal(Boolean(status.pending),!active);
    assert.equal(scripts.filter(s=>s.phase==="apply").length,Number(active));
    if (!active) return;
    assert.deepEqual(scripts.at(-1).target.documentIds,["doc1"]);
    await command("file","upload",{channel,ref:"item"});
    assert.equal((await ui({ui:"status"})).pending.op,"upload");
    await ui({ui:"stop"});
    assert.equal((await ui({ui:"status"})).chats,0);
  });
}

test("profile YOLO never grants unattended writes to a manual share",async t=>{
  const {pair,command,ui,scripts}=await controls(t,{policy:{mode:"yolo"}});
  await pair();
  await command("read","read");
  await command("change","fill",{ref:"item",text:"sample"});
  assert.equal((await ui({ui:"status"})).pending.op,"fill");
  assert.ok(!scripts.some(s=>s.phase==="apply"));
});

test("sign-in never enters a review popup or reaches the page on a manual share",async t=>{
  const {pair,command,ui,port,scripts}=await controls(t,{policy:{mode:"yolo"}});
  await pair();
  await command("read","read");
  await command("fill","fill",{ref:"item",origin:"https://shop.example",signIn:"password",text:"synthetic"});
  assert.equal(port.sent.at(-1).ok,false);
  assert.equal(scripts.length,1);
  assert.ok(!JSON.stringify(await ui({ui:"status"})).includes("synthetic"));
});

test("automatic actions stay pinned through tab and window switches, including mid-read", async t => {
  const {chrome,tab,port,ui,command,scripts,onActivated} = await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel="a".repeat(32);
  await command("start","start",{channel,chromeYolo:true});
  const original=chrome.scripting.executeScript;
  chrome.scripting.executeScript=async request=>{
    assert.equal(request.target.tabId,tab.id);
    assert.equal(request.args[5],true);
    if (request.args[2]==="read") {
      tab.active=false;
      onActivated.emit({tabId:9,windowId:tab.windowId});
      chrome.windows.onFocusChanged.emit(6);
      chrome.windows.getLastFocused=async()=>({id:6,state:"normal"});
      chrome.tabs.query=async()=>[{id:9,windowId:6,active:true}];
    }
    return original(request);
  };
  await command("read","read",{channel});
  assert.equal(port.sent.at(-1).ok,true);
  await command("click","click",{channel,ref:"item"});
  assert.equal(port.sent.at(-1).ok,true);
  assert.deepEqual(scripts.at(-1).target,{tabId:tab.id,documentIds:["doc1"]});
  for (const [op,extra] of [["screenshot",{}],["gif",{action:"start"}],["debug",{action:"start"}],
    ["resize",{width:800,height:600}],["upload",{ref:"file"}],["download",{ref:"link"}],
    ["fill",{ref:"login",signIn:"chrome",origin:new URL(tab.url).origin}]]) {
    await command(op,op,{channel,...extra});
    assert.match(port.sent.at(-1).error,/in front/);
  }
  for (const field of ["frozen","discarded","incognito"]) {
    tab[field]=true;
    await command(field,"read",{channel});
    assert.equal(port.sent.at(-1).ok,false);
    tab[field]=false;
  }
  assert.equal(scripts.length,3);
});

test("background selection never activates a window and only the target can approve", async t => {
  const {chrome,tab,port,ui,command,scripts,onActivated} = await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel="c".repeat(32);
  const other={...tab,id:7,active:true};
  tab.active=false;
  let front=other,popups=0;
  chrome.tabs.query=async opts=>opts.active ? [front] : [tab,other];
  chrome.action.openPopup=async()=>{ popups++; };
  await command("list","list",{channel});
  const ref=port.sent.at(-1).data.tabs.find(row=>!row.active).tab;
  await command("select","select",{channel,tab:ref});
  assert.equal(port.sent.at(-1).ok,true);
  await command("read","read",{channel});
  await command("click","click",{channel,ref:"item"});
  assert.equal(popups,0);
  assert.equal((await ui({ui:"status"})).pending,null);
  assert.equal((await ui({ui:"status"})).reviewElsewhere,true);
  front=tab;
  tab.active=true;
  onActivated.emit({tabId:tab.id,windowId:tab.windowId});
  const {token}=(await ui({ui:"status"})).pending;
  tab.active=false;
  front=other;
  onActivated.emit({tabId:other.id,windowId:tab.windowId});
  assert.equal((await ui({ui:"decision",tabId:other.id,token,allow:true})).ok,false);
  assert.equal(scripts.length,2);
  tab.active=true;
  front=tab;
  assert.equal((await ui({ui:"decision",token,allow:true})).ok,true);
  assert.equal(scripts.at(-1).phase,"apply");
  assert.equal(scripts.at(-1).target.tabId,tab.id);
});
