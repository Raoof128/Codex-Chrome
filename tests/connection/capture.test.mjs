import assert from "node:assert/strict";
import {setImmediate as turn} from "node:timers/promises";
import test from "node:test";

// The worker is real. Chrome, the page and the canvas are fakes, so these tests
// cover ordering, size limits, coordinates and failure paths.
function event() {
  const listeners = [];
  return {addListener: fn => listeners.push(fn), emit: (...args) => listeners.map(fn => fn(...args))};
}

const origin = "https://shop.example";
const channel = "a".repeat(32);

async function harness(t, {yolo = true, viewport = [1000, 700], dpr = 1, blob = () => 1000} = {}) {
  const tab = {id:1,windowId:5,active:false,url:origin+"/pens",status:"complete"};
  const port = () => ({onMessage:event(), onDisconnect:event(), sent:[], postMessage(message) { this.sent.push(message); }, disconnect() {}});
  const standby = port(), auto = port(), manual = port();
  const onMessage = event(), onUpdated = event();
  const log = [], canvases = [], shots = [], downloads = [];
  const page = {doc:"doc1", viewport, scroll:[0,0], boxes:[], frames:[], children:0, others:0, zoom:1, fail:null, answers:[]};
  let opens = 0;
  const prefix = "chrome-extension://napjlmnohemcckhlcdjamdppcpheajaa/";
  const chrome = {
    commands:{onCommand:event()},
    alarms:{onAlarm:event(), clear:async () => {}, create:async () => {}},
    runtime:{id:"napjlmnohemcckhlcdjamdppcpheajaa", getURL:f => prefix + f, onMessage, sendMessage:async () => {},
      onStartup:event(), onInstalled:event(), getManifest:() => ({version:"0"}),
      connectNative:() => [standby, auto][opens++] ?? manual},
    action:{setBadgeText:async () => {}, setBadgeBackgroundColor:async () => {}, openPopup:async () => {}},
    tabs:{query:async () => [tab], get:async () => tab, getZoom:async () => page.zoom,
      sendMessage:async (id, message) => { log.push(message.companionHud); return {ok:true}; }, onUpdated, onActivated:event(), onReplaced:event(),
      onRemoved:event(), onDetached:event(), captureVisibleTab:async () => { log.push("visibleTab"); return "data:image/jpeg;base64,/9j/"; }},
    windows:{getLastFocused:async () => ({id:5,state:"normal",focused:true}), onFocusChanged:event(), WINDOW_ID_NONE:-1},
    permissions:{onAdded:event(), onRemoved:event(), contains:async () => true},
    // Default preferences, so the on-page display is on.
    storage:{local:{get:async () => ({}), set:async () => {}}, managed:{get:async () => ({})}, onChanged:event()},
    downloads:{download:async item => { downloads.push(item); }},
    debugger:{onEvent:event(), onDetach:event(),
      attach:async () => { log.push("attach"); }, detach:async () => { log.push("detach"); },
      sendCommand:async (target, method, params) => {
        if (method !== "Page.captureScreenshot") return {};
        log.push("shot");
        shots.push(params);
        if (page.shot) return page.shot(params);
        return {data:"/9j/"};
      }},
    scripting:{executeScript:async ({target, func, args, files}) => {
      if (files) return [{documentId:page.doc, frameId:0}];
      if (!args) return [{documentId:page.doc, frameId:0}];
      const phase = args[2];
      if (target.allFrames) { log.push("frames"); return page.answers; }
      log.push(phase);
      if (target.documentIds && target.documentIds[0] !== page.doc) throw Error("No document.");
      const result = page.fail ? {ok:false,error:page.fail} : {ok:true, data:phase === "read" ? {} :
        structuredClone({viewport:page.viewport, scroll:page.scroll, dpr:dpr * page.zoom, boxes:page.boxes,
          frames:page.frames, children:page.children, others:page.others})};
      return [{documentId:page.doc, frameId:0, result}];
    }},
  };
  const previous = {chrome:globalThis.chrome, OffscreenCanvas:globalThis.OffscreenCanvas, createImageBitmap:globalThis.createImageBitmap};
  globalThis.chrome = chrome;
  globalThis.createImageBitmap = async () => {
    const clip = shots.at(-1)?.clip;
    const ratio = page.ratio ?? (clip ? clip.scale * dpr : dpr * page.zoom);
    const [width, height] = clip ? [clip.width, clip.height] : page.viewport;
    return {width:width * ratio, height:height * ratio, close() {}};
  };
  globalThis.OffscreenCanvas = class {
    constructor(width, height) {
      Object.assign(this, {width, height, draws:[], fills:[], qualities:[]});
      canvases.push(this);
    }
    getContext() {
      const canvas = this;
      const noop = () => {};
      return {save:noop, restore:noop, beginPath:noop, clip:noop, moveTo:noop, lineTo:noop, stroke:noop,
        strokeRect:noop, fillText:noop, fillRect:noop, fill:noop,
        rect:(...box) => canvas.fills.push(box), drawImage:(bitmap, ...args) => canvas.draws.push(args)};
    }
    async convertToBlob({quality}) {
      this.qualities.push(quality);
      return new Blob([new Uint8Array(blob(this.width, this.height, quality))]);
    }
  };
  await import("../../extension/shared-tab/worker.mjs?instance=" + crypto.randomUUID());
  standby.onMessage.emit({type:"ready"});
  const sender = {id:chrome.runtime.id, url:prefix + "popup.html"};
  const ui = request => new Promise(resolve => onMessage.emit({tabId:tab.id,origin,...request}, sender, resolve));
  t.after(async () => {
    globalThis.chrome = chrome;
    try { await ui({ui:"stop"}); }
    finally {
      for (const [key, value] of Object.entries(previous))
        if (value) globalThis[key] = value; else delete globalThis[key];
    }
  });
  await turn();
  auto.onMessage.emit({type:"ready"});
  const results = id => auto.sent.find(message => message.id === id && message.type === "result");
  async function send(id, op, extra = {}, tick) {
    auto.onMessage.emit({type:"command", channel, id, op, ...(op === "start" ? {chromeYolo:yolo} : {}), ...extra});
    for (let i = 0; i < 3000; i++) {
      await turn();
      if (results(id)) return results(id);
      if (tick) tick();
      else await new Promise(resolve => setTimeout(resolve, 1));
      if (!yolo && i === 50 && op !== "start") return null;
    }
    assert.fail("No result for " + op);
  }
  assert.equal((await send("start", "start")).ok, true);
  return {chrome, tab, page, log, shots, canvases, downloads, send, ui, results, onUpdated, manual, onMessage};
}

test("the first call captures a background tab without activating it or reading it first", async t => {
  const {send, log, shots} = await harness(t);
  const result = await send("one", "screenshot");
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.data, {width:1000, height:700, viewport:[1000,700], scale:1, covered:0, jpeg:result.data.jpeg});
  assert.equal(shots[0].clip, undefined);
  assert.equal(log.includes("visibleTab"), false);
  // Guarded read first and debugger second. Once the display is up, it leaves
  // before the measurements and returns after them.
  assert.ok(log.indexOf("read") < log.indexOf("attach"), log.join());
  await turn();
  log.length = 0;
  assert.equal((await send("two", "screenshot")).ok, true);
  const order = ["read","conceal","prepare","shot","reveal"].map(step => log.indexOf(step));
  assert.deepEqual(order, order.toSorted((a, b) => a - b));
  assert.ok(order.every(at => at >= 0), log.join());
});

test("a protected page refuses before the debugger attaches", async t => {
  const {send, page, log} = await harness(t);
  page.fail = "This page contains a protected field (password).";
  const result = await send("one", "screenshot");
  assert.deepEqual([result.ok, result.error], [false, page.fail]);
  assert.equal(log.includes("attach"), false);
  assert.equal(log.includes("shot"), false);
});

test("quality drops before scale, and scale drops only when the size limit forces it", async t => {
  const quality = await harness(t, {blob:(w, h, q) => q <= 0.45 ? 80000 : 100000});
  const first = await quality.send("one", "screenshot");
  assert.equal(first.data.scale, 1);
  assert.deepEqual(quality.canvases[0].qualities, [0.75, 0.6, 0.45]);

  const size = await harness(t, {blob:w => w < 800 ? 80000 : 100000});
  const second = await size.send("two", "screenshot");
  assert.deepEqual([second.data.width, second.data.height, second.data.scale], [700, 490, 0.7]);
});

test("an image that never fits the limit fails without sending bytes", async t => {
  const {send} = await harness(t, {blob:() => 95000});
  const result = await send("one", "screenshot");
  assert.equal(result.ok, false);
  assert.match(result.error, /smaller rectangle/);
});

test("large viewports stay inside the model image budget and report their scale", async t => {
  const {send} = await harness(t, {viewport:[2560,1330], dpr:2});
  const {data} = await send("one", "screenshot");
  assert.ok(data.width <= 2000 && Math.ceil(data.width / 28) * Math.ceil(data.height / 28) <= 4784);
  assert.ok(data.scale < 1);
  assert.ok(Math.abs(data.width / data.scale - 2560) < 1);
});

test("a zoom renders up to three times, clipped in document coordinates, and covers in image space", async t => {
  const {send, page, shots, canvases} = await harness(t, {dpr:1});
  page.scroll = [0, 500];
  page.boxes = [[110,60,40,20], [900,600,10,10]];
  const {data} = await send("one", "screenshot", {x:100, y:50, width:200, height:100});
  assert.deepEqual([data.width, data.height, data.scale, data.region, data.covered], [600, 300, 3, [100,50,200,100], 1]);
  assert.deepEqual(shots[0].clip, {x:100, y:550, width:200, height:100, scale:3});
  // css = region origin + image px / scale, so the box at x=110 starts at image x=30.
  // The measured box grows by a four pixel margin.
  assert.deepEqual(canvases[0].fills[0], [18,18,144,84]);
});

test("a zoom the screen already resolves crops without re-rendering the page", async t => {
  const {send, shots, canvases} = await harness(t, {dpr:3});
  const {data} = await send("one", "screenshot", {x:100, y:50, width:200, height:100});
  assert.equal(data.scale, 3);
  assert.equal(shots[0].clip, undefined);
  assert.deepEqual(canvases[0].draws[0].slice(0, 4), [300,150,600,300]);
});

test("a rectangle outside the viewport is refused", async t => {
  const {send, shots} = await harness(t);
  const result = await send("one", "screenshot", {x:900, y:0, width:200, height:100});
  assert.match(result.error, /inside the viewport/);
  assert.equal(shots.length, 0);
});

test("covers that move or appear between measurements retry once, then refuse", async t => {
  const once = await harness(t);
  once.page.boxes = [[10,10,50,20]];
  once.page.shot = () => { once.page.boxes = [[10,100,50,20]]; return {data:"/9j/"}; };
  const settled = await once.send("one", "screenshot");
  assert.equal(settled.ok, true, settled.error);
  assert.equal(once.shots.length, 2);
  assert.deepEqual(once.canvases[0].fills, [[6,96,58,28]]);

  const moving = await harness(t);
  moving.page.shot = () => { moving.page.frames = [{index:0, box:[moving.shots.length,0,50,50]}]; return {data:"/9j/"}; };
  const result = await moving.send("two", "screenshot");
  assert.match(result.error, /kept changing/);
  assert.equal(moving.canvases.length, 0);
});

test("under page zoom the viewport is cropped, never clipped", async t => {
  const {send, page, shots, canvases} = await harness(t);
  Object.assign(page, {zoom:1.5, viewport:[667,467], boxes:[[110,60,40,20]]});
  const {data} = await send("one", "screenshot", {x:100, y:50, width:200, height:100});
  assert.equal(shots[0].clip, undefined);
  assert.equal(data.scale, 3);
  assert.deepEqual(canvases[0].draws[0].slice(0, 4).map(Math.round), [150,75,300,150]);
  assert.deepEqual(canvases[0].fills[0], [18,18,144,84]);
});

test("an image of the wrong size is refused", async t => {
  const {send, page, shots, canvases} = await harness(t);
  page.ratio = 1.1;
  const result = await send("one", "screenshot");
  assert.match(result.error, /unexpected image size/);
  assert.equal(shots.length, 2);
  assert.equal(canvases.length, 0);
});

test("a scroll during capture retries once, then fails", async t => {
  const once = await harness(t);
  once.page.shot = () => {
    if (once.shots.length === 1) once.page.scroll = [0, 40];
    return {data:"/9j/"};
  };
  assert.equal((await once.send("one", "screenshot")).ok, true);
  assert.equal(once.shots.length, 2);

  const always = await harness(t);
  await always.send("warm", "screenshot");
  always.shots.length = 0;
  always.log.length = 0;
  always.page.shot = () => { always.page.scroll = [0, always.shots.length]; return {data:"/9j/"}; };
  const result = await always.send("two", "screenshot");
  assert.match(result.error, /kept changing/);
  assert.equal(always.shots.length, 2);
  assert.equal(always.log.filter(step => step === "reveal").length, 2);
});

test("a navigation during capture never returns the old pixels", async t => {
  const {send, page, shots, tab, onUpdated, canvases} = await harness(t);
  page.shot = () => {
    if (shots.length === 1) {
      onUpdated.emit(tab.id, {status:"loading"}, tab);
      page.doc = "doc2";
    }
    return {data:"/9j/"};
  };
  const result = await send("one", "screenshot");
  assert.equal(result.ok, true, result.error);
  assert.equal(shots.length, 2);
  assert.equal(canvases.length, 1);
});

test("a stalled capture reports a failure, detaches and is not repeated", async t => {
  const {send, page, shots, log} = await harness(t);
  await send("warm", "screenshot");
  shots.length = 0;
  log.length = 0;
  page.shot = () => new Promise(() => {});
  t.mock.timers.enable({apis:["setTimeout"]});
  const result = await send("one", "screenshot", {}, () => t.mock.timers.tick(100));
  assert.equal(result.ok, false);
  assert.match(result.error, /did not return a screenshot/);
  assert.equal(shots.length, 1);
  assert.ok(log.includes("detach") && log.includes("reveal"));
});

test("frames are cleared only when every one answers, or when a same-origin path proves it", async t => {
  const answer = (frameId, data) => ({frameId, documentId:"f" + frameId, result:{ok:true, data:{safe:true, origin, path:null, children:0, others:0, ...data}}});
  const {send, page, canvases} = await harness(t);
  const run = async (answers, children = 2) => {
    canvases.length = 0;
    Object.assign(page, {answers, children, frames:[{index:0, box:[0,0,100,100]}, {index:1, box:[200,0,100,100]}]});
    const result = await send(crypto.randomUUID(), "screenshot");
    assert.equal(result.ok, true, result.error);
    return canvases[0].fills.map(box => box[0] + 4);
  };
  // Cross-origin frames: all answered and safe.
  assert.deepEqual(await run([answer(3), answer(4)]), []);
  // One never answered, so neither can be told apart.
  assert.deepEqual(await run([answer(3)]), [0, 200]);
  // Same-origin paths identify which frame is private.
  assert.deepEqual(await run([answer(3, {path:[[0,2]]}), answer(4, {path:[[1,2]], safe:false})]), [200]);
  // A nested frame that did not answer keeps its parent covered.
  assert.deepEqual(await run([answer(3, {path:[[0,2]], children:1}), answer(4, {path:[[1,2]]})]), [0]);
  // A path built from a different frame list is not trusted.
  assert.deepEqual(await run([answer(3, {path:[[0,1]]})]), [0, 200]);
  // Matching totals prove nothing when another element can host a document.
  page.others = 1;
  assert.deepEqual(await run([answer(3), answer(4)]), [0, 200]);
  page.others = 0;
  assert.deepEqual(await run([answer(3), answer(4, {others:1})]), [0, 200]);
});

test("a YOLO save needs no foreground", async t => {
  const {send, downloads, log} = await harness(t);
  const result = await send("one", "screenshot", {save:true});
  assert.equal(result.ok, true, result.error);
  assert.equal(downloads[0].filename, "Codex-screenshot.jpg");
  assert.equal(log.includes("visibleTab"), false);
});

test("a reviewed capture waits for the user and refuses a different document", async t => {
  const {send, ui, results, page, shots, onUpdated, tab} = await harness(t, {yolo:false});
  tab.active = true;
  assert.equal(await send("one", "screenshot"), null);
  assert.equal(shots.length, 0);
  const {pending} = await ui({ui:"status"});
  assert.match(pending.context, /covered/);
  page.doc = "doc2";
  await ui({ui:"decision", token:pending.token, allow:true});
  assert.match(results("one").error, /page changed/);
  assert.equal(shots.length, 0);
});

test("manual code shares still need the tab in front and never attach the debugger", async t => {
  const {chrome, tab, ui, manual, log, page} = await harness(t);
  await ui({ui:"stop"});
  page.viewport = [1000,700];
  tab.active = true;
  assert.equal((await ui({ui:"share", code:"01234567"})).ok, true);
  manual.onMessage.emit({type:"paired"});
  await turn();
  const command = async (id, op) => {
    manual.onMessage.emit({type:"command", id, op});
    for (let i = 0; i < 20; i++) await turn();
  };
  log.length = 0;
  await command("read", "read");
  tab.active = false;
  await command("background", "screenshot");
  assert.match(manual.sent.at(-1).error, /in front/);
  assert.equal(log.includes("attach"), false);
  assert.equal(log.includes("visibleTab"), false);
});
