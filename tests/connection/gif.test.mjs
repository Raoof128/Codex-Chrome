import assert from "node:assert/strict";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {setTimeout as sleep} from "node:timers/promises";
import {after, before, test} from "node:test";
import {chromium} from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import {Client} from "../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js";
import {InMemoryTransport} from "../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js";
import {createSharedTabServer} from "../../spikes/connection/shared_tab_mcp.mjs";

const origin = "https://gif.example";
// Set to a folder to keep sample exports and their frames for a visual check.
const samples = process.env.GIF_SAMPLES;
let browser, source;
before(async () => {
  source = await readFile(new URL("../../extension/shared-tab/gif.mjs", import.meta.url), "utf8");
  browser = await chromium.launch({channel:"chromium", headless:true, chromiumSandbox:true});
});
after(async () => browser?.close());

// A synthetic shop page. Screenshots of it are the recording's frames.
const shop = `<!doctype html><meta charset=utf-8><style>
body{margin:0;font:16px sans-serif;background:#f6f7f9;color:#1d2430}
header{background:#16634b;color:#fff;padding:18px 32px;font-size:22px;font-weight:700}
main{padding:28px 32px;display:grid;grid-template-columns:1fr 1fr;gap:24px}
.card{background:#fff;border:1px solid #d5dae1;border-radius:10px;padding:18px}
input{font:16px sans-serif;padding:10px;width:80%;border:1px solid #9aa4b2;border-radius:6px}
button{font:600 16px sans-serif;background:#a0460b;color:#fff;border:0;border-radius:8px;padding:12px 22px}
.swatch{height:120px;border-radius:8px;background:linear-gradient(90deg,#c0392b,#f39c12,#27ae60,#2980b9,#8e44ad)}
</style><header>Sample Stationery</header><main>
<div class=card><h2>Fountain pen</h2><div class=swatch></div><p>Steel nib, five colours.</p><button id=add>Add to basket</button></div>
<div class=card><h2>Find a product</h2><input id=search placeholder=Search><p id=out>Basket: 0 items</p>
<div id=drag style="width:60px;height:60px;background:#2980b9;border-radius:8px"></div></div></main>`;

async function lab(t, size = {width:800, height:500}) {
  const page = await browser.newPage({viewport:size});
  t.after(() => page.close());
  await page.route("**/*", route => route.request().url().endsWith("/gif.mjs") ?
    route.fulfill({contentType:"text/javascript", body:source}) :
    route.fulfill({contentType:"text/html", body:shop}));
  await page.goto(origin);
  await page.evaluate(async () => {
    window.gif = await import("/gif.mjs");
    // Geometry lookups run in this page, as the isolated world would.
    window.chrome = {scripting:{executeScript:async ({func, args}) => [{result:func(...args)}]}};
    window.drawn = [];
    const fill = OffscreenCanvasRenderingContext2D.prototype.fillText;
    OffscreenCanvasRenderingContext2D.prototype.fillText = function(text, ...rest) {
      window.drawn.push(text);
      return fill.call(this, text, ...rest);
    };
    window.decode = async (bytes, at) => {
      const decoder = new ImageDecoder({data:bytes, type:"image/gif"});
      await decoder.completed;
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      const frames = [], pixels = [];
      for (let i = 0; i < track.frameCount; i++) {
        const {image} = await decoder.decode({frameIndex:i});
        const ctx = new OffscreenCanvas(image.displayWidth, image.displayHeight).getContext("2d");
        ctx.drawImage(image, 0, 0);
        frames.push({delay:image.duration / 1000, width:image.displayWidth, height:image.displayHeight});
        pixels.push((at ?? []).map(([x,y]) => [...ctx.getImageData(x, y, 1, 1).data].slice(0,3)));
        image.close();
      }
      return {frames, pixels, loop:track.repetitionCount};
    };
    // A frame source the test controls. Colour or text changes between frames.
    window.source = {status:"ok", tone:0, calls:0, busy:0, most:0};
    window.grab = async () => {
      const state = window.source;
      state.calls++;
      if (state.status !== "ok") return {status:state.status};
      state.most = Math.max(state.most, ++state.busy);
      const canvas = new OffscreenCanvas(state.width ?? 800, state.height ?? 500);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "rgb(200," + (200 - state.tone * 3) + ",120)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({type:"image/jpeg", quality:0.9});
      const url = await new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(blob);
      });
      state.busy--;
      return {status:"ok", url, viewport:[800,500]};
    };
    window.session = {tabId:1, key:"session", documentId:"doc1", recording:null};
    window.notices = 0;
    window.start = () => window.gif.recordDemo(window.session, window.grab, () => window.notices++);
    // Force any waiting capture through, then wait for it.
    window.settle = async () => {
      await window.gif.noteAction(window.session, {}, "key");
      await window.session.recording?.chain;
    };
  });
  return page;
}

test("identical views merge, changes crop and real delays survive a real decoder", async t => {
  const page = await lab(t);
  const result = await page.evaluate(async () => {
    const width = 160, height = 90;
    const flat = value => {
      const data = new Uint8Array(width * height * 4).fill(255);
      for (let i = 0; i < data.length; i += 4) { data[i] = value; data[i+1] = 90; data[i+2] = 40; }
      return data;
    };
    const first = flat(20), changed = first.slice();
    changed.set([0,0,255,255], (40 * width + 70) * 4);
    const bytes = window.gif.encodeGif([first, first.slice(), changed], width, height, [30, 40, 120]);
    const plain = window.gif.encodeGif([first], width, height);
    const out = await window.decode(bytes, [[0,0], [70,40]]);
    return {...out, size:bytes.length, plain:plain.length};
  });
  assert.equal(result.frames.length, 2);
  assert.deepEqual(result.frames.map(frame => frame.delay), [700, 1200]);
  assert.deepEqual([result.frames[0].width, result.frames[0].height], [160, 90]);
  assert.equal(result.loop, Infinity);
  assert.deepEqual(result.pixels[0], [[20,90,40], [20,90,40]]);
  assert.deepEqual(result.pixels[1], [[20,90,40], [0,0,255]]);
  // The second frame is one changed pixel, not another picture.
  assert.ok(result.size - result.plain < 60, String(result.size - result.plain));
});

test("noisy frames survive dictionary resets and code width changes", async t => {
  const page = await lab(t);
  const wrong = await page.evaluate(async () => {
    const width = 300, height = 200;
    let seed = 7;
    const frames = [0,1].map(() => {
      const data = new Uint8Array(width * height * 4).fill(255);
      // Sixteen exact colours in random order fill the dictionary quickly.
      for (let i = 0; i < data.length; i += 4) {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        data[i] = data[i+1] = data[i+2] = ((seed >> 16) & 15) * 16;
      }
      return data;
    });
    const at = [];
    for (let y = 0; y < height; y += 7) for (let x = 0; x < width; x += 7) at.push([x,y]);
    const out = await window.decode(window.gif.encodeGif(frames, width, height), at);
    return out.pixels.reduce((count, pixels, f) => count + pixels.filter((pixel, i) => {
      const [x,y] = at[i];
      return Math.abs(pixel[0] - frames[f][(y * width + x) * 4]) > 2;
    }).length, 0);
  });
  assert.equal(wrong, 0);
});

test("frames stay bounded, the oldest drop and captures never overlap", async t => {
  const page = await lab(t);
  const result = await page.evaluate(async () => {
    await window.start();
    for (let tone = 1; tone <= 60; tone++) {
      window.source.tone = tone;
      window.gif.noteView(window.session, "scroll", true);
      await window.settle();
    }
    const rec = window.session.recording;
    const held = rec.frames.length, bytes = rec.frames.reduce((n,f) => n + f.bytes.length, 0);
    const report = await window.gif.recordingAction(window.session, "stop");
    const made = await window.gif.exportGif(rec);
    const out = await window.decode(made.bytes, [[10,10]]);
    return {held, bytes, report, made:{...made, bytes:made.bytes.length}, first:out.pixels[0][0],
      count:out.frames.length, most:window.source.most, active:rec.active};
  });
  assert.equal(result.held, 50);
  assert.ok(result.bytes < 12 * 1024 ** 2);
  assert.equal(result.report.frames, 50);
  assert.ok(result.report.durationMs > 10_000);
  assert.equal(result.count, result.made.frames);
  assert.ok(result.made.bytes < 8 * 1024 ** 2);
  // Tones 0 to 10 were dropped, so the first frame is tone 11.
  assert.ok(Math.abs(result.first[1] - 167) <= 4, String(result.first));
  assert.equal(result.most, 1);
  assert.equal(result.active, false);
});

test("the heartbeat stores nothing new for an unchanged view", async t => {
  const page = await lab(t);
  await page.evaluate(() => window.start());
  await sleep(3500);
  const result = await page.evaluate(() => ({calls:window.source.calls, frames:window.session.recording.frames.length}));
  assert.ok(result.calls >= 3, String(result.calls));
  assert.equal(result.frames, 1);
});

test("unverified frames are skipped and counted, protected pages end the recording", async t => {
  const page = await lab(t);
  const result = await page.evaluate(async () => {
    window.source.status = "skip";
    let first = "";
    try { await window.start(); } catch (error) { first = error.message; }
    const left = window.session.recording;
    window.source.status = "ok";
    await window.start();
    window.source.status = "skip";
    window.gif.noteView(window.session, "navigate", true);
    await window.settle();
    const skipped = window.session.recording.skipped, held = window.session.recording.frames.length;
    // The label of a skipped view goes to the next verified one.
    window.source.status = "ok";
    window.source.tone = 9;
    window.gif.noteView(window.session, "read", true);
    await window.settle();
    const label = window.session.recording.frames.at(-1).overlay?.kind;
    window.source.status = "stop";
    window.gif.noteView(window.session, "read", true);
    await window.gif.noteAction(window.session, {}, "key");
    await new Promise(resolve => setTimeout(resolve, 100));
    return {first, left, skipped, held, label, after:window.session.recording, notices:window.notices};
  });
  assert.equal(result.first, "Capture unavailable.");
  assert.equal(result.left, null);
  assert.equal(result.skipped, 1);
  assert.equal(result.held, 1);
  assert.equal(result.label, "navigate");
  assert.equal(result.after, null);
  assert.equal(result.notices, 1);
});

test("overlays use only fixed words and sit at the action point", async t => {
  const page = await lab(t);
  const result = await page.evaluate(async () => {
    const run = async (command, choices) => {
      window.source.tone = 0;
      await window.start();
      const done = await window.gif.noteAction(window.session, command, "click");
      window.source.tone = 1;
      done(true);
      await window.settle();
      // A failed action leaves no mark.
      (await window.gif.noteAction(window.session, {x:700, y:100}, "right"))(false);
      const rec = window.session.recording;
      await window.gif.recordingAction(window.session, "stop");
      const made = await window.gif.exportGif(rec, choices);
      return (await window.decode(made.bytes, [[200,150], [218,150], [700,83]])).pixels;
    };
    const marked = await run({x:200, y:150, text:"SECRET-TEXT"}, {caption:true});
    const words = [...new Set(window.drawn)].sort();
    window.drawn.length = 0;
    const bare = await run({x:200, y:150}, {clicks:false, labels:false, progress:false});
    return {marked, words, bare, silent:window.drawn.length};
  });
  const [dot, ring, failed] = result.marked[0];
  assert.ok(dot[2] > 200 && dot[0] < 80, "blue dot " + dot);
  assert.ok(ring.every(value => value > 220), "white ring " + ring);
  assert.ok(Math.abs(failed[0] - 200) <= 4, "no mark for a failed action " + failed);
  assert.deepEqual(result.words, ["Click", "Codex Companion"]);
  assert.ok(Math.abs(result.bare[0][0][0] - 200) <= 4);
  assert.equal(result.silent, 0);
});

test("a listed control is located by geometry and followed after it scrolls", async t => {
  const page = await lab(t);
  const result = await page.evaluate(async () => {
    const add = document.querySelector("#add"), drag = document.querySelector("#drag");
    globalThis.__codexSharedTab = {sessionKey:"session", references:new Map([["a",{element:add}], ["d",{element:drag}]])};
    await window.start();
    const done = await window.gif.noteAction(window.session, {ref:"a", op:"click"}, "click");
    window.source.tone = 1;
    done(true);
    await window.settle();
    const rec = window.session.recording, box = add.getBoundingClientRect();
    const point = rec.frames[0].overlay.point;
    // A point reported by the action itself wins over the centre.
    const second = await window.gif.noteAction(window.session, {ref:"a", to:"d"}, "drag");
    window.gif.notePoint(window.session, {x:11, y:12}, {x:13, y:14});
    second(true);
    await window.settle();
    const gesture = rec.frames.find(frame => frame.overlay?.kind === "drag")?.overlay;
    const leaked = globalThis.__codexDemoTarget;
    return {point, centre:[box.x + box.width / 2, box.y + box.height / 2], gesture, leaked};
  });
  assert.deepEqual(result.point, result.centre);
  assert.deepEqual([result.gesture.point, result.gesture.to], [[11,12], [13,14]]);
  assert.equal(result.leaked, undefined);
});

test("a narrower export is used when the file would be too large", async t => {
  const page = await lab(t);
  const result = await page.evaluate(async () => {
    await window.start();
    const rec = window.session.recording;
    await window.gif.recordingAction(window.session, "stop");
    const full = await window.gif.exportGif(rec);
    const small = await window.gif.exportGif(rec, {}, () => true, full.bytes.length - 100);
    let dropped = "";
    try { await window.gif.exportGif(rec, {}, () => false); } catch (error) { dropped = error.message; }
    return {full:full.width, small:small.width, height:small.height, dropped};
  });
  assert.deepEqual([result.full, result.small, result.height], [800, 640, 400]);
  assert.match(result.dropped, /discarded/);
});

test("a full recording of a real page exports quickly and within the size limit", async t => {
  const page = await lab(t);
  const shots = [];
  const take = async () => shots.push("data:image/jpeg;base64," +
    (await page.screenshot({type:"jpeg", quality:70})).toString("base64"));
  await take();
  await page.locator("#add").hover();
  await take();
  await page.evaluate(() => document.querySelector("#out").textContent = "Basket: 1 item");
  await take();
  await page.locator("#search").fill("ink cartridges");
  await take();
  await page.evaluate(() => { document.body.style.paddingTop = "120px"; });
  await take();
  await page.evaluate(() => { document.body.style.paddingTop = "0"; });
  const centre = async selector => {
    const box = await page.locator(selector).boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const [add, search, drag] = [await centre("#add"), await centre("#search"), await centre("#drag")];
  const result = await page.evaluate(async ({shots, add, search, drag}) => {
    const stored = await Promise.all(shots.map(async url => new Uint8Array(await (await fetch(url)).arrayBuffer())));
    const rec = overlays => ({frames:overlays.map(([shot, overlay], i) =>
      ({bytes:stored[shot], width:800, height:500, viewport:[800,500], at:i * 900, overlay}))});
    const click = rec([[0,null], [1,{kind:"click", point:add}], [2,{kind:"click"}], [2,{kind:"click", point:search}],
      [3,{kind:"fill"}], [4,{kind:"scroll"}], [4,null]]);
    const gestures = rec([[0,{kind:"double", point:add}], [1,{kind:"right", point:search}],
      [2,{kind:"drag", point:drag, to:[drag[0] - 260, drag[1] + 90]}], [3,{kind:"hover", point:add}], [4,{kind:"navigate"}]]);
    const many = {frames:Array.from({length:50}, (_, i) => ({bytes:stored[i % 5], width:800, height:500,
      viewport:[800,500], at:i * 500, overlay:null}))};
    const started = performance.now();
    const big = await window.gif.exportGif(many);
    const time = performance.now() - started;
    const out = [];
    for (const [name, recording, choices] of [["clicks", click, {caption:true}], ["gestures", gestures, {}]]) {
      const made = await window.gif.exportGif(recording, choices);
      const decoder = new ImageDecoder({data:made.bytes, type:"image/gif"});
      await decoder.completed;
      await decoder.tracks.ready;
      const pngs = [];
      for (let i = 0; i < decoder.tracks.selectedTrack.frameCount; i++) {
        const {image} = await decoder.decode({frameIndex:i});
        const canvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
        canvas.getContext("2d").drawImage(image, 0, 0);
        pngs.push(window.gif.base64(new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())));
        image.close();
      }
      out.push({name, pngs, data:window.gif.base64(made.bytes), size:made.bytes.length});
    }
    return {time, big:{size:big.bytes.length, frames:big.frames, width:big.width}, out};
  }, {shots, add, search, drag});
  t.diagnostic(`50 frames at ${result.big.width}px: ${result.big.size} bytes in ${Math.round(result.time)} ms; ` +
    result.out.map(item => `${item.name} ${item.size} bytes`).join(", "));
  assert.ok(result.time < 20_000);
  assert.ok(result.big.size < 8 * 1024 ** 2);
  assert.equal(result.big.width, 800);
  if (!samples) return;
  await mkdir(samples, {recursive:true});
  for (const item of result.out) {
    await writeFile(`${samples}/${item.name}.gif`, Buffer.from(item.data, "base64"));
    for (const [i, png] of item.pngs.entries())
      await writeFile(`${samples}/${item.name}-${String(i).padStart(2,"0")}.png`, Buffer.from(png, "base64"));
  }
});

// ---- worker ----

function event() {
  const listeners = [];
  return {addListener:fn => listeners.push(fn), emit:(...args) => listeners.map(fn => fn(...args))};
}

async function worker(t) {
  const site = "https://shop.example";
  const tab = {id:1, windowId:5, active:true, url:site + "/pens", status:"complete"};
  const port = {onMessage:event(), onDisconnect:event(), sent:[], postMessage(message) { this.sent.push(message); }, disconnect() {}};
  const background = {onMessage:event(), onDisconnect:event(), postMessage() {}, disconnect() {}};
  const onUpdated = event(), onActivated = event(), onMessage = event(), commands = [];
  const state = {refusal:null, documentId:"doc1", boxes:[], moving:false, painted:[]};
  let measured = 0;
  const prefix = "chrome-extension://napjlmnohemcckhlcdjamdppcpheajaa/";
  let opens = 0;
  const chrome = {
    commands:{onCommand:event()},
    alarms:{onAlarm:event(), clear:async () => {}, create:async () => {}},
    runtime:{id:"napjlmnohemcckhlcdjamdppcpheajaa", getURL:file => prefix + file, onMessage, sendMessage:async () => {},
      onStartup:event(), onInstalled:event(), connectNative:() => opens++ === 0 ? background : port,
      getManifest:() => ({version:"0"})},
    action:{setBadgeText:async () => {}, setBadgeBackgroundColor:async () => {}, openPopup:async () => {}},
    tabs:{query:async () => [tab], get:async () => tab, onUpdated, onActivated, onReplaced:event(), onRemoved:event(),
      onDetached:event(), captureVisibleTab:async () => { commands.push("visible"); throw Error("not in front"); }},
    windows:{getLastFocused:async () => ({id:5, state:"normal"}), onFocusChanged:event(), WINDOW_ID_NONE:-1},
    permissions:{onAdded:event(), onRemoved:event(), contains:async () => true},
    storage:{local:{get:async key => key === "policy" ? {policy:{mode:"yolo"}} : {}, set:async () => {}},
      managed:{get:async () => ({})}, onChanged:event()},
    debugger:{onEvent:event(), onDetach:event(), attach:async () => {}, detach:async () => {},
      sendCommand:async (target, method) => {
        commands.push(method);
        if (method !== "Page.captureScreenshot") return {};
        // The frame's shade changes each time, so the recorder keeps it.
        return {data:Buffer.from([255,216,255,commands.length]).toString("base64")};
      }},
    scripting:{executeScript:async ({args, files}) => {
      if (files) return [{documentId:state.documentId, frameId:0}];
      const phase = args[2] ?? "scroll";
      if (args[3]?.op === "screenshot" && state.refusal)
        return [{documentId:state.documentId, frameId:0, result:{ok:false, error:state.refusal}}];
      return [{documentId:state.documentId, frameId:0, result:{ok:true, data:phase === "prepare" ?
        {kind:"button", label:"Add", viewport:[800,500], scroll:[0,0], dpr:1,
          boxes:state.boxes, frames:[], children:0, others:state.moving ? measured++ : 0} : {}}}];
    }},
  };
  chrome.tabs.getZoom = async () => 1;
  const previous = {chrome:globalThis.chrome, bitmap:globalThis.createImageBitmap, canvas:globalThis.OffscreenCanvas};
  // Records what the covers paint. The pixel proof lives with screenshots.
  globalThis.OffscreenCanvas = class {
    constructor(width, height) { Object.assign(this, {width, height}); }
    getContext() {
      return new Proxy({}, {get:(_, name) => (...args) => {
        if (name === "rect" || name === "fillText" || name === "drawImage") state.painted.push([name, ...args]);
      }, set:() => true});
    }
    async convertToBlob() { return new Blob([Uint8Array.of(255,216,state.painted.length)], {type:"image/jpeg"}); }
  };
  globalThis.chrome = chrome;
  globalThis.createImageBitmap = async () => ({width:800, height:500, close() {}});
  await import("../../extension/shared-tab/worker.mjs?gif=" + crypto.randomUUID());
  background.onMessage.emit({type:"ready"});
  const sender = {id:chrome.runtime.id, url:prefix + "popup.html"};
  const ui = request => new Promise(resolve => onMessage.emit({tabId:1, origin:site, ...request}, sender, resolve));
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel = "a".repeat(32);
  let count = 0;
  const command = async (op, extra = {}) => {
    const id = "c" + ++count;
    port.onMessage.emit({type:"command", id, channel, op, ...extra});
    for (let i = 0; i < 200; i++) {
      const reply = port.sent.find(message => message.id === id);
      if (reply) return reply;
      await sleep(10);
    }
    throw Error("No reply to " + op);
  };
  t.after(async () => {
    await ui({ui:"stop"});
    globalThis.chrome = previous.chrome;
    globalThis.createImageBitmap = previous.bitmap;
    globalThis.OffscreenCanvas = previous.canvas;
  });
  chrome.tabs.update = async (id, {url}) => {
    tab.url = state.redirect ?? url;
    onUpdated.emit(id, {url:tab.url, status:"loading"}, tab);
    return tab;
  };
  await command("start");
  await command("read");
  return {tab, state, commands, command, onUpdated, onActivated};
}

test("an automatic recording keeps going in the background and through same-site pages", async t => {
  const {tab, state, commands, command, onActivated, onUpdated} = await worker(t);
  assert.deepEqual((await command("gif", {action:"start"})).data, {recording:true, maxFrames:50});
  tab.active = false;
  onActivated.emit({tabId:2, windowId:5});
  assert.equal((await command("click", {ref:"item"})).ok, true);
  onUpdated.emit(1, {status:"loading"}, tab);
  state.documentId = "doc2";
  await command("read");
  await sleep(500);
  const stopped = await command("gif", {action:"stop"});
  assert.equal(stopped.ok, true);
  assert.ok(stopped.data.frames >= 1);
  assert.ok(commands.filter(name => name === "Page.captureScreenshot").length >= 2);
  assert.ok(!commands.includes("visible"));
});

const away = "https://elsewhere.example/";
for (const [name, leave] of [
  ["tab_navigate to another site", ({command}) => command("navigate", {url:away})],
  ["a redirect to another site during navigation", async ({state, command}) => {
    state.redirect = away;
    await command("navigate", {url:"https://shop.example/next"});
  }],
  ["a site-initiated redirect", ({tab, onUpdated}) => {
    tab.url = away;
    onUpdated.emit(1, {url:away, status:"loading"}, tab);
  }],
]) for (const stopFirst of [false, true])
  test(`${stopFirst ? "a stopped" : "an active"} recording cannot be exported after ${name}`, async t => {
    const lab = await worker(t);
    await lab.command("gif", {action:"start"});
    if (stopFirst) assert.equal((await lab.command("gif", {action:"stop"})).ok, true);
    await leave(lab);
    await lab.command("read");
    const exported = await lab.command("gif", {action:"export"});
    assert.equal(exported.ok, false);
    assert.equal((await lab.command("gif", {action:"stop"})).ok, false);
  });

test("tab_navigate within the site keeps the recording", async t => {
  const {command} = await worker(t);
  await command("gif", {action:"start"});
  assert.equal((await command("navigate", {url:"https://shop.example/next"})).ok, true);
  await command("read");
  assert.ok((await command("gif", {action:"stop"})).data.frames >= 1);
});

test("overlay options are accepted on export only", async t => {
  const {command} = await worker(t);
  for (const extra of [{action:"start", labels:true}, {action:"stop", caption:false}, {action:"export", clicks:1}])
    assert.equal((await command("gif", extra)).error, "Unsupported shared-tab request.");
});

for (const [name, change] of [
  ["a protected field", ({state}) => { state.refusal = "This page contains a protected field (password)."; }],
  ["a sign-in page", ({state}) => { state.refusal = "This page is unavailable for sharing."; }],
  ["another site", ({tab, onUpdated}) => {
    tab.url = "https://elsewhere.example/";
    onUpdated.emit(1, {url:tab.url}, tab);
  }],
]) test("a recording is discarded on " + name, async t => {
  const lab = await worker(t);
  await lab.command("gif", {action:"start"});
  change(lab);
  await sleep(1800);
  const stopped = await lab.command("gif", {action:"stop"});
  assert.equal(stopped.ok, false);
});

test("an unverifiable frame is skipped without ending the recording", async t => {
  const {state, command} = await worker(t);
  await command("gif", {action:"start"});
  state.refusal = "Hide embedded content and filled fields before sharing a screenshot.";
  await sleep(1800);
  const stopped = await command("gif", {action:"stop"});
  assert.equal(stopped.data.frames, 1);
  assert.ok(stopped.data.skipped >= 1);
});

test("filled fields are covered in recorded frames, before the frame is stored", async t => {
  const {state, command} = await worker(t);
  state.boxes = [[100,50,200,30]];
  assert.equal((await command("gif", {action:"start"})).ok, true);
  assert.deepEqual(state.painted.map(call => call[0]), ["drawImage","rect","fillText"]);
  // The box, grown by the screenshot margin, on an 800 by 500 frame.
  assert.deepEqual(state.painted[1].slice(1), [96,46,208,38]);
  assert.equal(state.painted[2][1], "Hidden");
});

test("a page that moves during capture yields no frame", async t => {
  const {state, command} = await worker(t);
  state.moving = true;
  state.boxes = [[100,50,200,30]];
  const started = await command("gif", {action:"start"});
  assert.equal(started.ok, false);
  assert.deepEqual(state.painted, []);
});

test("the MCP schema offers overlay options on export only", async t => {
  const sent = [];
  const server = createSharedTabServer({request:async (op, args) => { sent.push([op, args]); return {}; }, close() {}});
  const client = new Client({name:"gif-check", version:"1"});
  const [near, far] = InMemoryTransport.createLinkedPair();
  await server.connect(far);
  await client.connect(near);
  t.after(() => client.close());
  const call = args => client.callTool({name:"tab_gif", arguments:args});
  assert.ok(!(await call({action:"export", clicks:false, caption:true})).isError);
  assert.ok((await call({action:"start", labels:true})).isError);
  assert.ok((await call({action:"export", labels:"no"})).isError);
  assert.deepEqual(sent, [["gif", {action:"export", clicks:false, caption:true}]]);
});
