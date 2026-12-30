import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { chromium } from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import { allowed, createWorkflows, nextRun } from "../../extension/shared-tab/workflows.mjs";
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
  let changed;
  const event = { addListener() {} };
  const local = {
    policy: { mode: "auto", paused: false },
    get: async (key) => ({ [key]: structuredClone(local[key]) }),
    async set({ policy }) {
      local.policy = structuredClone(policy);
      changed({ policy: { newValue: local.policy } }, "local");
    },
  };
  globalThis.chrome = {
    storage: {
      local,
      managed: { get: async () => ({}) },
      onChanged: { addListener: (listener) => (changed = listener) },
    },
    alarms: { onAlarm: event },
    runtime: { onStartup: event },
  };
  const stopAll = t.mock.fn();
  const workflows = createWorkflows({ notify() {}, stopAll });
  await workflows.ready;
  return { workflows, local, stopAll };
}

const settings = { mode: "manual", allow: [], block: ["https://blocked.test"], trusted: [] };
const apply = { action: "policy", ...settings, paused: false };
const pause = { action: "pause", paused: true };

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
