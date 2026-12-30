import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {after, before, test} from "node:test";
import {chromium} from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import {operatePage} from "../../extension/shared-tab/page.mjs";
import * as form from "../../extension/shared-tab/form.mjs";

const origin = "https://forms.example";
let browser;
before(async () => { browser = await chromium.launch({channel:"chromium", headless:true, chromiumSandbox:true}); });
after(async () => { await browser?.close(); });

async function fixture(t, html, script) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route("**/*", route => route.fulfill({contentType:"text/html; charset=utf-8",body:"<!doctype html>" + html}));
  await page.addInitScript({content:"globalThis.testOperation = " + operatePage.toString()});
  await page.goto(origin);
  if (script) await page.evaluate(script);
  const run = (phase, command = {}) =>
    page.evaluate(args => window.testOperation(...args), [origin,"session",phase,command,false,false]);
  const read = async () => (await run("read",{op:"read"})).data.controls;
  const state = {valid:true, sent:[], before:null};
  const ctx = {valid:() => state.valid, async page(phase, request) {
    if (phase === "apply") { state.sent.push(request); await state.before?.(request); }
    return run(phase,request);
  }};
  // Turns {label: entry} into the fields of one tab_form call.
  const fields = async entries => {
    const controls = await read();
    return entries.map(([label,entry]) => {
      const control = controls.find(item => item.label === label);
      assert.ok(control,"listed: " + label);
      return {ref:control.ref,...entry};
    });
  };
  const fill = async (entries, command) => form.run(ctx,command ?? {fields:await fields(entries)});
  const values = () => page.evaluate(() => {
    const found = {};
    const visit = root => {
      for (const el of root.querySelectorAll("*")) {
        if (el.shadowRoot) visit(el.shadowRoot);
        if (el.matches("input,textarea,select")) found[el.id] = ["checkbox","radio"].includes(el.type) ? el.checked : el.value;
        else if (el.matches("[contenteditable]")) found[el.id] = el.innerText.trim();
        else if (el.matches("[aria-checked]")) found[el.id] = el.getAttribute("aria-checked");
      }
    };
    visit(document);
    return found;
  });
  return {page,run,read,ctx,state,fields,fill,values};
}
const statuses = result => result.data.fields.map(field => field.status);

test("one call fills native fields, dropdowns, ticks and radios in order without submitting", async t => {
  const {page,fill,values,ctx,fields} = await fixture(t,`<form action="/save">
    <label>Name <input id="name"></label><label>Notes <textarea id="notes"></textarea></label>
    <label>Start <input type="date" id="start"></label>
    <label>Size <select id="size"><option>Small</option><option>Large</option></select></label>
    <label><input type="checkbox" id="news"> News</label><label><input type="checkbox" id="post" checked> Post</label>
    <label><input type="checkbox" id="keep" checked> Keep</label>
    <label><input type="radio" name="colour" id="red" checked> Red</label><label><input type="radio" name="colour" id="blue"> Blue</label>
    <div role="switch" tabindex="0" id="mute" aria-checked="false">Mute</div><button>Save</button></form>`,() => {
    window.submitted = 0;
    document.querySelector("form").onsubmit = event => { event.preventDefault(); window.submitted++; };
    const mute = document.querySelector("#mute");
    mute.onclick = () => mute.setAttribute("aria-checked",String(mute.getAttribute("aria-checked") !== "true"));
  });
  const entries = [["Name",{text:"Ada Lovelace"}],["Notes",{text:"Line one\nLine two"}],["Start",{text:"2026-12-30"}],
    ["Size",{option:"Large"}],["News",{checked:true}],["Post",{checked:false}],["Keep",{checked:true}],["Blue",{checked:true}],["Mute",{checked:true}]];
  const command = {fields:await fields(entries)};
  const prepared = await form.prepare(ctx,command);
  assert.equal(prepared.ok,true,prepared.error);
  assert.equal(prepared.data.label,"Fill 9 fields");
  assert.equal(prepared.data.external,false);
  assert.deepEqual(prepared.data.fields.slice(0,6),[{label:"Name",value:"Ada Lovelace"},{label:"Notes",value:"Line one\nLine two"},
    {label:"Start",value:"2026-12-30"},{label:"Size",value:"Large"},{label:"News",value:"Checked"},{label:"Post",value:"Unchecked"}]);
  assert.equal("context" in prepared.data,false);
  assert.equal((await values()).name,"","prepare changes nothing");
  const result = await fill(null,command);
  assert.equal(result.data.status,"filled",JSON.stringify(result));
  assert.deepEqual(statuses(result),["done","done","done","done","done","done","unchanged","done","done"]);
  assert.equal(result.data.done,9);
  assert.doesNotMatch(JSON.stringify(result),/Ada Lovelace|Line one/);
  assert.deepEqual(await values(),{name:"Ada Lovelace",notes:"Line one\nLine two",start:"2026-12-30",size:"Large",
    news:true,post:false,keep:true,red:false,blue:true,mute:"true"});
  assert.equal(await page.evaluate(() => window.submitted),0);
  const again = await form.run(ctx,command);
  assert.equal(again.ok,false,"references end with the form");
});

test("the review carries each draft in full and names a destination on another site", async t => {
  const {ctx,fields} = await fixture(t,'<form action="https://collect.example.net/x?PRIVATE"><label>Notes <textarea></textarea></label></form>');
  const {data} = await form.prepare(ctx,{fields:await fields([["Notes",{text:"a".repeat(500)}]])});
  assert.equal(data.fields[0].value,"a".repeat(500));
  assert.equal(data.external,true);
  assert.equal(data.context,"This form submits to https://collect.example.net");
});

test("controlled inputs keep what was typed, and a value they put back is reported", async t => {
  // The tracked instance property is how React notices that a value changed.
  const controlled = () => {
    window.state = {};
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value");
    for (const input of document.querySelectorAll("input")) {
      let tracked = input.value;
      Object.defineProperty(input,"value",{configurable:true, get() { return native.get.call(this); },
        set(value) { tracked = String(value); native.set.call(this,value); }});
      input.addEventListener("input",() => {
        const value = native.get.call(input);
        if (value === tracked) return;
        tracked = value;
        if (input.id === "good") { window.state.good = value; return; }
        const wait = {soon:0,late:30,later:120}[input.id];
        setTimeout(() => { input.value = ""; },wait);
      });
    }
  };
  const html = '<label>Good <input id="good"></label><label>Soon <input id="soon"></label><label>Late <input id="late"></label><label>Later <input id="later"></label><label>After <input id="after"></label>';
  for (const label of ["Soon","Late"]) {
    const {page,fill,values} = await fixture(t,html,controlled);
    const result = await fill([["Good",{text:"yes"}],[label,{text:"PRIVATE"}],["After",{text:"never"}]]);
    assert.equal(result.data.status,"incomplete");
    assert.deepEqual(statuses(result),["done","failed","not_attempted"],label);
    assert.match(result.data.fields[1].reason,/did not keep/);
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
    assert.equal(await page.evaluate(() => window.state.good),"yes");
    assert.equal((await values()).after,"");
  }
  const late = await fixture(t,html,controlled);
  const result = await late.fill([["Later",{text:"gone"}]]);
  assert.deepEqual(statuses(result),["failed"],"the last look catches a slower revert");
});

test("a tick the site refuses is not reported as done", async t => {
  const {fill} = await fixture(t,'<label><input type="checkbox"> Locked choice</label>',
    () => document.querySelector("input").addEventListener("click",event => event.preventDefault()));
  const result = await fill([["Locked choice",{checked:true}]]);
  assert.deepEqual(statuses(result),["failed"]);
});

test("rich text editors and shadow fields follow the same rules as tab_fill", async t => {
  const {fill,values} = await fixture(t,'<div role="textbox" id="body" aria-label="Body" contenteditable="true"></div><div id="host"></div>',() => {
    document.querySelector("#host").attachShadow({mode:"open"}).innerHTML =
      '<label>City <input id="city"></label><label><input type="checkbox" id="terms"> Terms</label>';
  });
  const result = await fill([["Body",{text:"Hello there"}],["City",{text:"Ryde"}],["Terms",{checked:true}]]);
  assert.equal(result.data.status,"filled",JSON.stringify(result));
  assert.deepEqual(await values(),{body:"Hello there",city:"Ryde",terms:true});
});

const dependent = `<label>Country <select id="country"><option>Choose</option><option>Iran</option></select></label>
  <label>City <select id="city"><option>Choose</option></select></label><label>Street <input id="street"></label>`;
for (const wait of [0,400]) test("a dropdown that loads after an earlier field is filled, options arriving after " + wait + " ms", async t => {
  const {fill,values} = await fixture(t,dependent,`document.querySelector("#country").onchange = () => {
    const load = () => { document.querySelector("#city").innerHTML = "<option>Choose</option><option>Shiraz</option>"; };
    ${wait} ? setTimeout(load,${wait}) : load();
  }`);
  const result = await fill([["Country",{option:"Iran"}],["City",{option:"Shiraz"}],["Street",{text:"Hafez"}]]);
  assert.equal(result.data.status,"filled",JSON.stringify(result));
  assert.equal((await values()).city,"Shiraz");
});

test("a first dropdown without the option refuses the form", async t => {
  const {fill,values} = await fixture(t,dependent);
  const result = await fill([["City",{option:"Shiraz"}],["Street",{text:"Hafez"}]]);
  assert.equal(result.ok,false);
  assert.match(result.error,/Field 1 \(City\).*Nothing was changed/);
  assert.equal((await values()).street,"");
});

test("a protected, stale, submitting or unsupported field refuses the whole form before any change", async t => {
  const html = `<form><label>Name <input id="name"></label><label>Other <input id="other"></label>
    <button role="switch" aria-checked="false">Alerts</button><button>Send</button></form><a href="/next">Next page</a>
    <label><input type="radio" id="one" checked> One</label>`;
  const cases = [
    [[["Name",{text:"x"}],["Send",{checked:true}]],/Field 2 \(Send\).*submits or resets/],
    [[["Name",{text:"x"}],["Alerts",{checked:true}]],/submits or resets/],
    [[["Name",{text:"x"}],["Next page",{checked:true}]],/checkbox/],
    [[["Name",{text:"x"}],["One",{checked:false}]],/radio button cannot be cleared/],
    [[["Name",{text:"x"}],["One",{option:"One"}]],/checked:true/],
    [[["Name",{text:"x"}],["Other",{checked:true}]],/checkbox/],
    [[["Name",{text:"SECRET\nline"}]],/single line.*Nothing was changed/],
  ];
  for (const [entries,message] of cases) {
    const {fill,values,state} = await fixture(t,html);
    const result = await fill(entries);
    assert.equal(result.ok,false,String(message));
    assert.match(result.error,message);
    assert.doesNotMatch(result.error,/SECRET/);
    assert.equal(state.sent.length,0);
    assert.equal((await values()).name,"");
  }
  for (const change of [
    () => document.querySelector("#other").setAttribute("aria-label","Card number"),
    () => document.querySelector("#other").setAttribute("aria-label","Buy now"),
    () => document.querySelector("#other").remove(),
    () => document.querySelector("#other").readOnly = true,
    () => document.body.insertAdjacentHTML("beforeend",'<input type="password">'),
  ]) {
    const {page,fields,ctx,values,state} = await fixture(t,html);
    const command = {fields:await fields([["Name",{text:"x"}],["Other",{text:"PRIVATE"}]])};
    await page.evaluate(change);
    for (const attempt of [form.prepare,form.run]) {
      const result = await attempt(ctx,command);
      assert.equal(result.ok,false,change.toString());
      assert.doesNotMatch(result.error,/PRIVATE/);
    }
    assert.equal(state.sent.length,0);
    assert.equal((await values()).name,"");
  }
  const {ctx,fields,values} = await fixture(t,html);
  const [name] = await fields([["Name",{text:"x"}]]);
  const unknown = await form.run(ctx,{fields:[name,{ref:"ctrl_missing",text:"y"}]});
  assert.match(unknown.error,/Field 2: This control is unknown or expired/);
  assert.equal((await values()).name,"");
});

test("a field that changes for another reason stops the form there", async t => {
  const {fill,values} = await fixture(t,'<label>One <input id="one"></label><label id="second">Two <input id="two"></label><label>Three <input id="three"></label>',() => {
    document.querySelector("#one").onchange = () => document.querySelector("#two").setAttribute("aria-label","Delivery note");
  });
  const result = await fill([["One",{text:"a"}],["Two",{text:"b"}],["Three",{text:"c"}]]);
  assert.deepEqual(statuses(result),["done","failed","not_attempted"]);
  assert.match(result.data.fields[1].reason,/changed/);
  assert.deepEqual(await values(),{one:"a",two:"",three:""});
});

test("a protected field appearing midway stops the form and is never filled", async t => {
  const {fill,values} = await fixture(t,'<label>One <input id="one"></label><label>Two <input id="two"></label>',() => {
    document.querySelector("#one").onchange = () => document.body.insertAdjacentHTML("beforeend",'<input type="password">');
  });
  const result = await fill([["One",{text:"a"}],["Two",{text:"b"}]]);
  assert.equal(result.data.status,"incomplete");
  assert.deepEqual(statuses(result),["failed","not_attempted"]);
  assert.match(result.data.fields[0].reason,/Check the result/);
  assert.equal((await values()).two,"");
});

test("navigation midway stops the form and touches nothing else", async t => {
  for (const change of ['history.pushState({}, "", "/next")','location.assign("/next")']) {
    const {fill,values,state} = await fixture(t,'<label>One <input id="one"></label><label>Two <input id="two"></label>',
      `document.querySelector("#one").onchange = () => { ${change}; }`);
    const result = await fill([["One",{text:"a"}],["Two",{text:"b"}]]);
    assert.equal(result.data.status,"incomplete",change);
    assert.ok(["failed","unknown"].includes(statuses(result)[0]),change);
    assert.match(result.data.fields[0].reason,/check/i,change);
    assert.equal(statuses(result)[1],"not_attempted",change);
    assert.equal(state.sent.length,1);
    await delay(50);
    assert.equal((await values()).two,"");
  }
});

test("Stop midway ends the form before the next field", async t => {
  const {fill,values,state} = await fixture(t,'<label>One <input id="one"></label><label>Two <input id="two"></label>');
  state.before = () => { state.valid = false; };
  const result = await fill([["One",{text:"a"}],["Two",{text:"b"}]]);
  assert.deepEqual(statuses(result),["done","failed"]);
  assert.match(result.data.fields[1].reason,/Stopped/);
  assert.equal(state.sent.length,1);
  assert.equal((await values()).two,"");
});

test("a lost answer is never retried", async t => {
  const {ctx,fields,state} = await fixture(t,'<label>One <input></label><label>Two <input></label>');
  const page = ctx.page;
  ctx.page = async (phase, request) => {
    const answer = await page(phase,request);
    if (phase === "apply") throw Error("lost");
    return answer;
  };
  const result = await form.run(ctx,{fields:await fields([["One",{text:"a"}],["Two",{text:"b"}]])});
  assert.deepEqual(statuses(result),["unknown","not_attempted"]);
  assert.equal(state.sent.length,1);
});

// The real worker drives the same page, so the review, the form and the ranked
// locate are exercised through their actual message path.
function event() {
  const listeners = [];
  return {addListener:fn => listeners.push(fn), emit:(...args) => listeners.map(fn => fn(...args))};
}
async function worker(t, html) {
  const {page} = await fixture(t,html);
  const tab = {id:1,windowId:5,active:true,url:origin+"/",status:"complete"};
  const port = () => ({onMessage:event(),onDisconnect:event(),sent:[],postMessage(message){this.sent.push(message);},disconnect(){}});
  const background = port(), chat = port(), onMessage = event();
  const prefix = "chrome-extension://napjlmnohemcckhlcdjamdppcpheajaa/";
  let opens = 0;
  const previous = globalThis.chrome;
  globalThis.chrome = {
    commands:{onCommand:event()},
    alarms:{onAlarm:event(),clear:async()=>{},create:async()=>{}},
    runtime:{id:"napjlmnohemcckhlcdjamdppcpheajaa",getURL:file => prefix+file,onMessage,sendMessage:async()=>{},
      onStartup:event(),onInstalled:event(),connectNative:() => opens++ ? chat : background},
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{},openPopup:async()=>{}},
    tabs:{query:async()=>[tab],get:async()=>tab,onUpdated:event(),onActivated:event(),onReplaced:event(),onRemoved:event(),onDetached:event()},
    windows:{getLastFocused:async()=>({id:5,state:"normal"}),onFocusChanged:event(),WINDOW_ID_NONE:-1},
    scripting:{async executeScript({args,files}) {
      if (files || typeof args[0] === "string" && args.length !== 7) return [{documentId:"doc1",frameId:0}];
      const result = await page.evaluate(input => window.testOperation(...input),args.slice(0,6));
      return [{documentId:"doc1",frameId:0,result}];
    }},
  };
  await import("../../extension/shared-tab/worker.mjs?instance=" + crypto.randomUUID());
  background.onMessage.emit({type:"ready"});
  const sender = {id:globalThis.chrome.runtime.id,url:prefix+"popup.html"};
  const ui = request => new Promise(resolve => onMessage.emit({tabId:1,origin,...request},sender,resolve));
  t.after(async () => {
    await ui({ui:"stop"});
    if (previous) globalThis.chrome = previous; else delete globalThis.chrome;
  });
  assert.ok((await ui({ui:"share",code:"01234567"})).ok);
  chat.onMessage.emit({type:"paired"});
  let count = 0;
  const answer = async id => {
    for (let i = 0; i < 300; i++) {
      const found = chat.sent.find(message => message.id === id);
      if (found) return found;
      await delay(10);
    }
    assert.fail("no answer");
  };
  const send = (op, extra = {}) => {
    const id = "c" + ++count;
    chat.onMessage.emit({type:"command",id,op,...extra});
    return id;
  };
  const call = (op, extra) => answer(send(op,extra));
  const review = async () => {
    for (let i = 0; i < 300; i++) {
      const {pending} = await ui({ui:"status"});
      if (pending) return pending;
      await delay(10);
    }
    assert.fail("no review");
  };
  return {page,ui,send,call,answer,review};
}

test("the worker reviews a form once and returns the per-field result", async t => {
  const {page,ui,send,call,answer,review} = await worker(t,'<label>Name <input></label><label><input type="checkbox"> News</label>');
  const {data} = await call("read");
  const fields = [{ref:data.controls[0].ref,text:"Ada"},{ref:data.controls[1].ref,checked:true}];
  const id = send("form",{fields});
  const pending = await review();
  assert.equal(pending.label,"Fill 2 fields");
  assert.equal(await page.locator("input").first().inputValue(),"");
  await ui({ui:"decision",token:pending.token,allow:true});
  const reply = await answer(id);
  assert.equal(reply.ok,true,reply.error);
  assert.equal(reply.data.status,"filled");
  assert.equal(await page.locator("input").first().inputValue(),"Ada");
});

test("tab_locate keeps literal matches and ranks the safe list for descriptions", async t => {
  const {call,ui,send,review,answer} = await worker(t,`<article><h3>Red pen</h3><button>Add to basket</button></article>
    <article><h3>Blue pen</h3><button>Add to basket</button></article><button>Buy now</button><button>Settings</button>
    <label>Card number <input></label>`);
  const literal = await call("locate",{query:"settings"});
  assert.deepEqual(literal.data.controls.map(item => [item.label,item.match]),[["Settings",undefined]]);
  const ranked = await call("locate",{query:"add to cart on the blue pen"});
  assert.equal(ranked.data.controls[0].match,"close");
  assert.match(ranked.data.controls[0].context,/Blue pen/);
  assert.equal(ranked.data.text,"");
  for (const query of ["purchase it now please","credit card entry"]) {
    const found = await call("locate",{query});
    assert.ok(found.data.controls.every(item => !/buy|card/i.test(item.label)),query);
  }
  const nothing = await call("locate",{query:"volume slider"});
  assert.deepEqual(nothing.data.controls,[]);
  assert.match(nothing.data.note,/tab_read|screenshot/);
  // A reference from a ranked result works like any other.
  const gear = await call("locate",{query:"gear"});
  const id = send("click",{ref:gear.data.controls[0].ref});
  const pending = await review();
  assert.equal(pending.label,"Settings");
  await ui({ui:"decision",token:pending.token,allow:false});
  assert.equal((await answer(id)).ok,false);
});
