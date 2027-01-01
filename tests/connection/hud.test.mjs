import assert from "node:assert/strict";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {after, before, describe, test} from "node:test";
import {setImmediate as turn} from "node:timers/promises";
import {chromium} from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import {operatePage} from "../../extension/shared-tab/page.mjs";

const origin = "https://hud.example";
const selector = "html > div[data-companion-hud]";
const source = await readFile(new URL("../../extension/shared-tab/hud.js", import.meta.url), "utf8");
const token = "3f0f6a1e-1111-4222-8333-944455556666";
const working = {state:"working", label:"Reading", mode:""};

describe("hud.js in an isolated world", () => {
  let browser;
  before(async () => { browser = await chromium.launch({channel:"chromium", headless:true, chromiumSandbox:true}); });
  after(async () => browser?.close());

  // The real closed root is observed from inside the isolated world only.
  const setup = `
    window.roots = new WeakMap();
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function(options) {
      const root = attach.call(this, options); window.roots.set(this, root); return root;
    };
    window.sent = []; window.reply = {ok:true}; window.listeners = [];
    window.chrome = {runtime:{id:"companion",
      sendMessage:async message => { window.sent.push(message); return window.reply; },
      onMessage:{addListener:fn => window.listeners.push(fn)}}};
    window.host = () => document.querySelector("${selector}");
    window.ui = css => window.roots.get(window.host()).querySelector(css);
    window.shown = () => { const h = window.host(); return !h ? null : {
      state:ui(".stage").dataset.state, label:ui(".state").textContent, sub:ui(".sub").textContent}; };
  `;

  async function fixture(t, html = "<button id=under>Under</button>", options = {}) {
    const page = await browser.newPage({viewport:{width:800,height:600}, ...options});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
    await page.route("**/*", route => route.fulfill({contentType:"text/html", body:"<!doctype html>" + html}));
    await page.goto(origin);
    const cdp = await page.context().newCDPSession(page);
    const {frameTree} = await cdp.send("Page.getFrameTree");
    const {executionContextId} = await cdp.send("Page.createIsolatedWorld", {frameId:frameTree.frame.id, worldName:"companion"});
    const run = async expression => {
      const {result, exceptionDetails} = await cdp.send("Runtime.evaluate",
        {expression, contextId:executionContextId, awaitPromise:true, returnByValue:true});
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    await run(setup);
    await run(source);
    const show = (view = working, id = token) =>
      run(`__codexCompanionHud.show(${JSON.stringify(id)}, ${JSON.stringify(view)})`);
    const box = css => run(`(({x,y,width,height}) => ({x,y,width,height}))(ui(${JSON.stringify(css)}).getBoundingClientRect())`);
    const press = async css => {
      const {x,y,width,height} = await box(css);
      await page.mouse.click(x + width / 2, y + height / 2);
    };
    return {page, run, show, box, press, host:page.locator(selector)};
  }

  test("each state differs by words, mark shape and line or motion, not only colour", async t => {
    const {run,show} = await fixture(t);
    const seen = [];
    for (const state of ["working","waiting","paused","idle"]) {
      assert.equal(await show({state, label:state === "working" ? "Typing" : "", mode:""}), true);
      seen.push(await run(`(() => ({text:ui(".state").textContent, mark:ui(".pill .mark path").getAttribute("d"),
        line:[getComputedStyle(ui(".line")).borderTopStyle, getComputedStyle(ui(".line")).borderTopWidth].join(),
        moving:window.roots.get(host()).getAnimations().length > 0, sub:ui(".sub").textContent}))()`));
    }
    assert.deepEqual(seen.map(s => s.text), ["Codex is working here","Codex needs your review","Paused","Connected"]);
    assert.equal(new Set(seen.map(s => s.mark)).size, 4);
    assert.equal(new Set(seen.map(s => s.line)).size, 4);
    assert.deepEqual(seen.map(s => s.moving), [true,false,false,false]);
    assert.deepEqual(seen.map(s => s.sub), ["Typing","","",""]);
  });

  // An animated glow can saturate a GPU, so motion is limited to the opacity of
  // one unchanging layer in coarse steps, only while working and visible.
  test("motion is one cheap cue that rests when idle or hidden", async t => {
    const {run,show} = await fixture(t);
    const motion = () => run(`window.roots.get(host()).getAnimations().filter(a => a.playState === "running").map(a => ({
      properties:[...new Set(a.effect.getKeyframes().flatMap(Object.keys))]
        .filter(key => !["offset","computedOffset","easing","composite"].includes(key)),
      width:a.effect.target.getBoundingClientRect().width, height:a.effect.target.getBoundingClientRect().height,
      easing:getComputedStyle(a.effect.target).animationTimingFunction}))`);
    await show();
    assert.deepEqual(await motion(), [{properties:["opacity"], width:800, height:600, easing:"steps(10)"}]);
    for (const state of ["waiting","paused","idle"]) {
      await show({state});
      assert.deepEqual(await motion(), [], state);
    }
    await show();
    await run(`Object.defineProperty(document,"visibilityState",{configurable:true,get:() => window.visibility});
      window.visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange"))`);
    assert.deepEqual(await motion(), []);
    await show({state:"working", label:"Typing"});
    assert.deepEqual(await motion(), [], "an update to a hidden document starts nothing");
    await run(`window.visibility = "visible"; document.dispatchEvent(new Event("visibilitychange"))`);
    assert.equal((await motion()).length, 1);
  });

  test("only fixed words reach the display and bad requests draw nothing", async t => {
    const {run,show,host} = await fixture(t);
    assert.equal(await show({state:"nope"}), false);
    assert.equal(await show(working, ""), false);
    assert.equal(await host.count(), 0);
    await show({state:"working", label:"PAGE_SECRET", mode:"PAGE_SECRET"});
    assert.ok(!(await run("window.roots.get(host()).innerHTML")).includes("PAGE_SECRET"));
    await show({...working, mode:"yolo"});
    assert.equal((await run("shown()")).sub, "Reading · YOLO");
  });

  test("the website cannot read, forge or click it, and clicks pass through the glow", async t => {
    const {page,run,show,box} = await fixture(t,
      "<button id=under style='position:fixed;left:0;top:0;width:100%;height:120px'>Under</button>" +
      "<script>window.clicks=[];addEventListener('click',e=>clicks.push(e.target.id||e.target.tagName))</script>");
    await show();
    assert.deepEqual(await page.evaluate(sel => {
      const el = document.querySelector(sel);
      el.click();
      el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
      return [el.shadowRoot, el.textContent, el.getAttributeNames().sort().join(),
        typeof window.__codexCompanionHud, document.body.textContent.includes("Stop")];
    }, selector), [null, "", "data-companion-hud,popover,style", "undefined", false]);
    // A glowing edge is not in the way of the page's own control.
    await page.mouse.click(3, 3);
    await page.mouse.click(400, 60);
    assert.deepEqual((await page.evaluate(() => window.clicks)).slice(-2), ["under","under"]);
    assert.deepEqual(await run("window.sent"), []);
    const pill = await box(".pill");
    assert.ok(pill.y < 5 && pill.y + pill.height < 60, "the pill hangs from the top edge, away from the centre of the page");
    assert.equal(await page.evaluate(([x,y]) => document.elementFromPoint(x,y).hasAttribute("data-companion-hud"),
      [pill.x + 20, pill.y + 20]), true);
  });

  test("Stop takes only real input, sends the token and leaves page focus alone", async t => {
    const {page,run,show,press} = await fixture(t,
      "<input id=draft><script>window.seen=0;for(const t of ['click','mousedown','keydown'])addEventListener(t,()=>seen++)</script>");
    await show();
    await run("ui('.stop').click(); ui('.stop').dispatchEvent(new MouseEvent('click',{bubbles:true}))");
    assert.deepEqual(await run("window.sent"), [], "script clicks are untrusted");
    await page.focus("#draft");
    await press(".stop");
    assert.deepEqual(await run("window.sent"), [{hud:"stop", token}]);
    assert.deepEqual(await page.evaluate(() => [document.activeElement.id, window.seen]), ["draft",0]);
    // Keyboard: after the page's own controls, with an accessible name.
    await show(working, "next");
    await page.keyboard.press("Tab");
    assert.equal(await run("window.roots.get(host()).activeElement?.getAttribute('aria-label')"), "Stop Codex and end sharing");
    await page.keyboard.press("Enter");
    assert.deepEqual((await run("window.sent")).at(-1), {hud:"stop", token:"next"});
  });

  test("input clears hit testing without a frame while capture still waits for paint", async t => {
    const {run,show} = await fixture(t, "<div id=under style='position:fixed;inset:0'></div>");
    await show();
    const observed = await run(`(async () => {
      Object.defineProperty(document, "visibilityState", {configurable:true, value:"hidden"});
      document.dispatchEvent(new Event("visibilitychange"));
      const hud = __codexCompanionHud;
      const {x,y} = ui(".pill").getBoundingClientRect();
      const target = () => document.elementFromPoint(x + 20, y + 20);
      const original = target() === host();
      // Simulate a suspended frame clock, then let the nested capture paint.
      let frames = 0;
      window.requestAnimationFrame = () => ++frames;
      await hud.conceal(true);
      const input = {frames, target:target().id};
      frames = 0;
      window.requestAnimationFrame = callback => { frames++; queueMicrotask(callback); };
      await hud.conceal();
      const capture = {frames, visibility:getComputedStyle(ui(".line")).visibility};
      hud.reveal();
      const held = target().id;
      hud.reveal();
      return {original, input, capture, held, restored:target() === host()};
    })()`);
    assert.deepEqual(observed, {original:true, input:{frames:0,target:"under"},
      capture:{frames:2,visibility:"hidden"}, held:"under", restored:true});
  });

  test("a concealed display takes no pointer or key and reveals again, nested", async t => {
    const {page,run,show,box,host} = await fixture(t);
    await show();
    const pill = await box(".pill");
    const point = [pill.x + pill.width - 70, pill.y + pill.height / 2];
    const hit = () => page.evaluate(([x,y]) => document.elementFromPoint(x,y)?.hasAttribute("data-companion-hud"), point);
    const crop = () => page.screenshot({clip:{x:0,y:0,width:800,height:600}, animations:"disabled"});
    await run("__codexCompanionHud.conceal(true)");
    assert.equal(await hit(), false);
    assert.equal(await run("getComputedStyle(ui('.line')).visibility"), "visible", "input keeps the frame");
    await page.mouse.click(...point);
    await run("__codexCompanionHud.conceal()");
    assert.equal(await run("getComputedStyle(ui('.line')).visibility"), "hidden");
    const clean = await crop();
    assert.equal(await run("__codexCompanionHud.reveal(), getComputedStyle(ui('.line')).visibility"), "visible");
    assert.equal(await hit(), false, "still one level deep");
    await run("__codexCompanionHud.reveal()");
    assert.equal(await hit(), true);
    assert.ok(!clean.equals(await crop()));
    assert.deepEqual(await run("window.sent"), []);
    await run("__codexCompanionHud.conceal()");
    await run(`__codexCompanionHud.hide(${JSON.stringify(token)})`);
    assert.equal(await host.count(), 0);
    assert.ok(clean.equals(await crop()), "a concealed frame equals a page without the display");
  });

  test("concealing changes nothing the website can observe, and hit tests reach the page", async t => {
    const {page,run,show,box} = await fixture(t, "<div id=under style='position:fixed;inset:0'></div>");
    await show();
    const pill = await box(".pill");
    await page.evaluate(sel => {
      window.seen = new MutationObserver(() => {});
      const all = {subtree:true, childList:true, attributes:true, characterData:true};
      seen.observe(document.documentElement, all);
      seen.observe(document.querySelector(sel), all);
    }, selector);
    for (const input of [true,false]) {
      await run(`__codexCompanionHud.conceal(${input})`);
      assert.equal(await page.evaluate(([x,y]) => document.elementFromPoint(x,y).id,
        [pill.x + 20, pill.y + 20]), "under");
      await run("__codexCompanionHud.reveal()");
    }
    assert.equal(await page.evaluate(() => seen.takeRecords().length), 0);
    assert.equal(await run("getComputedStyle(host()).pointerEvents"), "none");
  });

  test("an unanswered Stop retries once, then points to the toolbar", async t => {
    const {run,show,press,host} = await fixture(t);
    for (const reply of [{ok:false}, undefined]) {
      await run(`window.sent = []; window.checks = []; window.setInterval = fn => { checks.push(fn); return checks.length; };
        window.clearInterval = () => {}; window.answers = [];
        chrome.runtime.sendMessage = message => { sent.push(message); return new Promise(resolve => answers.push(resolve)); }`);
      const id = "t" + Boolean(reply);
      await show(working, id);
      await press(".stop");
      assert.equal(await run("ui('.state').textContent"), "Stopping…");
      await show({state:"working", label:"Clicking"}, id);
      assert.equal(await run("ui('.state').textContent"), "Stopping…", "an update cannot hide it");
      for (let i = 0; i < 2; i++) await run(`answers[${i}](${JSON.stringify(reply)})`);
      assert.equal(await run("ui('.state').textContent"), "Use the toolbar to stop");
      assert.equal((await run("sent")).filter(item => item.hud === "stop").length, 2);
      assert.equal(await host.count(), 1);
      await run(`__codexCompanionHud.hide(${JSON.stringify(id)})`);
    }
  });

  test("it collapses to a labelled dot, kept while this document lives", async t => {
    const {run,show,press} = await fixture(t);
    await show();
    await press(".fold");
    assert.deepEqual(await run("[ui('.pill').hidden, ui('.dot').hidden, ui('.dot').getAttribute('aria-label')]"),
      [true,false,"Show Codex status. Codex is working here"]);
    await run(`__codexCompanionHud.hide(${JSON.stringify(token)})`);
    await show({state:"idle"}, "second-token");
    assert.equal(await run("ui('.pill').hidden"), true);
    await press(".dot");
    assert.equal(await run("ui('.pill').hidden"), false);
  });

  test("the live region speaks on state changes only", async t => {
    const {run,show} = await fixture(t);
    await show();
    await new Promise(resolve => setTimeout(resolve, 120));
    await run("window.changes = 0; new MutationObserver(() => changes++).observe(ui('.live'),{childList:true,characterData:true,subtree:true})");
    await show({state:"working", label:"Clicking"});
    await show({state:"working", label:"Typing"});
    assert.equal(await run("changes"), 0);
    await show({state:"waiting"});
    assert.deepEqual(await run("[changes, ui('.live').textContent]"), [1,"Codex needs your review."]);
  });

  test("a stale token removes it and leaves no node behind", async t => {
    const {page,run,show,host} = await fixture(t);
    const nodes = await page.evaluate(() => document.getElementsByTagName("*").length);
    await show();
    assert.equal(await run("__codexCompanionHud.hide('someone-else')"), false);
    assert.equal(await host.count(), 1);
    await run(`__codexCompanionHud.hide(${JSON.stringify(token)})`);
    assert.equal(await show(), false, "a late message cannot redraw a dismissed task");
    // The worker no longer knows the token: the periodic check removes it.
    await run("window.checks=[]; window.setInterval=fn => { checks.push(fn); return 1; }; window.reply={ok:false}");
    await show(working, "orphan");
    await run("checks[0]()");
    assert.equal(await host.count(), 0);
    assert.deepEqual(await run("window.sent.at(-1)"), {hud:"check", token:"orphan"});
    assert.equal(await page.evaluate(() => document.getElementsByTagName("*").length), nodes);
  });

  test("only the worker's messages are accepted", async t => {
    const {run,host} = await fixture(t);
    const message = sender => run(`new Promise(resolve => {
      const answered = listeners[0]({companionHud:"show",token:"t",view:{state:"idle"}}, ${JSON.stringify(sender)}, resolve);
      setTimeout(() => resolve(answered ?? null), 20);
    })`);
    await message({id:"other"});
    await message({id:"companion", tab:{id:1}});
    assert.equal(await host.count(), 0);
    assert.deepEqual(await message({id:"companion"}), {ok:true});
    assert.equal(await host.count(), 1);
    await run(source);
    assert.equal(await run("listeners.length"), 1, "loading twice adds nothing");
  });

  test("reduced motion, reduced transparency and forced colours", async t => {
    const {page,run,show} = await fixture(t);
    await page.emulateMedia({reducedMotion:"reduce"});
    await show();
    assert.equal(await run("window.roots.get(host()).getAnimations().length"), 0);
    assert.equal(await run("getComputedStyle(ui('.line')).borderTopWidth"), "4px", "still differs from idle");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-transparency", value:"reduce"}]});
    assert.equal(await run("getComputedStyle(ui('.wash')).display"), "none");
    await cdp.send("Emulation.setEmulatedMedia", {features:[{name:"forced-colors", value:"active"}]});
    assert.deepEqual(await run(`[getComputedStyle(ui('.wash')).display, getComputedStyle(ui('.stop')).borderTopStyle,
      getComputedStyle(ui('.pill')).borderTopStyle]`), ["none","solid","solid"]);
  });

  test("at 320 px, right to left and zoomed, every control stays on screen", async t => {
    const {page,run,show,box} = await fixture(t, "<html dir=rtl><p>צר", {viewport:{width:320,height:480}});
    for (const state of ["working","waiting","paused","idle"]) {
      await show({state, label:"Opening a page", mode:"yolo"});
      for (const css of [".pill",".stop",".fold"]) {
        const b = await box(css);
        assert.ok(b.x >= 0 && b.x + b.width <= 320 && b.y + b.height <= 480, `${state} ${css} ${JSON.stringify(b)}`);
      }
      assert.ok((await box(".pill")).height < 90);
    }
    assert.ok((await box(".stop")).x < (await box(".mark")).x, "mirrored for a right to left page");
    assert.equal(await run("getComputedStyle(host()).position"), "fixed");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  });

  test("it rises above a page dialog without closing the page's own popover", async t => {
    const {page,run,show,box} = await fixture(t,
      "<div id=menu popover>Menu</div><dialog style='width:100vw;height:100vh'>Big</dialog>");
    await page.evaluate(() => { document.querySelector("dialog").show(); menu.showPopover(); });
    await show();
    assert.equal(await page.evaluate(() => menu.matches(":popover-open")), true);
    assert.equal(await run("host().matches(':popover-open')"), true);
    const pill = await box(".pill");
    assert.equal(await page.evaluate(([x,y]) => document.elementFromPoint(x,y).hasAttribute("data-companion-hud"),
      [pill.x + 20, pill.y + 20]), true);
  });
});

// The page reader must treat the display as transparent, and only the display.
test("controls under the pill stay readable and clickable, but an imitation still covers", async t => {
  const browser = await chromium.launch({channel:"chromium", headless:true, chromiumSandbox:true});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:800,height:600}});
  await page.route("**/*", route => route.fulfill({contentType:"text/html",
    body:"<!doctype html><button style='position:fixed;left:300px;top:4px;width:200px;height:36px'>Low</button>"}));
  await page.goto(origin);
  await page.addScriptTag({content:source});
  await page.addScriptTag({content:"globalThis.operate = " + operatePage.toString()});
  const run = (phase, command) => page.evaluate(args => window.operate(...args), [origin,"s",phase,command,false,false,null]);
  await page.evaluate(() => __codexCompanionHud.show("t", {state:"idle"}));
  assert.equal(await page.evaluate(() => document.elementFromPoint(400,22).hasAttribute("data-companion-hud")), true);
  const control = (await run("read", {op:"read"})).data.controls.find(c => c.label === "Low");
  assert.ok(control);
  assert.equal((await run("apply", {op:"click", ref:control.ref})).ok, true);
  await page.evaluate(() => {
    const fake = document.body.appendChild(document.createElement("div"));
    fake.setAttribute("data-companion-hud", "");
    fake.style.cssText = "position:fixed;inset:0;z-index:2147483647";
    __codexCompanionHud.hide("t");
  });
  const again = (await run("read", {op:"read"})).data.controls.find(c => c.label === "Low");
  assert.equal((await run("apply", {op:"click", ref:again.ref})).ok, false);
});

// A real extension proves document-pinned messages, the isolated world under a
// strict page policy, and what Chrome reports about a Stop sender.
test("real Chrome: messages reach one document and Stop arrives from its own sender", async t => {
  const dir = await mkdtemp(join(tmpdir(), "hud-ext-"));
  const profile = await mkdtemp(join(tmpdir(), "hud-profile-"));
  await writeFile(join(dir,"hud.js"), source);
  await writeFile(join(dir,"manifest.json"), JSON.stringify({manifest_version:3, name:"HUD test", version:"1",
    permissions:["scripting"], host_permissions:["https://*/*"], background:{service_worker:"w.js"}}));
  await writeFile(join(dir,"w.js"), `globalThis.got=[];chrome.runtime.onMessage.addListener((request,sender,respond)=>{
    got.push({request,tab:sender.tab?.id,frame:sender.frameId,doc:sender.documentId,url:sender.url,
      own:sender.id===chrome.runtime.id});respond({ok:true});});`);
  let context;
  t.after(async () => {
    await context?.close();
    await Promise.all([dir,profile].map(path => rm(path,{recursive:true,force:true})));
  });
  context = await chromium.launchPersistentContext(profile, {channel:"chromium", headless:true,
    args:[`--disable-extensions-except=${dir}`, `--load-extension=${dir}`], viewport:{width:800,height:600}});
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const page = await context.newPage();
  await page.route("**/*", route => route.fulfill({contentType:"text/html",
    headers:{"content-security-policy":"default-src 'none'"}, body:"<!doctype html><p>Strict"}));
  await page.goto(origin);
  const loaded = await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({url:"https://hud.example/*"});
    const [answer] = await chrome.scripting.executeScript({target:{tabId:tab.id},world:"ISOLATED",files:["hud.js"]});
    globalThis.pin = {tabId:tab.id, documentId:answer.documentId};
    const send = message => chrome.tabs.sendMessage(tab.id, message, {documentId:answer.documentId});
    globalThis.send = send;
    return {...pin, shown:await send({companionHud:"show",token:"real",view:{state:"working",label:"Clicking"}})};
  });
  assert.deepEqual(loaded.shown, {ok:true});
  // The Stop button is top centre. Its real box is private to the closed
  // root, so sweep the pill until the worker hears from it.
  const stopped = () => worker.evaluate(() => got.find(item => item.request.hud === "stop") ?? null);
  for (let x = 420; x < 560 && !await stopped(); x += 12) await page.mouse.click(x, 24);
  assert.deepEqual(await stopped(), {request:{hud:"stop",token:"real"}, tab:loaded.tabId, frame:0,
    doc:loaded.documentId, url:origin + "/", own:true});
  // The page's policy did not strip the isolated style sheet.
  assert.equal(await page.locator(selector).evaluate(el => getComputedStyle(el).position), "fixed");
  assert.equal(await page.evaluate(() => document.elementFromPoint(3,300).tagName), "HTML");
  await page.goto(origin + "/next");
  assert.equal(await page.locator(selector).count(), 0);
  await assert.rejects(worker.evaluate(() => send({companionHud:"show",token:"next",view:{state:"idle"}})));
});

// ---- worker lifecycle ------------------------------------------------------
function event() {
  const listeners = [];
  return {addListener:fn => listeners.push(fn), emit:(...args) => listeners.map(fn => fn(...args))};
}

async function controls(t, {automatic = false, mode, showHud} = {}) {
  const tab = {id:1, windowId:5, active:true, url:origin + "/pens", status:"complete"};
  const port = {onMessage:event(), onDisconnect:event(), sent:[], ended:false,
    postMessage(message) { this.sent.push(message); }, disconnect() { this.ended = true; }};
  const background = {onMessage:event(), onDisconnect:event(), postMessage() {}, disconnect() {}};
  const prefix = "chrome-extension://companion/";
  const log = [], onUpdated = event(), onMessage = event(), onActivated = event();
  const page = {doc:"doc1", read:{}};
  let opens = 0;
  const chrome = {
    commands:{onCommand:event()},
    alarms:{onAlarm:event(), clear:async () => {}, create:async () => {}},
    runtime:{id:"companion", getURL:f => prefix + f, getManifest:() => ({version:"0.15.0"}), onMessage,
      sendMessage:async () => {}, onStartup:event(), onInstalled:event(), connectNative:() => opens++ ? port : background},
    action:{setBadgeText:async () => {}, setBadgeBackgroundColor:async () => {}, openPopup:async () => {}},
    tabs:{query:async () => [tab], get:async () => tab, onUpdated, onActivated, onReplaced:event(), onRemoved:event(),
      onDetached:event(), sendMessage:async (tabId, message, {documentId}) => {
        log.push({kind:message.companionHud, tabId, documentId, ...message});
        if (documentId !== page.doc) throw Error("No document");
        return {ok:true};
      },
      captureVisibleTab:async () => { log.push({kind:"capture"}); throw Error("Restricted"); }},
    windows:{getLastFocused:async () => ({id:5, state:"normal"}), onFocusChanged:event(), WINDOW_ID_NONE:-1},
    scripting:{executeScript:async ({files, args}) => {
      if (files) { log.push({kind:"load", files}); return [{documentId:page.doc, frameId:0}]; }
      const phase = args[2] ?? "scroll";
      const result = phase === "read" ? page.read : {kind:"button", label:"Buy", autoLink:false};
      return [{documentId:page.doc, frameId:0, result:result.error ? {ok:false,error:result.error} : {ok:true,data:result}}];
    }},
    storage:{local:{get:async key => key === "policy" ? {policy:mode ? {mode} : {}} : key === "showHud" ? {showHud} : {},
      set:async () => {}}, managed:{get:async () => ({})}, onChanged:event()},
  };
  if (automatic) chrome.permissions = {onAdded:event(), onRemoved:event(), enabled:false,
    contains:async () => chrome.permissions.enabled};
  const previous = globalThis.chrome;
  globalThis.chrome = chrome;
  await import("../../extension/shared-tab/worker.mjs?hud=" + crypto.randomUUID());
  background.onMessage.emit({type:"ready"});
  const popupSender = {id:"companion", url:prefix + "popup.html"};
  const ui = request => new Promise(resolve => onMessage.emit({tabId:tab.id, origin, ...request}, popupSender, resolve));
  const panel = request => new Promise(resolve => onMessage.emit(request, {...popupSender, url:prefix + "panel.html"}, resolve));
  t.after(async () => {
    try { await ui({ui:"stop"}); if (automatic) { chrome.permissions.enabled = false; await ui({ui:"access"}); } }
    finally { if (previous) globalThis.chrome = previous; else delete globalThis.chrome; }
  });
  const settle = async () => { for (let i = 0; i < 6; i++) await turn(); };
  const command = async (id, op, extra = {}) => { port.onMessage.emit({type:"command", id, op, ...extra}); await settle(); };
  const pair = async () => {
    await ui({ui:"share", code:"01234567", keepPaired:true});
    port.onMessage.emit({type:"paired"});
    await settle();
  };
  const shows = () => log.filter(item => item.kind === "show");
  const last = () => log.filter(item => item.kind === "show" || item.kind === "hide").at(-1);
  const hud = (request, sender = {}) => new Promise(resolve => onMessage.emit(request, {id:"companion",
    tab:{id:1}, frameId:0, documentId:"doc1", url:origin + "/pens", ...sender}, resolve));
  return {tab, chrome, ui, panel, port, log, page, pair, command, settle, shows, last, hud, onUpdated, onActivated};
}

test("a pinned document gets one load, then small state messages", async t => {
  const {pair,command,log,last,shows,ui,settle} = await controls(t);
  await pair();
  assert.deepEqual(log, [], "nothing is drawn before a document is pinned");
  t.mock.timers.enable({apis:["setTimeout"]});
  await command("r","read",{query:"pens"});
  assert.deepEqual(last().view, {state:"working", label:"Reading", mode:""});
  t.mock.timers.tick(1000);
  await settle();
  assert.deepEqual(last().view, {state:"idle", label:"", mode:""});
  const count = shows().length;
  await command("r2","read");
  await command("c","click",{ref:"elem"});
  assert.deepEqual(last().view, {state:"waiting", label:"", mode:""});
  await ui({ui:"decision", token:(await ui({ui:"status"})).pending.token, allow:true});
  await settle();
  assert.deepEqual(last().view, {state:"working", label:"Clicking", mode:""});
  assert.equal(log.filter(item => item.files?.[0] === "hud.js").length, 1);
  assert.ok(shows().length - count <= 4, "quick work does not flicker");
  assert.ok(!JSON.stringify(log).includes("pens") && !JSON.stringify(log).includes("Buy"));
  await ui({ui:"stop"});
  await settle();
  assert.equal(last().kind, "hide");
});

test("only the page's own display, with every pin matching, can stop sharing", async t => {
  const {pair,command,log,last,port,hud,chrome,settle} = await controls(t);
  await pair();
  await command("r","read");
  const {token} = last();
  for (const [request, sender] of [
    [{hud:"stop", token:"guess"}, {}], [{hud:"stop"}, {}], [{hud:"stop", token}, {tab:{id:2}}],
    [{hud:"stop", token}, {frameId:1}], [{hud:"stop", token}, {documentId:"doc2"}],
    [{hud:"stop", token}, {url:"https://elsewhere.example/"}], [{hud:"stop", token}, {tab:undefined}],
  ]) assert.deepEqual(await hud(request, sender), {ok:false}, JSON.stringify([request,sender]));
  let answered = false;
  chrome.runtime.onMessage.emit({hud:"stop", token}, {id:"another-extension", tab:{id:1}, frameId:0, documentId:"doc1",
    url:origin + "/"}, () => { answered = true; });
  assert.equal(answered, false);
  assert.equal(port.ended, false);
  assert.deepEqual(await hud({hud:"check", token}), {ok:true});
  assert.deepEqual(await hud({hud:"stop", token}), {ok:true});
  await settle();
  assert.equal(port.ended, true);
  assert.equal(last().kind, "hide");
  assert.deepEqual(await hud({hud:"check", token}), {ok:false});
  assert.ok(!JSON.stringify(port.sent).includes(token));
});

// Automatic screenshots come from the debugger. The page checks always pass.
function fakeCapture(chrome, take) {
  chrome.tabs.getZoom = async () => 1;
  chrome.debugger = {onEvent:event(), onDetach:event(), attach:async () => {}, detach:async () => {},
    sendCommand:async (target, method) => method === "Page.captureScreenshot" ? take() : {}};
  const execute = chrome.scripting.executeScript;
  chrome.scripting.executeScript = async details => details.args?.[2] === "prepare"
    ? [{documentId:"doc1", frameId:0, result:{ok:true, data:{viewport:[800,600], scroll:[0,0], dpr:1,
      boxes:[], frames:[], children:0, others:0}}}]
    : execute(details);
}

test("a yolo screenshot and each recorded frame are concealed around the capture", async t => {
  const {chrome,ui,port,command,log,settle} = await controls(t,{automatic:true, mode:"yolo"});
  chrome.permissions.enabled = true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel = "a".repeat(32);
  await command("start","start",{channel});
  await command("read","read",{channel});
  fakeCapture(chrome, async () => { log.push({kind:"capture"}); throw Error("Restricted"); });
  log.length = 0;
  await command("shot","screenshot",{channel});
  await new Promise(resolve => setTimeout(resolve, 900));
  const order = log.map(item => item.kind).filter(kind => ["conceal","capture","reveal"].includes(kind));
  // A capture that changes nothing is tried twice, concealed both times.
  assert.deepEqual(order, ["conceal","capture","reveal","conceal","capture","reveal"]);
  assert.equal(log.find(item => item.kind === "conceal").input, false);
  log.length = 0;
  await command("gif","gif",{channel, action:"start"});
  await settle();
  const recorded = log.map(item => item.kind).filter(kind => ["hide","conceal","capture","reveal"].includes(kind));
  assert.deepEqual(recorded.slice(0,3), ["conceal","capture","reveal"]);
  assert.equal(recorded.includes("hide"), false, "Stop stays on the page of an automatic task");
});

test("a Stop during concealment ends the task before any result is returned", async t => {
  const {chrome,ui,port,command,log,hud,last,settle} = await controls(t,{automatic:true, mode:"yolo"});
  chrome.permissions.enabled = true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel = "d".repeat(32);
  await command("start","start",{channel});
  await command("read","read",{channel});
  const {token} = last();
  let answer;
  fakeCapture(chrome, async () => {
    answer = await hud({hud:"stop", token});
    return {data:"AA=="};
  });
  await command("shot","screenshot",{channel});
  for (let i = 0; !answer && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
  await settle();
  assert.deepEqual(answer, {ok:true});
  assert.equal(port.sent.some(message => message.id === "shot"), false, "no result after Stop");
  assert.ok(port.sent.some(message => message.type === "stop"));
  assert.equal(log.at(-1).kind === "show", false);
});

test("a Stop already in flight when the display is redrawn still counts", async t => {
  const {pair,command,last,port,hud,onUpdated,tab,settle} = await controls(t);
  await pair();
  await command("r","read");
  const {token} = last();
  onUpdated.emit(tab.id,{status:"loading"},tab);
  await settle();
  assert.equal(last().kind, "hide");
  assert.deepEqual(await hud({hud:"check", token}), {ok:false});
  assert.deepEqual(await hud({hud:"stop", token}), {ok:true});
  assert.equal(port.ended, true);
});

test("background tasks keep it, sign-in and refused pages never show it, navigation redraws", async t => {
  const {chrome,ui,port,command,log,settle,last,page,tab,onActivated,onUpdated,panel} =
    await controls(t,{automatic:true, mode:"yolo"});
  chrome.permissions.enabled = true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel = "b".repeat(32);
  await command("start","start",{channel});
  await command("read","read",{channel});
  assert.equal(last().view.mode, "yolo");

  tab.active = false;
  log.length = 0;
  onActivated.emit({windowId:5, tabId:9});
  await settle();
  assert.equal(log.some(item => item.kind === "hide"), false, "a background task stays marked");

  onUpdated.emit(tab.id, {status:"loading"}, tab);
  await settle();
  assert.equal(last().kind, "hide");
  page.doc = "doc2";
  log.length = 0;
  await command("read2","read",{channel});
  assert.equal(log.filter(item => item.kind === "load").length, 1);
  assert.equal(last().documentId, "doc2");

  page.read = {error:"This page contains a protected field."};
  await command("read3","read",{channel});
  assert.equal(last().kind, "hide");
  page.doc = "doc3";
  page.read = {signIn:true};
  log.length = 0;
  await command("read4","read",{channel});
  assert.deepEqual(log.filter(item => item.kind === "load" || item.kind === "show"), []);

  page.read = {};
  page.doc = "doc4";
  await command("read5","read",{channel});
  assert.equal(last().kind, "show");
  await panel({action:"hud", enabled:false});
  await settle();
  assert.equal(last().kind, "hide");
  log.length = 0;
  await command("read6","read",{channel});
  assert.deepEqual(log, []);
  await panel({action:"hud", enabled:true});
  await settle();
  assert.equal(last().kind, "show");
});

test("switching away from a manual share hides it", async t => {
  const first = await controls(t);
  await first.pair();
  await first.command("r","read");
  first.tab.active = false;
  first.onActivated.emit({windowId:5, tabId:9});
  await first.settle();
  assert.equal(first.last().kind, "hide");
});

test("a saved off setting is kept", async t => {
  const off = await controls(t,{showHud:false});
  await off.pair();
  await off.command("r","read");
  assert.deepEqual(off.log, []);
});

test("a page that cannot answer is not captured, and a drawing failure changes no result", async t => {
  const {chrome,ui,port,command,log,settle} = await controls(t,{automatic:true, mode:"yolo"});
  chrome.permissions.enabled = true;
  await ui({ui:"access"});
  port.onMessage.emit({type:"ready"});
  const channel = "c".repeat(32);
  await command("start","start",{channel});
  chrome.tabs.sendMessage = async () => { throw Error("gone"); };
  await command("read","read",{channel});
  assert.equal(port.sent.at(-1).ok, true);
  chrome.tabs.sendMessage = async (id, message) => {
    if (message.companionHud === "conceal") return new Promise(() => {});
    return {ok:true};
  };
  await command("read2","read",{channel});
  t.mock.timers.enable({apis:["setTimeout"]});
  log.length = 0;
  await command("shot","screenshot",{channel});
  t.mock.timers.tick(1500);
  await settle();
  assert.equal(log.some(item => item.kind === "capture"), false);
  assert.equal(port.sent.at(-1).id, "shot");
  assert.equal(port.sent.at(-1).ok, false);
});
