// Runs frames.mjs through the real chrome.scripting API in Chrome for Testing,
// with a temporary copy of the extension that already holds HTTPS host access.
// node tests/frames_smoke.mjs
import assert from "node:assert/strict";
import {cp, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {chromium} from "../spikes/connection/node_modules/playwright-core/index.mjs";

const scratch = await mkdtemp(join(tmpdir(),"codex-frames-smoke-"));
const extension = join(scratch,"extension");
await cp(fileURLToPath(new URL("../extension/shared-tab",import.meta.url)),extension,{recursive:true});
const manifest = JSON.parse(await readFile(join(extension,"manifest.json"),"utf8"));
manifest.host_permissions = ["https://*/*"];
await writeFile(join(extension,"manifest.json"),JSON.stringify(manifest));

const top = "https://shop.example", other = "https://widgets.example";
const frame = (src, attrs = "") => `<iframe src="${src}" ${attrs} style="width:420px;height:110px;border:7px solid;padding:9px"></iframe>`;
const pages = {
  [top + "/"]: frame("/inner",'title="Local"') + frame(other + "/widget") +
    `<iframe srcdoc="<p>Inline words</p>" style="height:60px"></iframe>` + frame(other + "/boxed",'sandbox="allow-scripts"') +
    frame("about:blank") + frame(other + "/card") + frame(other + "/closed"),
  [top + "/inner"]: "<p>Same origin text</p>",
  [other + "/widget"]: `<button style="margin:20px">Widget button</button><p>Third party text</p>${frame(other + "/deep")}`,
  [other + "/deep"]: "<p>Nested words</p>",
  [other + "/boxed"]: "<p>Sandboxed words</p>",
  [other + "/card"]: '<input autocomplete="cc-number" style="display:none"><p>SECRET</p>',
  [other + "/closed"]: `<x-pay></x-pay><p>SECRET</p><script>customElements.define("x-pay",class extends HTMLElement{
    constructor(){super();this.attachShadow({mode:"closed"}).innerHTML='<input type="password">'}})</script>`,
  [top + "/slow"]: frame(other + "/never"),
};

let context;
try {
  context = await chromium.launchPersistentContext(join(scratch,"profile"),{channel:"chromium", headless:true,
    viewport:{width:900,height:1400}, args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]});
  await context.route("https://**/*",route => {
    const url = route.request().url();
    if (url === other + "/never") return; // never answers
    return route.fulfill({status:pages[url] === undefined ? 404 : 200, contentType:"text/html; charset=utf-8",
      body:"<!doctype html><meta charset=utf-8>" + (pages[url] ?? "")});
  });
  const page = await context.newPage();
  await page.goto(top + "/");
  const host = await context.newPage();
  await host.goto("chrome-extension://napjlmnohemcckhlcdjamdppcpheajaa/popup.html");
  await page.bringToFront();

  const setup = (immediate) => host.evaluate(async immediate => {
    const frames = await import("/frames.mjs");
    const [tab] = await chrome.tabs.query({url:"https://shop.example/*"});
    const [{documentId}] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:() => 0});
    const ctx = {s:{}, origin:"https://shop.example", documentId, valid:() => true, allowed:() => true,
      verify:async () => {}, page:async () => ({ok:true,data:{}}),
      // The same call worker.mjs makes, optionally with injectImmediately.
      call:(func,args,target = {documentIds:[documentId]},world = "ISOLATED",options = {}) =>
        chrome.scripting.executeScript({target:{tabId:tab.id,...target},world,func,args,...(immediate ? options : {})})};
    globalThis.fixture = {frames,ctx};
  },immediate);
  const call = (name,...args) => host.evaluate(([name,args]) => globalThis.fixture.frames[name](globalThis.fixture.ctx,...args),[name,args]);

  await setup(true);
  const listed = await call("prepare",{});
  assert.equal(listed.ok,true,listed.error);
  console.log(listed.data.frames.map(row => [row.depth,row.origin,row.title,row.status].join(" | ")).join("\n"));
  const texts = [];
  for (const row of listed.data.frames) {
    const answer = await call("prepare",{frame:row.frame});
    texts.push(answer.ok ? answer.data.text.split("\n").join(" / ") : "closed: " + answer.error);
  }
  console.log(texts);
  assert.doesNotMatch(JSON.stringify(texts),/SECRET/);
  for (const words of ["Same origin text","Third party text","Inline words","Sandboxed words","Nested words"])
    assert.ok(texts.some(text => text.includes(words)),words + " was not read");

  const widget = listed.data.frames.findIndex(row => row.origin === other && row.depth === 1);
  const read = await call("prepare",{frame:listed.data.frames[widget].frame});
  const [control] = read.data.controls;
  assert.equal(control.label,"Widget button");
  // Ground truth: a real pointer event at the reported point reaches the button.
  const inner = page.frames().find(item => item.url() === other + "/widget");
  await inner.evaluate(() => addEventListener("click",event => { window.clicked = event.target.textContent; }));
  const probe = await call("probeFrame",{x:control.x,y:control.y},{action:"left_click"});
  assert.equal(probe.ok,true,probe.error);
  assert.equal(probe.data.label,"Widget button");
  await page.mouse.click(control.x,control.y);
  assert.equal(await inner.evaluate(() => window.clicked),"Widget button");

  const childPending = page.waitForRequest(other + "/never",{timeout:5000});
  await page.goto(top + "/slow",{waitUntil:"commit"});
  await childPending;
  assert.equal(page.url(),top + "/slow");
  assert.equal(await page.locator("iframe").getAttribute("src"),other + "/never");
  for (const immediate of [true,false]) {
    await setup(immediate);
    const started = Date.now();
    const answer = await call("prepare",{});
    console.log("loading frame, injectImmediately " + immediate + ":",Date.now() - started,"ms",JSON.stringify(answer).slice(0,240));
    assert.ok(Date.now() - started < 6500);
    // The extension uses immediate injection. The control case disables it
    // while the child is intentionally stalled, so it must fail closed.
    if (immediate) {
      assert.equal(answer.ok,true,answer.error);
      assert.equal(answer.data.frames.length,1);
      assert.equal(answer.data.frames[0].status,"empty");
    } else {
      assert.equal(answer.ok,false);
      assert.match(answer.error,/frame is still loading or busy/i);
      assert.equal(answer.data,undefined);
    }
  }
  console.log("frames smoke passed");
} finally {
  await context?.close();
  await rm(scratch,{recursive:true,force:true});
}
