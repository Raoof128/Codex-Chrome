import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { chromium } from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import { allowed, createPanelRefresh, createWorkflows, nextRun } from "../../extension/shared-tab/workflows.mjs";
import { base64, encodeGif } from "../../extension/shared-tab/gif.mjs";
import { record } from "../../extension/shared-tab/inspector.mjs";

test("admin deny wins over local allow and lists require exact origins", () => {
  const site = "https://example.org";
  assert.equal(allowed(site, {}, {}), true);
  assert.equal(allowed(site, { allow: [site] }, { Enabled: false }), false);
  assert.equal(allowed(site, { allow: [site] }, { Block: [site] }), false);
  assert.equal(allowed(site, { block: [site] }, { Allow: [site] }), false);
  assert.equal(allowed("https://example.org.attacker.invalid", { allow: [site] }, {}), false);
  assert.equal(allowed("file:///private", {}, {}), false);
});

async function simulatedPolicy(t) {
  const previous = globalThis.chrome;
  t.after(() => {
    if (previous) globalThis.chrome = previous;
    else delete globalThis.chrome;
  });
  let changed, onAlarm;
  const event = { addListener() {} };
  const local = {
    policy: { mode: "auto", paused: false },
    get: async (key) => ({ [key]: structuredClone(local[key]) }),
    async set(values) {
      Object.assign(local, structuredClone(values));
      changed(Object.fromEntries(Object.keys(values).map((key) => [key, { newValue: local[key] }])), "local");
    },
  };
  globalThis.chrome = {
    storage: {
      local,
      managed: { get: async () => ({}) },
      onChanged: { addListener: (listener) => (changed = listener) },
    },
    alarms: { onAlarm: { addListener: (listener) => (onAlarm = listener) }, create: async () => {}, clear: async () => {} },
    runtime: { onStartup: event },
  };
  const stopAll = t.mock.fn();
  const workflows = createWorkflows({ notify() {}, stopAll, browserId: () => "test" });
  await workflows.ready;
  return { workflows, local, stopAll, onAlarm };
}

const settings = { mode: "manual", allow: [], block: ["https://blocked.test"], trusted: [] };
const apply = { action: "policy", ...settings, paused: false };
const pause = { action: "pause", paused: true };

test("panel reads history and shortcuts together while the active tab is still pending", async (t) => {
  const { workflows, local } = await simulatedPolicy(t);
  const tab = Promise.withResolvers();
  chrome.tabs = { query: () => tab.promise };
  const saved = { history: [{ id: "draft" }], shortcuts: [{ id: "summary" }] };
  local.get = t.mock.fn(async () => structuredClone(saved));
  const pending = workflows.panel({ action: "status" });
  await turn();
  assert.deepEqual(local.get.mock.calls.map(({ arguments: args }) => args), [[["history", "shortcuts"]]]);
  tab.resolve([{ url: "https://example.org/private" }]);
  const result = await pending;
  assert.equal(result.origin, "https://example.org");
  assert.deepEqual(result.history, saved.history);
  assert.deepEqual(result.shortcuts, saved.shortcuts);
  delete saved.history;
  delete saved.shortcuts;
  const fresh = await workflows.panel({ action: "status" });
  assert.deepEqual(fresh.history, []);
  assert.deepEqual(fresh.shortcuts, []);
});

test("panel send rechecks the tab and origin after history, even for two tabs on one site", async (t) => {
  const { workflows, local } = await simulatedPolicy(t);
  const original = { id: 17, url: "https://example.org/private" };
  let active = original;
  chrome.tabs = { query: async () => [active] };
  chrome.runtime.connectNative = t.mock.fn();
  const { tabId, origin } = await workflows.panel({ action: "status" });
  assert.equal(tabId, original.id);
  const send = { action: "send", target: { tabId, origin }, prompt: "Review this page" };
  const waiting = Promise.withResolvers();
  local.get = async () => waiting.promise;
  const job = workflows.panel({ ...send, id: "saved" });
  await turn();
  active = { ...original, id: 18 };
  waiting.resolve({ history: [{ id: "saved", thread: "test" }] });
  await assert.rejects(job, /selected tab changed/);
  for (const tab of [
    { ...original, url: "https://another.example/" },
    { ...original, incognito: true },
    { ...original, pendingUrl: "https://another.example/" },
    undefined,
  ]) {
    active = tab;
    await assert.rejects(workflows.panel(send), /selected tab changed/);
  }
  assert.equal(chrome.runtime.connectNative.mock.callCount(), 0);
});

test("panel tab checks keep target details out of native messages and history", async (t) => {
  const { workflows, local } = await simulatedPolicy(t);
  const postMessage = t.mock.fn();
  let complete;
  chrome.tabs = { query: async () => [{ id: 17, url: "https://example.org/private" }] };
  chrome.runtime.connectNative = () => ({
    onDisconnect: { addListener() {} },
    onMessage: { addListener: (listener) => (complete = listener) },
    postMessage,
    disconnect() {},
  });
  const send = { action: "send", prompt: "Review this page" };
  await workflows.panel({ ...send, target: { tabId: 17, origin: "https://example.org" } });
  const [message] = postMessage.mock.calls[0].arguments;
  assert.equal(message.direct, true);
  await complete({ type: "answer", text: "Done" });
  assert.doesNotMatch(JSON.stringify([message, local.history]), /tabId|target|example\.org/);
  delete chrome.tabs;
  await workflows.panel(send);
  assert.equal(postMessage.mock.callCount(), 2);
});

test("a burst during a status read needs just one more read and shows the latest review", async (t) => {
  const pending = Promise.withResolvers();
  const read = t.mock.fn(async () => ({ reviewing: true }));
  read.mock.mockImplementationOnce(() => pending.promise);
  const rendered = [];
  const { update } = createPanelRefresh(read, (value) => rendered.push(value));
  const first = update();
  await turn();
  for (let i = 0; i < 25; i++) update();
  assert.equal(read.mock.callCount(), 1);
  pending.resolve({ reviewing: false });
  await first;
  assert.equal(read.mock.callCount(), 2);
  assert.deepEqual(rendered, [{ reviewing: true }]);
  await Promise.all(Array.from({ length: 25 }, () => update()));
  assert.equal(read.mock.callCount(), 3);
});

test("explicit refresh bypasses a stalled update, discards its error and recovers after failure", async (t) => {
  const pending = Promise.withResolvers();
  const read = t.mock.fn(async () => ({ paused: true }));
  read.mock.mockImplementationOnce(() => pending.promise);
  const rendered = [];
  const { refresh, update } = createPanelRefresh(read, (value) => rendered.push(value));
  const old = update();
  await turn();
  update();
  await refresh();
  pending.reject(Error("obsolete"));
  await old;
  assert.equal(read.mock.callCount(), 2);
  assert.deepEqual(rendered, [{ paused: true }]);
  read.mock.mockImplementationOnce(async () => { throw Error("unavailable"); });
  await assert.rejects(update(), /unavailable/);
  await update();
  assert.equal(rendered.length, 2);
});

for (const [first, second] of [[pause, apply], [apply, pause]]) {
  test(`concurrent ${first.action} then ${second.action} preserves both settings and pause`, async (t) => {
    const { workflows, local } = await simulatedPolicy(t);
    await Promise.all([workflows.panel(first), workflows.panel(second)]);
    assert.deepEqual(local.policy, { ...settings, paused: true });
    assert.equal(workflows.paused, true);
    await workflows.panel({ action: "pause", paused: false });
    assert.equal(workflows.paused, false);
    assert.equal(workflows.check("https://blocked.test"), false);
    assert.equal(workflows.yolo({ channel: "test", chromeYolo: true }), false);
  });
}

test("pause stops access immediately through an earlier policy write and its storage event", async (t) => {
  const { workflows, local, stopAll } = await simulatedPolicy(t);
  const writes = [Promise.withResolvers(), Promise.withResolvers()];
  const save = local.set;
  let index = 0;
  local.set = async (data) => {
    await writes[index++].promise;
    await save(data);
  };
  const applying = workflows.panel(apply);
  await turn();
  const pausing = workflows.panel(pause);
  await turn();
  assert.equal(stopAll.mock.callCount(), 1);
  assert.equal(workflows.paused, true);
  writes[0].resolve();
  await turn();
  assert.equal(workflows.check("https://example.org"), false);
  writes[1].resolve();
  await Promise.all([applying, pausing]);
  assert.deepEqual(local.policy, { ...settings, paused: true });
});

test("failed pause keeps access closed and later policy writes can recover", async (t) => {
  const { workflows, local } = await simulatedPolicy(t);
  const save = local.set;
  local.set = async () => { throw Error("storage unavailable"); };
  await assert.rejects(workflows.panel(pause), /storage unavailable/);
  local.set = save;
  await workflows.panel(apply);
  assert.equal(workflows.paused, true);
  assert.equal(local.policy.paused, true);
  await workflows.panel({ action: "pause", paused: false });
  assert.equal(workflows.check("https://example.org"), true);
});

const shortcut = {
  id: "one", name: "Morning", prompt: "Review my schedule.",
  schedule: { repeat: "daily", start: "2031-02-03T09:00" },
};
for (const [change, edit] of [
  ["deleted", { action: "delete" }],
  ["unscheduled", { action: "save", schedule: null }],
  ["rescheduled", { action: "save", schedule: { ...shortcut.schedule, repeat: "weekly" } }],
  ["rewritten", { action: "save", prompt: "Different instructions." }],
]) {
  test(`${change} shortcuts cannot run from an in-flight or delayed old alarm`, async (t) => {
    const { workflows, local, onAlarm } = await simulatedPolicy(t);
    local.shortcuts = [structuredClone(shortcut)];
    chrome.runtime.connectNative = t.mock.fn();
    const delay = Promise.withResolvers();
    const create = t.mock.fn(async () => {});
    create.mock.mockImplementationOnce(() => delay.promise);
    chrome.alarms.create = create;
    const old = { name: "codex-task-one", scheduledTime: Date.now() - 1000 };
    const firing = onAlarm(old);
    await turn();
    assert.equal(create.mock.callCount(), 1);
    await workflows.panel({ ...shortcut, ...edit });
    delay.resolve();
    await firing;
    await onAlarm(old);
    assert.equal(chrome.runtime.connectNative.mock.callCount(), 0);
  });
}

test("the old alarm stays inactive while an edit is being written", async (t) => {
  const { workflows, local, onAlarm } = await simulatedPolicy(t);
  local.shortcuts = [structuredClone(shortcut)];
  chrome.runtime.connectNative = t.mock.fn();
  const writing = Promise.withResolvers();
  const set = local.set;
  local.set = async (values) => {
    await writing.promise;
    await set(values);
  };
  const saving = workflows.panel({ ...shortcut, action: "save", schedule: null });
  await turn();
  await onAlarm({ name: "codex-task-one", scheduledTime: Date.now() });
  writing.resolve();
  await saving;
  assert.equal(chrome.runtime.connectNative.mock.callCount(), 0);
});

test("a current scheduled shortcut runs once without a direct user grant and rearms", async (t) => {
  const { workflows, local, onAlarm } = await simulatedPolicy(t);
  const event = { addListener() {} };
  const postMessage = t.mock.fn();
  chrome.runtime.connectNative = () => ({ onDisconnect: event, onMessage: event, postMessage });
  chrome.alarms.create = t.mock.fn(async () => {});
  await workflows.panel({ ...shortcut, action: "save" });
  const [item] = local.shortcuts;
  const alarm = { name: "codex-task-" + item.id, scheduledTime: item.scheduledSince + 1000 };
  await Promise.all([onAlarm(alarm), onAlarm(alarm)]);
  assert.equal(chrome.alarms.create.mock.callCount(), 2);
  assert.equal(postMessage.mock.callCount(), 1);
  const [sent] = postMessage.mock.calls[0].arguments;
  assert.equal(sent.prompt, shortcut.prompt);
  assert.equal(sent.scheduled, true);
  assert.equal(sent.direct, undefined);
});

test("a skipped Sydney clock hour affects just the transition day", (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  process.env.TZ = "Australia/Sydney";
  const schedule = { repeat: "daily", start: "2026-10-03T02:30" };
  const skipped = nextRun(schedule, Date.parse("2026-10-03T12:00"));
  assert.equal(skipped, Date.parse("2026-10-04T03:30"));
  assert.equal(nextRun(schedule, skipped), Date.parse("2026-10-05T02:30"));
});

test("schedules preserve local time, weekday and calendar day through a short month", () => {
  const at = (repeat, start, now = start) => new Date(nextRun({ repeat, start }, +new Date(now)));
  const jan = "2027-01-31T18:45";
  assert.equal(at("monthly", jan).getDate(), 28);
  assert.equal(at("monthly", jan, "2027-03-01T12:00").getDate(), 31);
  assert.equal(at("weekly", jan).getDay(), new Date(jan).getDay());
  assert.equal(at("yearly", "2028-02-29T16:00").getDate(), 28);
  assert.equal(at("daily", jan).getHours(), 18);
  assert.throws(() => at("hourly", jan));
  assert.throws(() => at("daily", "invalid"));
});

test("debugger buffers isolate top frame, redact queries, exclude headers and cap records", () => {
  const d = { frame: "one", contexts: new Set(), origin: "https://app.test", network: [], console: [] };
  record(d, "Runtime.executionContextCreated", {
    context: { origin: d.origin, id: 1, auxData: { frame: d.frame, frameId: d.frame, isDefault: true } },
  });
  for (const id of [1, 2])
    record(d, "Runtime.consoleAPICalled", {
      executionContextId: id,
      type: "error",
      args: [
        { type: "string", value: "message " + id + " token=PRIVATE" },
        { type: "object", value: "PRIVATE" },
      ],
    });
  for (const url of ["https://other.test/", d.origin + "/report?token=PRIVATE"])
    record(d, "Network.responseReceived", {
      frameId: d.frame,
      type: "Fetch",
      response: { url, status: 200, headers: { secret: "PRIVATE" } },
    });
  assert.equal(d.network.length, 1);
  assert.equal(d.console.length, 1);
  assert.equal(d.network[0].path, "/report");
  assert.ok(!JSON.stringify(d).includes("PRIVATE"));
  for (let i = 0; i < 120; i++)
    record(d, "Runtime.consoleAPICalled", { executionContextId: 1, type: "info", args: [] });
  assert.equal(d.console.length, 100);
});

test("a real decoder reads a multi-frame GIF across dictionary resets", async (t) => {
  const pixels = new Uint8Array(120 * 70 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 255;
    pixels[i + 3] = 255;
  }
  const url = "data:image/gif;base64," + base64(encodeGif([pixels, new Uint8Array(pixels.length)], 120, 70));
  const browser = await chromium.launch({ channel: "chromium", headless: true, chromiumSandbox: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const result = await page.evaluate(async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    return [image.naturalWidth, image.naturalHeight, ...ctx.getImageData(119, 69, 1, 1).data];
  }, url);
  assert.deepEqual(result, [120, 70, 255, 0, 0, 255]);
});
