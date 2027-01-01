import assert from "node:assert/strict";
import {after, before, test} from "node:test";
import {chromium} from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import {waitForChange} from "../../extension/shared-tab/readiness.mjs";

const origin = "https://readiness.example";
let browser;
before(async () => {
  browser = await chromium.launch({channel:"chromium", headless:true, chromiumSandbox:true});
});
after(async () => browser?.close());

async function fixture(t) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route("**/*", route => route.fulfill({
    contentType:"text/html", body:"<!doctype html><button disabled>Wait</button>",
  }));
  await page.goto(origin);
  const cdp = await page.context().newCDPSession(page);
  const {frameTree} = await cdp.send("Page.getFrameTree");
  const {executionContextId:contextId} = await cdp.send("Page.createIsolatedWorld",
    {frameId:frameTree.frame.id, worldName:"readiness-test"});
  async function run(expression) {
    const {result, exceptionDetails} = await cdp.send("Runtime.evaluate",
      {expression, contextId, awaitPromise:true, returnByValue:true, timeout:3000});
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  // Count resources inside the isolated world, independently of the page.
  // Serialize the actual function alone, exactly as chrome.scripting does.
  await run(`
    const wait = (${waitForChange.toString()});
    const observers = new Set(), timers = new Set(), listeners = new Set();
    const schedule = setTimeout, unschedule = clearTimeout;
    globalThis.setTimeout = (cb, ms) => {
      const id = schedule(() => { timers.delete(id); cb(); }, ms);
      timers.add(id);
      return id;
    };
    globalThis.clearTimeout = id => { timers.delete(id); unschedule(id); };
    globalThis.MutationObserver = class extends MutationObserver {
      observe(...args) { super.observe(...args); observers.add(this); }
      disconnect() { observers.delete(this); super.disconnect(); }
    };
    const listen = addEventListener, unlisten = removeEventListener;
    globalThis.addEventListener = (event, fn, capture) => {
      if (event === "pagehide") listeners.add(fn);
      listen(event, fn, capture);
    };
    globalThis.removeEventListener = (event, fn, capture) => {
      if (event === "pagehide") listeners.delete(fn);
      unlisten(event, fn, capture);
    };
    const slot = Symbol.for("codex.companion.cancelReadiness");
    const resources = () => [observers.size, timers.size, listeners.size, Number(slot in globalThis)];
    let pending, prior;
  `);
  return {page, run};
}

const idle = [0, 0, 0, 0];
const watching = [1, 1, 1, 1];

test("a page change wakes the isolated wait once without exposing a page hook", async t => {
  const {page, run} = await fixture(t);
  assert.deepEqual(await run("pending = wait(location.origin, 400); resources()"), watching);
  const seen = await page.evaluate(() => {
    const pageHook = Symbol.for("codex.companion.cancelReadiness") in window;
    const button = document.createElement("button");
    button.textContent = "Private fixture label";
    document.body.append(button);
    return pageHook;
  });
  assert.equal(seen, false);
  assert.equal(await run("pending"), true);
  assert.deepEqual(await run("resources()"), idle);
});

test("enabled, relabelled, and replaced controls trigger an immediate recheck", async t => {
  const {run} = await fixture(t);
  for (const change of [
    "document.querySelector('button').disabled = false",
    "document.querySelector('button').setAttribute('aria-label', 'Next')",
    "document.querySelector('button').firstChild.data = 'Ready'",
    "document.documentElement.classList.add('ready')",
    "document.body.replaceWith(document.createElement('body'))",
  ]) {
    assert.equal(await run(`pending = wait(location.origin, 400); ${change}; pending`), true);
    assert.deepEqual(await run("resources()"), idle);
  }
});

test("a quiet page times out despite HUD insertion and unrelated data changes", async t => {
  const {run} = await fixture(t);
  const [changed, elapsed] = await run(`(async () => {
    const started = performance.now();
    const result = wait(location.origin, 40);
    document.documentElement.append(document.createElement("div"));
    document.body.setAttribute("data-tick", "1");
    return [await result, performance.now() - started];
  })()`);
  assert.equal(changed, false);
  assert.ok(elapsed >= 35);
  assert.deepEqual(await run("resources()"), idle);

  // Simulate a background tab whose timer hasn't run by the deadline.
  // A late mutation must still resolve as a timeout rather than a wake-up.
  assert.equal(await run(`
    let now = 0;
    performance.now = () => now;
    pending = wait(location.origin, 20);
    now = 25;
    document.body.append(document.createElement("button"));
    pending;
  `), false);
  assert.deepEqual(await run("resources()"), idle);
});

test("wrong origins, absent body and invalid budgets create no observer", async t => {
  const {run} = await fixture(t);
  for (const args of [
    "'https://elsewhere.example', 400", "location.origin + '/path', 400",
    "location.origin, 19", "location.origin, 401", "location.origin, '20'",
    "location.origin, 20.5", "location.origin, NaN",
  ]) {
    assert.deepEqual(await run(`pending = wait(${args}); resources()`), idle);
    assert.equal(await run("pending"), false);
  }
  assert.equal(await run("document.body.remove(); wait(location.origin, 20)"), false);
  assert.deepEqual(await run("resources()"), idle);
});

test("a new wait supersedes the old one and pagehide clears the replacement", async t => {
  const {run} = await fixture(t);
  const results = await run(`(async () => {
    prior = wait(location.origin, 400);
    pending = wait(location.origin, 400);
    const active = resources();
    dispatchEvent(new PageTransitionEvent("pagehide"));
    return [await prior, active, await pending, resources()];
  })()`);
  assert.deepEqual(results, [false, watching, false, idle]);
});

test("an observer setup failure removes the timer and pagehide listener", async t => {
  const {run} = await fixture(t);
  assert.equal(await run(`
    MutationObserver.prototype.observe = () => { throw Error("unavailable"); };
    wait(location.origin, 400);
  `), false);
  assert.deepEqual(await run("resources()"), idle);
});
