import assert from "node:assert/strict";
import {cp, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {chromium} from "../../spikes/connection/node_modules/playwright-core/index.mjs";

// The packaged worker runs in an extension page of Chrome for Testing, so
// chrome.debugger, chrome.scripting, chrome.dom and the canvas are all real.
// Only the native host is a stand-in. Playwright keeps every tab visible, so
// this cannot prove hidden-tab or minimised-window behaviour.
const harness = `
const ports = [];
function event() {
  const listeners = [];
  return {addListener: fn => listeners.push(fn), emit: (...args) => listeners.map(fn => fn(...args))};
}
chrome.runtime.connectNative = () => {
  const port = {onMessage:event(), onDisconnect:event(), sent:[], disconnect() {},
    postMessage(message) { this.sent.push(message); }};
  ports.push(port);
  return port;
};
await import("./worker.mjs");
const automatic = () => ports.find(port => port.sent.some(message => message.type === "automatic"));
let sequence = 0, joined = false;
globalThis.send = async (op, extra = {}) => {
  while (!automatic()) await new Promise(resolve => setTimeout(resolve, 20));
  const port = automatic(), id = "c" + ++sequence;
  if (!joined) { port.onMessage.emit({type:"ready"}); joined = true; }
  port.onMessage.emit({type:"command", channel:"${"b".repeat(32)}", id, op, ...extra});
  for (;;) {
    const reply = port.sent.find(message => message.id === id);
    if (reply) return reply;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
};
// Read colours back from a capture, at image coordinates.
globalThis.pixels = async (jpeg, points) => {
  const bitmap = await createImageBitmap(await (await fetch("data:image/jpeg;base64," + jpeg)).blob());
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
  context.drawImage(bitmap, 0, 0);
  return {size:[bitmap.width, bitmap.height], colours:points.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)])};
};
globalThis.loaded = true;
`;

const box = (left, top, colour) => `position:absolute;left:${left}px;top:${top}px;width:200px;height:40px;` +
  `border:0;margin:0;padding:0;background:${colour}`;
const main = `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0;background:#fff;height:2000px">
  <input name="username" value="SECRETNAME" style="${box(20, 20, "#f00")}">
  <input name="nickname" value="ordinary words" style="${box(20, 100, "#0f0")}">
  <div id="open"></div><div id="closed"></div>
  <button style="${box(20, 340, "#ff0")}">Preview</button>
  <div style="${box(300, 900, "#f0f")}"></div>
  <script>
    document.querySelector("#open").attachShadow({mode:"open"}).innerHTML = '<input name="iban" style="${box(20, 180, "#f00")}">';
    document.querySelector("#closed").attachShadow({mode:"closed"}).innerHTML = '<input name="passport" style="${box(20, 260, "#f00")}">';
  </script>`;
const framePage = body => `<!doctype html><body style="margin:0;background:#00f;height:100vh">${body}`;
const pages = {
  "/": main,
  "/safe": framePage("<p>Public</p>"),
  "/private": framePage('<input name="username" value="SECRETNAME">'),
  "/secret": `<!doctype html><input type="password" style="${box(20, 20, "#f00")}">`,
};

async function chrome(t, scale) {
  const folder = await mkdtemp(join(tmpdir(), "capture-chrome-"));
  const extension = join(folder, "extension");
  await cp(new URL("../../extension/shared-tab", import.meta.url), extension, {recursive:true});
  const manifest = JSON.parse(await readFile(join(extension, "manifest.json")));
  manifest.permissions.push("tabGroups");
  manifest.host_permissions = ["https://*/*"];
  delete manifest.optional_host_permissions;
  delete manifest.optional_permissions;
  await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
  await writeFile(join(extension, "harness.html"), '<!doctype html><script type="module" src="harness.mjs"></script>');
  await writeFile(join(extension, "harness.mjs"), harness);
  const context = await chromium.launchPersistentContext(join(folder, "profile"), {
    channel:"chromium", headless:true, chromiumSandbox:true, viewport:null,
    ignoreDefaultArgs:["--disable-extensions"],
    args:["--load-extension=" + extension, "--window-size=1000,800", "--force-device-scale-factor=" + scale],
  });
  t.after(async () => {
    await context.close();
    await rm(folder, {recursive:true, force:true});
  });
  await context.route("https://**/*", route => {
    const url = new URL(route.request().url());
    return route.fulfill({contentType:"text/html", body:pages[url.pathname] ?? "<!doctype html>"});
  });
  const target = context.pages()[0] ?? await context.newPage();
  const driver = await context.newPage();
  await driver.goto("chrome-extension://napjlmnohemcckhlcdjamdppcpheajaa/harness.html");
  await driver.waitForFunction(() => globalThis.loaded);
  await target.goto("https://shop.example/");
  await target.bringToFront();
  const send = (op, extra) => driver.evaluate(args => globalThis.send(...args), [op, extra]);
  const start = await send("start", {chromeYolo:true});
  assert.equal(start.ok, true, start.error);
  await driver.bringToFront();
  const shot = async extra => {
    const reply = await send("screenshot", extra);
    assert.equal(reply.ok, true, reply.error);
    return reply.data;
  };
  // Sample at CSS points, using the scale and region that the reply reports.
  const colours = async (data, points) => {
    const [left, top] = data.region ?? [0, 0];
    const {size, colours} = await driver.evaluate(args => globalThis.pixels(...args),
      [data.jpeg, points.map(([x, y]) => [Math.round((x - left) * data.scale), Math.round((y - top) * data.scale)])]);
    assert.deepEqual(size, [data.width, data.height]);
    return colours.map(([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) < 40 && (r < 150 || r > 215) ? (r > 215 ? "white" : "covered")
      : [r > 150 && "r", g > 150 && "g", b > 150 && "b"].filter(Boolean).join(""));
  };
  const frames = async list => {
    await target.evaluate(async list => {
      document.querySelectorAll("iframe").forEach(frame => frame.remove());
      await Promise.all(list.map((src, index) => new Promise(resolve => {
        const frame = document.createElement("iframe");
        frame.style.cssText = `position:absolute;left:${400 + index * 220}px;top:20px;width:200px;height:150px;border:0`;
        frame.onload = resolve;
        frame.src = src;
        document.body.append(frame);
      })));
    }, list);
  };
  return {context, target, driver, send, shot, colours, frames};
}

// Points avoid the Hidden label and sit just inside each field's edge.
const fields = [[30, 24], [30, 104], [30, 184], [30, 264], [30, 344]];

for (const scale of [1, 2]) {
  test(`real capture at device scale ${scale}: covers, coordinates and zoom`, async t => {
    const {target, shot, colours, send} = await chrome(t, scale);
    assert.equal(await target.evaluate(() => devicePixelRatio), scale);
    const viewport = await target.evaluate(() => [innerWidth, innerHeight]);

    const first = await shot();
    assert.deepEqual(first.viewport, viewport);
    assert.equal(first.scale, 1);
    assert.deepEqual([first.width, first.height], viewport);
    assert.equal(first.covered, 3);
    // Private fields are covered, including open and closed shadow roots. The
    // user's ordinary text and buttons stay visible.
    assert.deepEqual(await colours(first, fields), ["covered", "g", "covered", "covered", "rg"]);

    const zoom = await shot({x:10, y:90, width:240, height:60});
    assert.deepEqual([zoom.scale, zoom.width, zoom.height], [3, 720, 180]);
    // The field's corner is exactly where the conversion rule puts it.
    assert.deepEqual(await colours(zoom, [[22, 102], [218, 138], [15, 95], [230, 120]]), ["g", "g", "white", "white"]);

    await target.evaluate(() => scrollTo(0, 600));
    const scrolled = await shot({x:280, y:280, width:240, height:80});
    assert.deepEqual(await colours(scrolled, [[302, 302], [498, 338], [290, 290]]), ["rb", "rb", "white"]);
    const whole = await shot();
    assert.deepEqual(await colours(whole, [[302, 302], [498, 338], [290, 290]]), ["rb", "rb", "white"]);

    // Controls from an earlier read stay usable after screenshots.
    await target.evaluate(() => scrollTo(0, 0));
    const read = await send("read");
    await shot();
    const button = read.data.controls.find(control => control.label === "Preview");
    const clicked = await send("click", {ref:button.ref});
    assert.equal(clicked.ok, true, clicked.error);
  });
}

test("real overflow, unnamed code fields and page zoom stay covered and aligned", async t => {
  const {target, driver, shot, colours} = await chrome(t, 1);
  await target.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend",
      // A zero sized editor still paints its text.
      '<div contenteditable aria-label="Passport number" style="position:absolute;left:400px;top:100px;width:0;height:0;' +
      'white-space:nowrap;font:40px monospace;color:#f00">XXXXXXXX</div>' +
      // A code field with no name of any kind.
      '<input maxlength="6" value="123456" style="position:absolute;left:400px;top:200px;width:200px;height:40px;border:0;background:#f00">' +
      // Labelled text the user typed stays visible.
      '<label style="position:absolute;left:400px;top:300px">City<input value="Hobart" style="width:200px;height:40px;border:0;background:#0f0"></label>');
  });
  const first = await shot();
  const city = await target.evaluate(() => {
    const {left, top} = document.querySelector("label input").getBoundingClientRect();
    return [left + 150, top + 20];
  });
  assert.deepEqual(await colours(first, [[402, 104], [560, 104], [410, 204], city]), ["covered", "covered", "covered", "g"]);

  const zoomed = await driver.evaluate(async () => {
    const [tab] = await chrome.tabs.query({url:"https://shop.example/*"});
    await chrome.tabs.setZoom(tab.id, 1.5);
    return chrome.tabs.getZoom(tab.id);
  });
  assert.equal(zoomed, 1.5);
  await target.waitForFunction(() => devicePixelRatio === 1.5);
  // The private username field sits beside this rectangle's edge.
  const region = await shot({x:200, y:10, width:120, height:60});
  assert.equal(region.scale, 3);
  assert.deepEqual(await colours(region, [[205, 30], [219, 58], [240, 30], [300, 50]]), ["covered", "covered", "white", "white"]);
});

test("real frames are uncovered only when checked, and navigation and passwords are handled", async t => {
  const {target, shot, colours, frames, send} = await chrome(t, 1);
  const spots = [[410, 160], [630, 160]];
  const look = async list => {
    await frames(list);
    return colours(await shot(), spots.slice(0, list.length));
  };
  // Cross-origin frames: clear when all are safe, otherwise all covered.
  assert.deepEqual(await look(["https://other.example/safe", "https://third.example/safe"]), ["b", "b"]);
  assert.deepEqual(await look(["https://other.example/safe", "https://third.example/private"]), ["covered", "covered"]);
  // Same-origin frames map to their own element.
  assert.deepEqual(await look(["/safe", "/private"]), ["b", "covered"]);
  assert.deepEqual(await look(["/private", "/safe"]), ["covered", "b"]);

  await target.goto("https://shop.example/safe");
  assert.deepEqual(await colours(await shot(), [[500, 400]]), ["b"]);

  await target.goto("https://shop.example/secret");
  const refused = await send("screenshot");
  assert.equal(refused.ok, false);
  assert.match(refused.error, /protected field/);
});
