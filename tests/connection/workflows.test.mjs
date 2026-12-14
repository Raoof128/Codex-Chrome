import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import { allowed, nextRun } from "../../extension/shared-tab/workflows.mjs";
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
  const browser = await chromium.launch({ channel: "chrome", headless: true, chromiumSandbox: true });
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
