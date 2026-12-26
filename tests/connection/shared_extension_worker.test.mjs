import assert from "node:assert/strict";
import {setImmediate as turn} from "node:timers/promises";
import test from "node:test";
import {record} from "../../extension/shared-tab/inspector.mjs";

function event() {
  const listeners = [];
  return {addListener: fn => listeners.push(fn), emit: (...args) => listeners.map(fn => fn(...args))};
}

async function controls(t,{automatic=false,shortcuts,policy,preview}={}) {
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
      const data = phase === "prepare" ? {kind:"button",label:"Add to basket",autoLink:false,...preview} : {};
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
  const panel = request => new Promise(resolve=>onMessage.emit(request,{...sender,url:prefix+"panel.html"},resolve));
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
  return {tab,chrome,ui,panel,port,scripts,pair,command,onUpdated,onActivated,background,alarm,retries};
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

test("only the approved top document can take a file, once, without exposing it to the host", async t => {
  const {ui,pair,command,chrome,tab,port} = await controls(t);
  await pair();
  await command("read","read");
  await command("attach","upload",{ref:"input"});
  const {pending} = await ui({ui:"status"});
  assert.ok(pending.fileProbe instanceof Blob);
  const file = new File(["private sample"], "private.mov", {type:"video/quicktime"});
  const sender = {id:chrome.runtime.id, tab, frameId:0, documentId:"doc1",
    origin:new URL(tab.url).origin, url:tab.url};
  const take = (token, overrides={}) => new Promise(resolve => {
    const results = chrome.runtime.onMessage.emit({uploadToken:token},{...sender,...overrides},resolve);
    if (!results.includes(true)) resolve(null);
  });
  assert.equal(await take(pending.token),null);
  let claims;
  chrome.scripting.executeScript = async ({args}) => {
    const {uploadToken} = args[3];
    const refusals = [];
    for (const patch of [{id:"unrelated"}, {tab:{...tab,id:2}}, {frameId:1}, {documentId:"doc2"},
      {origin:"https://elsewhere.example"}, {url:"https://elsewhere.example/"}]) {
      refusals.push(await take(uploadToken,patch));
    }
    refusals.push(await take("stale"));
    const concurrent = await Promise.all([take(uploadToken),take(uploadToken)]);
    claims = {args,refusals,concurrent};
    return [{documentId:"doc1",frameId:0,result:{ok:true,data:{status:"attached",bytes:file.size}}}];
  };
  await ui({ui:"decision",token:pending.token,allow:true,file});
  assert.deepEqual(claims.refusals,Array(7).fill(null));
  assert.equal(claims.concurrent.filter(value => value === file).length,1);
  assert.equal(claims.concurrent.filter(value => value === null).length,1);
  assert.equal(await take(pending.token),null);
  assert.equal("file" in claims.args[3],false);
  assert.deepEqual(port.sent.at(-1),{type:"result",id:"attach",ok:true,data:{status:"attached",bytes:file.size}});
  assert.ok(!JSON.stringify(port.sent).includes(pending.token));
});

test("navigation, expiry or lost foreground during file handoff prevents delivery", async t => {
  const {ui,pair,command,chrome,tab,onUpdated} = await controls(t);
  await pair();
  const execute = chrome.scripting.executeScript;
  for (const scenario of ["navigation","expiry","background"]) {
    chrome.scripting.executeScript = execute;
    await command("read","read");
    await command("attach","upload",{ref:"input"});
    const {pending} = await ui({ui:"status"});
    let claimed;
    chrome.scripting.executeScript = async ({args}) => {
      const sender = {id:chrome.runtime.id,tab,frameId:0,documentId:"doc1",url:tab.url,origin:new URL(tab.url).origin};
      const claim = new Promise(resolve => chrome.runtime.onMessage.emit({uploadToken:args[3].uploadToken},sender,resolve));
      if (scenario === "navigation") onUpdated.emit(tab.id,{status:"loading"},tab);
      else if (scenario === "expiry") t.mock.method(Date,"now",()=>pending.expiresAt);
      else tab.active = false;
      claimed = await claim;
      return [{documentId:"doc1",frameId:0,result:{ok:false,error:"Cancelled"}}];
    };
    await ui({ui:"decision",token:pending.token,allow:true,file:new File(["video"],"film.mp4")});
    assert.equal(claimed,null,scenario);
  }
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

test("a late decision cannot beat an overdue approval timer", async t => {
  const {pair,command,ui,port,scripts}=await controls(t);
  await pair();
  await command("read","read");
  await command("click","click",{ref:"elem"});
  const pending=(await ui({ui:"status"})).pending;
  t.mock.method(Date,"now",()=>pending.expiresAt);
  const decision=await ui({ui:"decision",token:pending.token,allow:true});
  assert.equal(decision.ok,false);
  assert.match(decision.error,/expired/);
  assert.equal(port.sent.at(-1).error,decision.error);
  assert.equal((await ui({ui:"status"})).pending,null);
  assert.equal(scripts.some(s=>s.phase==="apply"),false);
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
  assert.match(port.sent.at(-1).error,/tab_read/);
  await command("pane","scroll_region",{direction:"down",region:crypto.randomUUID()});
  assert.match(port.sent.at(-1).error,/tab_regions/);
  await command("r","read");
  await command("bad","scroll",{direction:"down",pixels:10001});
  assert.equal(scripts.length,1);
  tab.active=false;
  await command("s","scroll",{direction:"top"});
  assert.equal(port.sent.at(-1).ok,false);
  assert.equal(scripts.length,1);
});

test("page scroll forwards only an explicit document target and never widens a region",async t=>{
  const {pair,command,port,scripts}=await controls(t);
  await pair();
  await command("r","read");
  for (const [op,extra] of [
    ["scroll",{target:"main"}], ["scroll",{target:null}],
    ["scroll_region",{region:crypto.randomUUID(),target:"page"}]
  ]) {
    await command("bad",op,{direction:"down",...extra});
    assert.match(port.sent.at(-1).error,/Unsupported/);
  }
  assert.equal(scripts.length,1);
  await command("doc","scroll",{target:"page",direction:"bottom"});
  for (let i=0;i<40 && port.sent.at(-1).id!=="doc";i++)
    await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(port.sent.at(-1).ok,true);
  assert.equal(scripts[1].phase,"scroll");
  assert.equal(scripts[1].command.target,"page");
  assert.equal(scripts[2].phase,"viewport");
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
  chrome.permissions.onRemoved.emit({permissions:["notifications"],origins:[]});
  await turn();
  assert.equal(port.ended,false);
  assert.equal((await ui({ui:"status"})).pending.token,pending.token);
  chrome.permissions.enabled = false;
  chrome.permissions.onRemoved.emit({origins:["https://*/*"]});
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

test("diagnostics filter multiline secret labels before returning a console entry",()=>{
  const inspector={contexts:new Set([1]),console:[]};
  record(inspector,"Runtime.consoleAPICalled",{
    executionContextId:1,type:"error",args:[{type:"string",value:"Request rejected. Authorization:\nsynthetic-example"}],
  });
  assert.equal(inspector.console[0].text,"Request rejected. [filtered]");
});

test("native errors reach the panel but unrelated frames and stderr stay out of history",async t=>{
  const {chrome,panel,port}=await controls(t,{policy:{}});
  const saved=[];
  chrome.storage.local.set=async data=>saved.push(data.history[0].messages.at(-1).answer);
  const message="The selected model is unavailable.";
  assert.ok((await panel({action:"send",prompt:"Read the page"})).ok);
  await Promise.all(port.onMessage.emit({type:"error",error:message,stderr:"sensitive"}));
  assert.equal(saved[0],message);
  assert.ok((await panel({action:"send",prompt:"Read the page"})).ok);
  await Promise.all(port.onMessage.emit({type:"unrecognized",error:"sensitive"}));
  assert.match(saved[1],/could not finish/);
  assert.doesNotMatch(JSON.stringify(saved),/sensitive/);
});

test("a slow policy read cannot replace a newer pause",async t=>{
  const {chrome,panel}=await controls(t,{policy:{mode:"auto"}});
  await panel({action:"status"});
  const delayed=Promise.withResolvers();
  let first=true;
  chrome.storage.local.get=async key=>{
    if (key!=="policy") return {};
    if (first) { first=false; return delayed.promise; }
    return {policy:{mode:"manual",paused:true}};
  };
  chrome.storage.onChanged.emit({policy:{}},"local");
  chrome.storage.onChanged.emit({policy:{}},"local");
  await turn();
  delayed.resolve({policy:{mode:"auto",paused:false}});
  await turn();
  const {data}=await panel({action:"status"});
  assert.equal(data.paused,true);
  assert.equal(data.policy.mode,"manual");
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

test("failed selection clears the old target without losing the automatic channel",async t=>{
  const {chrome,port,ui,command,tab,scripts}=await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel="d".repeat(32);
  const other={...tab,id:2,active:false};
  chrome.tabs.get=async id=>id===tab.id?tab:other;
  chrome.tabs.query=async opts=>opts.active?[tab]:[tab,other];
  for (const reason of ["frozen","moved","stale"]) {
    other.frozen=false;
    await command("start","start",{channel});
    await command("list","list",{channel});
    const ref=port.sent.at(-1).data.tabs.at(-1).tab;
    if (reason==="frozen") other.frozen=true;
    if (reason==="moved") other.windowId++;
    if (reason==="stale") await command("relist","list",{channel});
    await command("select","select",{channel,tab:ref});
    assert.match(port.sent.at(-1).error,reason==="frozen"?/frozen/:/tab_list/);
    await command("read","read",{channel});
    assert.match(port.sent.at(-1).error,/tab_select/);
    assert.equal(scripts.length,0);
  }
  other.frozen=false;
  await command("list","list",{channel});
  await command("select","select",{channel,tab:port.sent.at(-1).data.tabs.at(-1).tab});
  await command("read","read",{channel});
  assert.equal(scripts.at(-1).target.tabId,other.id);
});

test("opening a slow site waits for a committed HTTPS destination but permits a read while resources load",async t=>{
  const {chrome,tab,port,ui,command,scripts}=await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel="e".repeat(32);
  const created={...tab,id:9,active:false,status:"loading"};
  let polls=0;
  chrome.tabs.create=async opts=>{
    assert.deepEqual(opts,{url:tab.url,active:false,windowId:tab.windowId});
    return created;
  };
  chrome.tabs.group=async()=>2;
  chrome.tabGroups={update:async()=>{}};
  chrome.tabs.get=async id=>{
    assert.equal(id,created.id);
    if (++polls===1) return {...created,url:"about:blank",status:"complete"};
    if (polls===2) return {...created,pendingUrl:tab.url};
    return created;
  };
  await command("open","open",{channel,url:tab.url});
  for (let i=0;i<100 && port.sent.at(-1).id!=="open";i++)
    await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(port.sent.at(-1).data?.state,"paired");
  assert.equal(port.sent.at(-1).data.origin,new URL(tab.url).origin);
  assert.ok(polls>=3);
  await command("read","read",{channel});
  assert.equal(scripts.at(-1).target.tabId,created.id);
  await command("click","click",{channel,ref:"item"});
  assert.match(port.sent.at(-1).error,/still loading/);
  assert.equal(scripts.length,1);
});

test("another chat may select a free tab during review but cannot take the review target",async t=>{
  const {chrome,tab,port,ui,command,scripts}=await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const first="a".repeat(32), second="b".repeat(32);
  const other={...tab,id:4,active:false};
  chrome.tabs.query=async opts=>opts.active?[tab]:[tab,other];
  chrome.tabs.get=async id=>id===other.id?other:tab;
  await command("list","list",{channel:second});
  const [busy,free]=port.sent.at(-1).data.tabs;
  await command("start","start",{channel:first});
  await command("read","read",{channel:first});
  await command("click","click",{channel:first,ref:"item"});
  const {token}=(await ui({ui:"status"})).pending;
  await command("busy","select",{channel:second,tab:busy.tab});
  assert.equal(port.sent.at(-1).ok,false);
  await command("free","select",{channel:second,tab:free.tab});
  assert.equal(port.sent.at(-1).ok,true);
  await command("other","read",{channel:second});
  assert.equal(scripts.at(-1).target.tabId,other.id);
  let reloaded;
  chrome.tabs.reload=async id=>{ reloaded=id; };
  await command("reload","reload",{channel:second});
  assert.equal(reloaded,other.id);
  for (let i=0;i<50 && port.sent.at(-1).id!=="reload";i++)
    await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(port.sent.at(-1).ok,true);
  assert.equal((await ui({ui:"status"})).pending.token,token);
  assert.equal((await ui({ui:"decision",token,allow:true})).ok,true);
  assert.equal(scripts.at(-1).target.tabId,tab.id);
});

for (const op of ["reload","navigate"]) {
  test(`another chat cannot claim a pre-existing tab during ${op} but can select other tabs`,async t=>{
    const {chrome,tab,port,ui,command,scripts,onUpdated}=await controls(t,{automatic:true});
    chrome.permissions.enabled=true;
    await ui({ui:"access"});
    port.onMessage.emit({type:"ready"});
    const first="a".repeat(32), second="b".repeat(32);
    const other={...tab,id:4,active:false};
    chrome.tabs.query=async opts=>opts.active?[tab]:[tab,other];
    const entered=Promise.withResolvers(), resume=Promise.withResolvers();
    let settling=false;
    chrome.tabs.get=async id=>{
      if (id===other.id) return other;
      if (settling) {
        settling=false;
        entered.resolve();
        await resume.promise;
      }
      return tab;
    };
    chrome.tabs.reload=chrome.tabs.update=async (id,options)=>{
      if (options) tab.url=options.url;
      onUpdated.emit(id,{status:"loading"},tab);
      settling=true;
    };
    await command("start","start",{channel:first});
    await command("move",op,{channel:first,...(op==="navigate"?{url:"https://shop.example/new"}:{})});
    await entered.promise;
    try {
      await command("list","list",{channel:second});
      const tabs=port.sent.at(-1).data.tabs;
      assert.deepEqual(tabs.map(t=>t.active),[false]);
      await command("free","select",{channel:second,tab:tabs[0].tab});
      assert.equal(port.sent.at(-1).ok,true);
      await command("other","read",{channel:second});
      assert.equal(scripts.at(-1).target.tabId,other.id);
    } finally {
      resume.resolve();
      await turn();
    }
    assert.equal(port.sent.at(-1).id,"move");
    assert.equal(port.sent.at(-1).data.state,"paired");
    await command("original","read",{channel:first});
    assert.equal(scripts.at(-1).target.tabId,tab.id);
    await command("close","close",{channel:first});
    assert.match(port.sent.at(-1).error,/Only a tab opened/);
  });
}

test("detaching during the final lookup cancels navigation and releases the reservation",async t=>{
  const {chrome,tab,port,ui,command}=await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const first="a".repeat(32), second="b".repeat(32);
  const detached=Promise.withResolvers();
  chrome.tabs.reload=async id=>{
    chrome.tabs.get=async ()=>{
      chrome.tabs.onDetached.emit(id);
      tab.windowId++;
      chrome.tabs.get=async()=>tab;
      detached.resolve();
      return tab;
    };
  };
  await command("start","start",{channel:first});
  await command("move","reload",{channel:first});
  await detached.promise;
  await turn();
  assert.equal(port.sent.at(-1).id,"move");
  assert.equal(port.sent.at(-1).ok,false);
  await command("read","read",{channel:first});
  assert.match(port.sent.at(-1).error,/tab_select/);
  await command("list","list",{channel:second});
  await command("select","select",{channel:second,tab:port.sent.at(-1).data.tabs[0].tab});
  assert.equal(port.sent.at(-1).data.state,"paired");
});

test("a full inventory is truncated only when another eligible tab exists",async t=>{
  const {chrome,tab,port,ui,command}=await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel="9".repeat(32);
  const tabs=Array.from({length:100},(_,i)=>({...tab,id:i+1}));
  tabs.push({...tab,id:101,incognito:true});
  chrome.tabs.query=async()=>tabs;
  await command("list","list",{channel});
  assert.equal(port.sent.at(-1).data.truncated,false);
  tabs.push({...tab,id:102});
  await command("list","list",{channel});
  assert.equal(port.sent.at(-1).data.truncated,true);
  assert.equal(port.sent.at(-1).data.tabs.length,100);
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
    const {chrome,port,ui,panel,command,scripts}=await controls(t,{automatic:true,policy:{mode}});
    chrome.permissions.enabled=true;
    await ui({ui:"access"});
    port.onMessage.emit({type:"ready"});
    const channel="f".repeat(32);
    await command("first","start",{channel,chromeYolo:host});
    assert.equal(port.sent.at(-1).data.reviewMode,active?"yolo":undefined);
    assert.equal((await panel({action:"status"})).data.yoloActive,active);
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
    assert.equal((await panel({action:"status"})).data.yoloActive,false);
  });
}

for (const [mode,external,applied] of [["trusted",false,true],["trusted",true,false],["yolo",true,true]]) {
  test(`${mode} editing with ${external ? "an external" : "a same-site"} form`,async t=>{
    const {chrome,port,ui,command,scripts}=await controls(t,{automatic:true,preview:{external},
      policy:{mode,trusted:["https://shop.example"]}});
    chrome.permissions.enabled=true;
    await ui({ui:"access"});
    port.onMessage.emit({type:"ready"});
    const channel="b".repeat(32);
    await command("first","start",{channel});
    await command("read","read",{channel});
    for (const [op,extra] of [["fill",{text:"sample"}],["select_option",{option:"Small"}]]) {
      scripts.length=0;
      await command(op,op,{channel,ref:"item",...extra});
      const {pending}=await ui({ui:"status"});
      assert.equal(scripts.some(s=>s.phase==="apply"),applied,op);
      assert.equal(Boolean(pending),!applied,op);
      if (pending) await ui({ui:"decision",token:pending.token,allow:false});
    }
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

test("the first background open follows the selected window even if the user switches windows",async t=>{
  const {chrome,tab,port,ui,command,scripts}=await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel="3".repeat(32);
  await command("start","start",{channel});
  chrome.windows.getLastFocused=async()=>({id:16,state:"normal"});
  chrome.windows.onFocusChanged.emit(16);
  let opened;
  chrome.tabs.create=async opts=>(opened={...opts,id:10,status:"complete"});
  let grouping;
  chrome.tabs.group=async params=>{ grouping=params; return 4; };
  chrome.tabGroups={update:async()=>{}};
  chrome.tabs.get=async id=>id===tab.id?tab:opened;
  await command("open","open",{channel,url:tab.url});
  for (let i=0;i<50 && port.sent.at(-1).id!=="open";i++)
    await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(port.sent.at(-1).ok,true);
  assert.equal(opened.windowId,tab.windowId);
  assert.deepEqual(grouping,{tabIds:[opened.id],createProperties:{windowId:tab.windowId}});
  assert.equal(opened.active,false);
  await command("new","read",{channel});
  assert.equal(scripts.at(-1).target.tabId,opened.id);
});

test("minimized and unfocused automatic windows keep reads available but defer foreground operations",async t=>{
  const {chrome,tab,port,ui,command,scripts}=await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel="4".repeat(32);
  await command("start","start",{channel,chromeYolo:true});
  let resized=0;
  chrome.windows.update=async()=>{ resized++; return {width:800,height:600}; };
  chrome.windows.onFocusChanged.emit(chrome.windows.WINDOW_ID_NONE);
  for (const state of ["minimized","normal"]) {
    chrome.windows.getLastFocused=async()=>({id:tab.windowId,focused:false,state});
    await command("read","read",{channel});
    assert.equal(scripts.at(-1).target.tabId,tab.id);
    await command("resize","resize",{width:800,height:600,channel});
    assert.equal(resized,0);
    assert.match(port.sent.at(-1).error,/in front/);
    await command("capture","screenshot",{channel});
    assert.match(port.sent.at(-1).error,/in front/);
  }
  assert.equal(scripts.length,2);
});

test("only a focused toolbar popup on the same selected tab can account for window focus during review",async t=>{
  const {chrome,tab,port,ui,command}=await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel="8".repeat(32);
  await command("start","start",{channel});
  let resized=0;
  chrome.windows.update=async()=>{ resized++; return {width:800,height:600}; };
  const popup={focused:true, tabId:tab.id, windowId:tab.windowId};
  const cases=[null, {...popup, focused:false}, {...popup, tabId:77}, {...popup, windowId:6}, popup];
  for (const reply of cases) {
    chrome.windows.getLastFocused=async()=>({id:tab.windowId,state:"normal",focused:true});
    await command("size","resize",{width:800,height:600,channel});
    const {token}=(await ui({ui:"status"})).pending;
    chrome.windows.getLastFocused=async()=>({id:tab.windowId,state:"normal",focused:false});
    chrome.runtime.sendMessage=async msg=>msg.event==="shared-tab-focus" ? reply : undefined;
    await ui({ui:"decision",token,allow:true});
    assert.equal(port.sent.at(-1).ok,reply===popup);
  }
  assert.equal(resized,1);
});

test("switching away during foreground review cancels only the review and keeps the background task pinned",async t=>{
  const {chrome,tab,port,ui,command,scripts,onActivated}=await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel="5".repeat(32);
  await command("start","start",{channel});
  await command("read","read",{channel});
  await command("file","upload",{channel,ref:"item"});
  const {token}=(await ui({ui:"status"})).pending;
  tab.active=false;
  onActivated.emit({windowId:tab.windowId,tabId:9});
  assert.equal(port.sent.at(-1).id,"file");
  assert.match(port.sent.at(-1).error,/review/i);
  assert.equal((await ui({ui:"decision",token,allow:true})).ok,false);
  await command("resume","read",{channel});
  assert.equal(port.sent.at(-1).ok,true);
  assert.equal(scripts.at(-1).target.tabId,tab.id);
  assert.equal(scripts.some(s=>s.phase==="apply"),false);
});

test("closing unrelated tabs does not revoke the target and closing it never follows the active tab",async t=>{
  const {chrome,tab,port,ui,command,scripts}=await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel="6".repeat(32);
  await command("start","start",{channel});
  chrome.tabs.onRemoved.emit(17);
  await command("first","read",{channel});
  assert.equal(scripts.at(-1).target.tabId,tab.id);
  chrome.tabs.onRemoved.emit(tab.id);
  chrome.tabs.query=async()=>[{...tab,id:18}];
  await command("closed","read",{channel});
  assert.match(port.sent.at(-1).error,/tab_select/);
  assert.equal(scripts.length,1);
});

test("automatic reconnect cannot replay a stale decision or carry the old target to the new host",async t=>{
  const {chrome,port,ui,command,scripts,alarm,retries}=await controls(t,{automatic:true});
  chrome.permissions.enabled=true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel="7".repeat(32);
  await command("start","start",{channel});
  await command("read","read",{channel});
  await command("change","click",{channel,ref:"item"});
  const {token}=(await ui({ui:"status"})).pending;
  const next={onMessage:event(),onDisconnect:event(),sent:[],
    postMessage(message){this.sent.push(message);},disconnect(){}};
  chrome.runtime.connectNative=()=>next;
  port.onDisconnect.emit();
  assert.ok(retries.includes("codex-automatic-reconnect"));
  alarm.emit({name:"codex-automatic-reconnect"});
  await turn();
  next.onMessage.emit({type:"ready"});
  assert.equal((await ui({ui:"status"})).online,true);
  assert.equal((await ui({ui:"decision",token,allow:true})).ok,false);
  await command("old","read",{channel});
  next.onMessage.emit({type:"command",id:"new",op:"read",channel});
  await turn();
  assert.match(next.sent.at(-1).error,/tab_list/);
  assert.equal(scripts.length,2);
  assert.equal(scripts.some(s=>s.phase==="apply"),false);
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
