import assert from "node:assert/strict";
import {setImmediate as turn} from "node:timers/promises";
import test from "node:test";
import {LinkError, dialogMessage, openLink, releaseLink, setupLinks, unlink} from "../../extension/shared-tab/cdp.mjs";

function event() {
  const listeners = [];
  return {addListener:fn => listeners.push(fn), emit:(...args) => listeners.forEach(fn => fn(...args))};
}

// Chrome's observable rules: one debugger per tab, and detach only removes ours.
const fake = {attached:new Set(), calls:[], cancelled:[], hold:new Set(), attachGate:null, foreign:false};
globalThis.chrome = {debugger:{
  onEvent:event(), onDetach:event(),
  async attach({tabId}) {
    fake.calls.push("attach");
    if (fake.attachGate) await fake.attachGate;
    if (fake.foreign || fake.attached.has(tabId)) throw Error("Another debugger is already attached to the tab with id: " + tabId);
    fake.attached.add(tabId);
  },
  async detach({tabId}) {
    fake.calls.push("detach");
    if (fake.foreign || !fake.attached.delete(tabId)) throw Error("Debugger is not attached");
  },
  async sendCommand({tabId}, method, params) {
    fake.calls.push(method + (params.enabled === false ? " off" : ""));
    if (fake.hold.has(method) || fake.hold.has(method + ":" + params.type)) return new Promise(() => {});
    return {};
  },
}};
setupLinks((session, byUser) => fake.cancelled.push(byUser));
const fire = (tabId, method, params = {}) => chrome.debugger.onEvent.emit({tabId}, method, params);
const dialog = (tabId, type = "confirm") => fire(tabId, "Page.javascriptDialogOpening", {type, message:"Sure?", url:"https://a.test/"});

let next = 0;
function session() {
  fake.calls.length = 0; fake.cancelled.length = 0; fake.hold.clear(); fake.attachGate = null; fake.foreign = false;
  return {tabId:++next, link:null};
}
const yes = () => true;

test("two callers at once share one attachment", async () => {
  const s = session();
  const [a, b] = await Promise.all([openLink(s, "input", yes), openLink(s, "inspector", yes)]);
  assert.equal(a, b);
  assert.equal(fake.calls.filter(c => c === "attach").length, 1);
  assert.equal(fake.calls.filter(c => c === "Page.enable").length, 1);
  assert.deepEqual([...a.uses].sort(), ["input", "inspector"]);
  unlink(s);
  assert.equal(fake.attached.has(s.tabId), false);
});

test("a request invalidated while waiting never asks Chrome for focus", async () => {
  const s = session(), gate = Promise.withResolvers();
  fake.attachGate = gate.promise;
  const inspector = openLink(s, "inspector", yes);
  let valid = true;
  const input = openLink(s, "input", () => valid);
  valid = false;
  gate.resolve();
  await assert.rejects(input, /changed/);
  assert.deepEqual([...(await inspector).uses], ["inspector"]);
  assert.deepEqual(fake.calls, ["attach", "Page.enable"]);
  unlink(s);
});

test("losing the document during setup unwinds only the new use", async () => {
  const focus = "Emulation.setFocusEmulationEnabled";
  for (const step of [focus, "Page.enable"]) {
    const s = session();
    await assert.rejects(openLink(s, "input", () => !fake.calls.includes(step)), /changed/);
    assert.equal(s.link, null);
    assert.equal(fake.attached.has(s.tabId), false);
    if (step === focus) assert.ok(!fake.calls.includes("Page.enable"));
  }
  const s = session(), inspector = await openLink(s, "inspector", yes);
  await assert.rejects(openLink(s, "input", () => !fake.calls.includes(focus)), /changed/);
  assert.equal(s.link, inspector);
  assert.deepEqual([...inspector.uses], ["inspector"]);
  assert.equal(fake.calls.at(-1), focus + " off");
  unlink(s);
});

test("every use watches for dialogs, only input asks for focus, and releasing input ends it", async () => {
  const s = session();
  await openLink(s, "inspector", yes);
  assert.ok(fake.calls.includes("Page.enable"));
  assert.ok(!fake.calls.includes("Emulation.setFocusEmulationEnabled"));
  await openLink(s, "input", yes);
  releaseLink(s, "input");
  await turn();
  assert.ok(fake.calls.includes("Emulation.setFocusEmulationEnabled off"));
  assert.ok(s.link, "the inspector still holds the link");
  releaseLink(s, "inspector");
  assert.equal(s.link, null);
});

test("a task that changes during attach leaves nothing attached", async () => {
  for (const change of [s => { s.tabId = 999; }, (s, state) => { state.valid = false; }, s => unlink(s)]) {
    const s = session(), tab = s.tabId, state = {valid:true};
    let release;
    fake.attachGate = new Promise(resolve => { release = resolve; });
    const opening = openLink(s, "input", () => state.valid);
    await turn();
    change(s, state);
    release();
    await assert.rejects(opening, LinkError);
    await turn();
    assert.equal(s.link, null);
    assert.equal(fake.attached.has(tab), false);
  }
});

test("Cancel on the banner during attach stops the task", async () => {
  const s = session();
  let release;
  fake.attachGate = new Promise(resolve => { release = resolve; });
  const opening = openLink(s, "input", yes);
  await turn();
  chrome.debugger.onDetach.emit({tabId:s.tabId}, "canceled_by_user");
  release();
  await assert.rejects(opening, LinkError);
  assert.deepEqual(fake.cancelled, [true]);
  assert.equal(s.link, null);
});

test("a tab that closes ends the link and rejects what is waiting", async () => {
  const s = session();
  const link = await openLink(s, "inspector", yes);
  fake.hold.add("Runtime.enable");
  const waiting = link.send("Runtime.enable");
  chrome.debugger.onDetach.emit({tabId:s.tabId}, "target_closed");
  await assert.rejects(waiting, /ended/);
  assert.deepEqual(fake.cancelled, [false]);
  assert.equal(s.link, null);
  await assert.rejects(link.send("Page.enable"), /ended/);
});

test("an attach that never returns gives up and detaches a late success", async t => {
  const s = session();
  let release;
  fake.attachGate = new Promise(resolve => { release = resolve; });
  t.mock.timers.enable({apis:["setTimeout"]});
  const opening = openLink(s, "input", yes);
  opening.catch(() => {});
  await turn();
  t.mock.timers.tick(10000);
  await assert.rejects(opening, /could not start/);
  release();
  await turn(); await turn();
  assert.equal(fake.attached.has(s.tabId), false);
});

test("a command timeout detaches so late input cannot land", async t => {
  const s = session();
  const link = await openLink(s, "input", yes);
  fake.hold.add("Input.insertText");
  t.mock.timers.enable({apis:["setTimeout"]});
  const typing = link.send("Input.insertText", {text:"a"});
  typing.catch(() => {});
  t.mock.timers.tick(5000);
  await assert.rejects(typing, error => error.late === true && /did not confirm/.test(error.message));
  assert.equal(s.link, null);
  assert.equal(fake.attached.has(s.tabId), false);
});

test("a setup that Chrome never confirms is reported as late", async t => {
  const s = session();
  fake.hold.add("Page.enable");
  t.mock.timers.enable({apis:["setTimeout"]});
  const opening = openLink(s, "dialog", yes);
  opening.catch(() => {});
  await turn(); await turn();
  t.mock.timers.tick(5000);
  await assert.rejects(opening, error => error.late === true);
  assert.equal(fake.attached.has(s.tabId), false);
});

test("our own stale attachment is replaced, another debugger is left alone", async () => {
  const s = session();
  fake.attached.add(s.tabId); // Left behind by a restarted worker.
  await openLink(s, "input", yes);
  assert.ok(s.link);
  unlink(s);
  const other = session();
  fake.foreign = true;
  await assert.rejects(openLink(other, "input", yes), /Close other debuggers/);
});

test("input that opens a dialog resolves at once and further commands are refused", async () => {
  const s = session();
  const link = await openLink(s, "input", yes);
  fake.hold.add("Input.dispatchMouseEvent");
  const click = link.send("Input.dispatchMouseEvent", {type:"mouseReleased"});
  dialog(s.tabId);
  assert.deepEqual(await click, {dialog:true});
  assert.equal(link.dialog.type, "confirm");
  fake.calls.length = 0;
  for (const method of ["Input.insertText", "Runtime.evaluate", "Page.captureScreenshot"])
    await assert.rejects(link.send(method), {message:dialogMessage});
  assert.deepEqual(fake.calls, [], "nothing reaches Chrome while the dialog is open");
  await link.send("Page.handleJavaScriptDialog", {accept:false});
  fire(s.tabId, "Page.javascriptDialogClosed", {result:false});
  assert.equal(link.dialog, null);
  await link.send("Input.insertText", {text:"a"});
});

test("a dialog rejects a waiting command without detaching", async t => {
  const s = session();
  const link = await openLink(s, "inspector", yes);
  fake.hold.add("Runtime.enable");
  t.mock.timers.enable({apis:["setTimeout"]});
  const enabling = link.send("Runtime.enable");
  dialog(s.tabId);
  await assert.rejects(enabling, {message:dialogMessage});
  t.mock.timers.tick(60000);
  assert.ok(s.link, "a detach would leave the dialog unanswerable");
});

test("releasing the last use keeps an open dialog answerable until it closes", async () => {
  const s = session();
  await openLink(s, "inspector", yes);
  dialog(s.tabId);
  releaseLink(s, "inspector");
  assert.ok(s.link);
  fire(s.tabId, "Page.javascriptDialogClosed");
  assert.equal(s.link, null);
  assert.equal(fake.attached.has(s.tabId), false);
});

test("stopping with an open dialog detaches and never answers it", async () => {
  const s = session();
  await openLink(s, "input", yes);
  dialog(s.tabId);
  fake.calls.length = 0;
  unlink(s);
  assert.deepEqual(fake.calls, ["detach"]);
});

test("no tool can send a method outside the list", async () => {
  const s = session();
  const link = await openLink(s, "input", yes);
  await assert.rejects(link.send("Page.navigate", {url:"https://a.test/"}), /Unsupported/);
  unlink(s);
});
