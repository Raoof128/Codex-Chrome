// Additional, isolated Chrome for Testing exercises. Browser controls, the
// worker, MCP server and native messages are real. The Mac picker and CLI
// output are simulated only in the disposable test profile.
import assert from "node:assert/strict";
import { mkdir, cp, open, readFile, readdir, access, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const advancedPage = `<!doctype html><title>Control lab</title>
<h1>Control lab</h1>
<select aria-label="Paper"><option>Blue</option><option>Red</option><option disabled>White</option></select>
<input id="sample" aria-label="Sample text">
<button id="start">Start square</button> <button id="finish">End square</button>
<input type="file" aria-label="Attach sketch">
<a download href="/sample.txt">Sample report</a>
<details><summary>More colors</summary>Orange</details>
<div style="height:150vh"></div><button id="low">Bottom square</button>
<script>
window.seen=[];
for(const type of ["click","dblclick","drop","dragstart","dragend","dragover","contextmenu","mouseover","keyup","keydown","change"]){
 document.addEventListener(type,e=>{seen.push([type,e.target.id,e.detail,e.key,e.repeat,e.shiftKey]);if(type==="contextmenu")e.preventDefault()});
}
</script>`;

async function reviewed(ctx, name, args, label, file) {
  const { call, selected, cdp, connectPopup } = ctx;
  console.log("Reviewing", name, args.action || "");
  let timeout;
  const request = call(name, args);
  request.catch(() => {});
  const control = await connectPopup(
    cdp,
    selected.url(),
    ["tab_gif", "tab_screenshot", "tab_upload"].includes(name),
  );
  try {
    await control.visible("#review");
    assert.ok(
      (await control.evaluate('document.querySelector("#details").innerText')).includes(label),
      name + " exact review",
    );
    if (file) {
      await control.visible("#attachment");
      const fixture = JSON.stringify(file);
      await control.evaluate(`(()=>{const {name,bytes}= ${fixture}; const dt=new DataTransfer();
       dt.items.add(new File([Uint8Array.from(bytes)],name,{type:"image/png"}));
       document.querySelector("#attachment").files=dt.files})()`);
    }
    await control.click("#allow");
    const response = await Promise.race([
      request,
      (async () => {
        await new Promise((resolve) => {
          timeout = setTimeout(resolve, 8000).unref();
        });
        const reason = await control
          .evaluate('document.querySelector("#message").textContent')
          .catch(() => "Popup closed");
        throw Error(name + " decision missing: " + reason);
      })(),
    ]);
    assert.ok(!response.isError, name + ": " + response.content[0].text);
    return response.structuredContent;
  } finally {
    clearTimeout(timeout);
    await control.close();
  }
}

export async function prepareDownloads({ cdp, worker, scratch }) {
  const path = join(scratch, "saved");
  await mkdir(path, { mode: 0o700 });
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: path });
  // Only the test worker substitutes a destination for the native Save As
  // prompt. Keep the real downloads API, network fetch and encoded bytes.
  await worker.evaluate(() => {
    const download = chrome.downloads.download.bind(chrome.downloads);
    chrome.downloads.download = (options) => {
      if (options.saveAs !== !self.expectYolo || options.conflictAction !== "uniquify")
        throw Error("Unexpected download policy");
      return download({ ...options, saveAs: false }).then((id) => {
        self.fixtureLast = { id, suggested: options.filename };
        return id;
      });
    };
  });
}

async function fileBytes(ctx, name) {
  const folder = join(ctx.scratch, "saved");
  const status = await ctx.until(
    async () =>
      ctx.worker.evaluate(async () => {
        const latest = (await chrome.downloads.search({ id: self.fixtureLast.id }))[0];
        return (
          latest &&
          latest.state !== "in_progress" && {
            state: latest.state,
            issue: latest.error,
            file: latest.filename.split("/").pop(),
            suggested: self.fixtureLast.suggested,
          }
        );
      }),
    "download status",
  );
  const files = await readdir(folder);

  assert.equal(status.state, "complete");
  if (name !== "sample.txt") assert.equal(status.suggested, name);
  else assert.equal(status.file, name);
  assert.ok(status.file && files.includes(status.file));
  return readFile(join(folder, status.file));
}

export async function checkExports(ctx) {
  const gif = await reviewed(ctx, "tab_gif", { action: "export" }, "Save GIF locally");
  assert.equal(gif.status, "save_requested");
  const bytes = await fileBytes(ctx, "Codex-demo.gif");
  assert.equal(bytes.subarray(0, 6).toString(), "GIF89a");
  assert.equal(bytes.at(-1), 0x3b);
  await ctx.success("tab_read");
  const jpeg = await reviewed(ctx, "tab_screenshot", { save: true }, "Save screenshot locally");
  assert.equal(jpeg.status, "save_requested");
  const file = await fileBytes(ctx, "Codex-screenshot.jpg");
  assert.equal(file.readUInt16BE(0), 0xffd8);
  assert.equal(file.readUInt16BE(file.length - 2), 0xffd9);
}

async function checkControls(ctx) {
  const { success, call, selected, origin } = ctx;
  await selected.bringToFront();
  await selected.goto(origin + "/controls");
  assert.equal((await success("tab_share")).origin, origin);
  const controls = async () =>
    Object.fromEntries((await success("tab_read")).controls.map((c) => [c.label, c.ref]));
  await success("tab_read");
  assert.equal(
    (await reviewed(ctx, "tab_javascript", { expression: "document.title" }, "document.title")).value,
    "Control lab",
  );
  const expr = "document.querySelectorAll('button').length";
  assert.equal((await reviewed(ctx, "tab_javascript", { expression: expr }, expr)).value, 3);
  assert.ok((await call("tab_javascript", { expression: "document.cookie" })).isError);
  const dims = await reviewed(ctx, "tab_resize", { width: 908, height: 696 }, "908 × 696");
  assert.equal(dims.width, 908);
  assert.equal(dims.height, 696);
  const paper = (await controls()).Paper;
  assert.ok(paper);
  assert.ok((await call("tab_select_option", { ref: paper, option: "White" })).isError);
  await reviewed(ctx, "tab_select_option", { ref: (await controls()).Paper, option: "Red" }, "Red");
  assert.equal(await selected.locator("select").inputValue(), "Red");
  const input = await selected.locator("#start").boundingBox();
  const x = Math.floor(input.x + 3),
    y = Math.floor(input.y + 3);
  for (const [action, type, options = {}] of [
    ["hover", "mouseover", { x, y }],
    ["left_click", "click"],
    ["right_click", "contextmenu"],
    ["double_click", "dblclick"],
    ["triple_click", "click"],
    ["key", "keydown", { key: "ArrowRight", repeat: 3, shift: true }],
    ["drag", "drop"],
    ["scroll_to", null],
  ]) {
    const refs = await controls();
    const target =
      action === "scroll_to"
        ? "Bottom square"
        : action === "double_click" || action === "triple_click"
          ? "Sample text"
          : "Start square";
    const ref = refs[target];
    assert.ok(ref, action + " target");
    const params = { action, ref, ...options };
    if (action === "drag") params.to = refs["End square"];
    await selected.evaluate(() => {
      window.seen.length = 0;
    });
    await reviewed(ctx, "tab_computer", params, action);
    if (!type) {
      assert.ok(await selected.evaluate(() => scrollY > 0));
      continue;
    }
    const events = await selected.evaluate(() => window.seen);
    const matches = events.filter((row) => row[0] === type);
    assert.ok(matches.length, action);
    if (action === "drag") assert.equal(matches[0][1], "finish");
    if (action === "triple_click") assert.equal(matches[0][2], 3);
    if (action === "key") {
      assert.equal(matches.length, 3);
      assert.deepEqual(matches[2].slice(3), ["ArrowRight", true, true]);
    }
  }
  await selected.evaluate(() => window.scrollTo(0, 0));
  const file = await readFile(new URL("../extension/shared-tab/icon16.png", import.meta.url));
  const added = await reviewed(
    ctx,
    "tab_upload",
    { ref: (await controls())["Attach sketch"], imagesOnly: true },
    "Attach sketch",
    { name: "sketch.png", bytes: [...file] },
  );
  assert.equal(added.bytes, file.length);
  assert.deepEqual(
    await selected
      .locator("input[type=file]")
      .evaluate(async (e) => [e.files[0].name, [...new Uint8Array(await e.files[0].arrayBuffer())]]),
    ["sketch.png", [...file]],
  );
  assert.equal(
    (await reviewed(ctx, "tab_download", { ref: (await controls())["Sample report"] }, "Sample report"))
      .status,
    "save_requested",
  );
  assert.equal((await fileBytes(ctx, "sample.txt")).toString(), "Companion fixture text");
  assert.equal((await success("tab_group")).grouped, true);
  assert.equal((await success("tab_group_read")).pages[0].title, "Control lab");
  assert.ok((await call("tab_close")).isError);
  await success("tab_stop");
}

// Run with --uploads for a headless checkout or as part of --automatic --full.
export async function checkUploadLimit({ selected, success, call, cdp, connectPopup, scratch, until }) {
  const limit = 10 * 1024 ** 3;
  const exact = join(scratch, "boundary.mp4");
  const tooLarge = join(scratch, "oversize.mp4");
  // Sparse fixtures in the disposable profile exercise real disk-backed Files.
  // Only the markers are written or read, even beyond the 32-bit offset range.
  for (const [path, size] of [[exact, limit], [tooLarge, limit + 1]]) {
    const file = await open(path, "wx", 0o600);
    try {
      await file.write("HEAD", 0);
      await file.write("TAIL", size - 4);
      assert.equal((await file.stat()).size, size);
    } finally {
      await file.close();
    }
  }
  const target = selected.locator("input[type=file]");
  await target.evaluate((input) => {
    input.events = [];
    for (const type of ["input", "change"])
      input.addEventListener(type, () => input.events.push(type));
  });
  // Exercise the MCP boundary using a custom chooser, then restore the
  // reviewed fixture input before the real toolbar transfer.
  await target.evaluate(input => {
    input.hidden = true;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Select From Computer";
    input.after(button);
  });
  try {
    const found = await success("tab_locate", {query:"upload"});
    assert.ok(found.controls.some(c => c.kind === "button" && c.uploadHint === "picker_button"));
    assert.ok(!found.controls.some(c => c.kind === "upload"));
    assert.ok(found.unavailable.some(row => row.reason === "picker_button"));
    const counts = await success("tab_diagnose");
    assert.equal(counts.fileInputsWithoutTarget, 1);
    assert.equal(counts.extensionVersion,"0.15.4");
    console.log("Chooser hint, missing target and running extension version verified");
  } finally {
    await target.evaluate(input => {
      input.nextElementSibling.remove();
      input.hidden = false;
    });
  }
  const ref = (await success("tab_read")).controls.find((c) => c.label === "Attach sketch").ref;
  const request = call("tab_upload", { ref });
  request.catch(() => {});
  const picker = await connectPopup(cdp, selected.url(), true);
  try {
    await picker.chooseFile(tooLarge);
    const error = await until(
      () => picker.evaluate('document.querySelector("#message[data-kind=error]")?.textContent'),
      "oversize picker warning",
    );
    assert.match(error, /10\s*Gi?B/i);
    assert.deepEqual(await target.evaluate((input) => [input.files.length, input.events]), [0, []]);

    await picker.chooseFile(exact);
    const response = await request;
    assert.ok(!response.isError, response.content[0].text);
    assert.deepEqual(response.structuredContent, { status: "attached", bytes: limit });
    assert.deepEqual(
      await target.evaluate(async (input) => {
        const [file] = input.files;
        return [input.events, file.name, file.size, await file.slice(0, 4).text(), await file.slice(-4).text()];
      }),
      [["input", "change"], "boundary.mp4", limit, "HEAD", "TAIL"],
    );
    console.log("Toolbar attached 10 GiB with both byte markers and rejected 10 GiB + 1");
  } finally {
    await picker.close();
  }
}

export async function checkYoloFiles(ctx) {
  const { worker, selected, origin, success, call, cdp, connectPopup } = ctx;
  await selected.goto(origin + "/controls");
  assert.equal((await success("tab_share")).reviewMode, "yolo");
  assert.equal((await success("tab_status")).extensionVersion, "0.15.4");
  const ref = async label => (await success("tab_read")).controls.find(c => c.label === label).ref;
  await worker.evaluate(() => { self.expectYolo = true; });
  try {
    await success("tab_download", { ref: await ref("Sample report") });
    assert.equal((await fileBytes(ctx, "sample.txt")).toString(), "Companion fixture text");
    await unlink(join(ctx.scratch, "saved", "sample.txt"));
  } finally {
    await worker.evaluate(() => { self.expectYolo = false; });
  }
  await checkUploadLimit(ctx);
  const request = call("tab_upload", { ref: await ref("Attach sketch") });
  request.catch(() => {});
  const picker = await connectPopup(cdp, selected.url(), true);
  try {
    await picker.visible("#attachment");
    assert.ok(await picker.evaluate('document.querySelector("#allow").hidden'));
    await picker.evaluate(`(() => {
      const dt = new DataTransfer(), input = document.querySelector("#attachment");
      dt.items.add(new File(["test"], "note.txt", { type:"text/plain" }));
      input.files = dt.files;
      input.dispatchEvent(new Event("change"));
    })()`);
    assert.equal((await request).structuredContent.bytes, 4);
    assert.equal(await selected.locator("input[type=file]").evaluate(e => e.files[0].name), "note.txt");
  } finally {
    await picker.close();
  }
  await success("tab_stop");
  await selected.goto(origin);
}

async function checkProfiles(ctx) {
  const { scratch, profile, launchBrowser, origin, success, until, selected } = ctx;
  const folder = join(scratch, "second-profile");
  await mkdir(folder, { mode: 0o700 });
  await cp(join(profile, "NativeMessagingHosts"), join(folder, "NativeMessagingHosts"), { recursive: true });
  const id = (await success("tab_browsers")).browsers[0];
  const second = await launchBrowser(folder);
  try {
    const page = second.pages()[0];
    await page.goto(origin + "/sibling");
    await page.bringToFront();
    const list = await until(async () => {
      const data = await success("tab_browsers");
      return data.browsers.length === 2 && data.browsers;
    }, "two authenticated browsers");
    const other = list.find((i) => i !== id);
    assert.ok(other && id);
    assert.equal((await success("tab_select_browser", { browser: other })).browser, other);
    assert.equal((await success("tab_share")).origin, origin);
    assert.match((await success("tab_read")).text, /Sibling-only calendar/);
    const previous = (await success("tab_list", { origin })).tabs[0].tab;
    assert.equal((await success("tab_switch_browser")).browser, id);
    await selected.bringToFront();
    assert.ok((await ctx.call("tab_select", { tab: previous })).isError);
    assert.equal((await success("tab_share")).origin, origin);
    assert.equal((await success("tab_read")).title, "Control lab");
    await success("tab_stop");
  } finally {
    await second.close();
  }
}

export async function extendedChecks(ctx) {
  await checkControls(ctx);
  console.log("Reviewed control actions, downloads, upload and grouping verified");
  await checkProfiles(ctx);
  console.log("Two-profile switching and stale-reference isolation verified");
  await checkPanel(ctx);
  await checkReviewModes(ctx);
}

async function checkPanel(ctx) {
  const { success, call, worker, panel, selected, shortcut, until, origin } = ctx;
  const history = () =>
    worker.evaluate(async () => (await chrome.storage.local.get("history")).history || []);
  const lastAnswer = async () => (await history())[0]?.messages.at(-1).answer;
  const checkReply = async (answer) => {
    try {
      await until(async () => (await lastAnswer()) === answer, "reply " + answer);
    } catch (error) {
      console.error(
        "Synthetic host last reply",
        await lastAnswer(),
        "panel",
        await panel.locator("#status").innerText(),
      );
      throw error;
    }
  };
  const click = (selector) => panel.locator(selector).click({ timeout: 5000 });
  panel.setDefaultTimeout(6000);
  await selected.bringToFront();
  assert.equal((await success("tab_share")).origin, origin);
  const handoff = await reviewed(ctx, "tab_shortcut_run", { shortcut }, "Catalogue review");
  assert.ok(handoff.tabReleased);
  assert.ok((await call("tab_read")).isError);
  await checkReply("Fixture completed");
  await success("tab_stop");
  await panel.bringToFront();
  await click("[data-view=chat]");
  await click("#newChat");
  await panel
    .locator("#image")
    .setInputFiles(fileURLToPath(new URL("../extension/shared-tab/icon128.png", import.meta.url)));
  await click("#modelButton");
  await panel.locator("#model").fill("fixture-model");
  await panel.locator("#model").press("Enter");
  await panel.locator("#prompt").fill("Codex, use my main Chrome and read the fixture image");
  await panel.locator("#prompt").press("Meta+Enter");
  await checkReply("Verified image and model");
  assert.ok(await panel.locator("#file").isHidden());
  await panel.locator("#prompt").fill("What was in the fixture?");
  await click("#send");
  await checkReply("Resumed conversation");
  await panel.locator(".answer").filter({ hasText: "Resumed conversation" }).waitFor();
  assert.equal(await panel.locator(".answer").count(), 2);
  const removeConfirmed = async (selector) => {
    panel.once("dialog", async (dialog) => {
      assert.equal(dialog.type(), "confirm");
      await dialog.accept();
    });
    await click(selector);
  };
  await removeConfirmed("#remove");
  await until(async () => (await history()).length === 1, "forget local chat");
  await panel.locator("#prompt").fill("synthetic failure");
  await click("#send");
  await checkReply("Codex returned no final answer. Check CLI sign-in, model selection and tool registration.");
  await click("#newChat");
  await panel.locator("#prompt").fill("wait for cancellation");
  await click("#send");
  const started = join(ctx.scratch, "Library/Application Support/Codex Chrome Companion/Outputs/started");
  await until(
    () =>
      access(started).then(
        () => true,
        () => false,
      ),
    "cancellable native task",
  );
  const count = (await history()).length;
  await click("#stop");
  await until(async () => (await panel.locator("#status").innerText()) === "Connected", "stop panel task");
  assert.equal((await history()).length, count);
  console.log("Panel handoff, image, model, resume, forget, failure and cancellation verified");

  // The extension panel is a separate page for testing. Keep the ordinary
  // HTTPS tab active while operating its record toggle, like a real side panel.
  await selected.bringToFront();
  const toggleRecorder = () => panel.locator("#record").evaluate((button) => button.click());
  await until(() => panel.locator("#record").isEnabled(), "record control");
  await toggleRecorder();
  await until(
    async () => (await panel.locator("#record").getAttribute("aria-pressed")) === "true",
    "recording",
  );
  await selected.locator("#start").click();
  await selected.locator("#sample").fill("Text stays private");
  await selected.locator("#finish").click();
  await toggleRecorder();
  await until(() => panel.locator("#editor").isVisible(), "draft of recorded steps");
  const steps = await panel.locator("#instructions").inputValue();
  assert.match(steps, /Start square[\s\S]*End square/);
  assert.ok(!steps.includes("Text stays private"));
  await panel.bringToFront();
  await click("#reset");
  await click('[aria-label="Edit Catalogue review"]');
  await panel.locator("#name").fill("Morning review");
  await panel.locator("#repeat").selectOption("daily");
  await panel.locator("#start").fill("2031-02-03T09:00");
  await click("#editor button.primary");
  const alarmName = "codex-task-" + shortcut;
  const alarm = () => worker.evaluate((name) => chrome.alarms.get(name), alarmName);
  await until(alarm, "saved daily alarm");
  const saved = (await success("tab_shortcuts")).shortcuts[0];
  assert.equal(saved.name, "Morning review");
  assert.equal(saved.scheduled, true);
  await success("tab_stop");
  // Exercise Chrome's actual alarm listener now, independent of wall time.
  await worker.evaluate((name) => chrome.alarms.create(name, { when: Date.now() + 1000 }), alarmName);
  await checkReply("Scheduled observation");
  assert.ok((await alarm()).scheduledTime > Date.now() + 3600000);
  await click("#items .run");
  await checkReply("Fixture completed");
  await click("[data-view=library]");
  await removeConfirmed('[aria-label="Delete Morning review"]');
  await until(async () => !(await alarm()), "alarm deleted");
  assert.equal((await success("tab_shortcuts")).shortcuts.length, 0);
  await success("tab_stop");
  await click("[data-view=access]");
  await click("#report");
  const report = JSON.parse(await panel.locator("#reportText").inputValue());
  assert.deepEqual(Object.keys(report).sort(), ["automatic", "connected", "managed", "paused", "version"]);
  assert.ok(report.connected && report.automatic);
  console.log("Step recorder, editing, alarm execution, run, cleanup and redacted report verified");
}

// Exercise both opt-in editing and return to reviewed navigation. Never let a
// synthetic grant escape the disposable profile.
async function checkReviewModes(ctx) {
  const { panel, selected, worker, success, origin, until } = ctx;
  async function apply(mode) {
    await panel.bringToFront();
    await panel.locator("#mode").selectOption(mode);
    await panel.locator("#allow").fill(origin);
    if (mode === "trusted") await panel.locator("#trusted").fill(origin);
    await panel.locator("#settings button.primary").click();
    await until(
      async () =>
        (await worker.evaluate(async () => (await chrome.storage.local.get("policy")).policy.mode)) === mode,
      "saved " + mode + " mode",
    );
    await until(async () => await panel.locator("#unsaved").isHidden(), "saved rules");
    await selected.bringToFront();
    await selected.goto(origin + "/controls");
    assert.equal((await success("tab_share")).origin, origin);
  }
  const ref = async (label) => {
    const item = (await success("tab_read")).controls.find((c) => c.label === label);
    assert.ok(item, label + " control");
    return item.ref;
  };
  await apply("trusted");
  await success("tab_fill", { ref: await ref("Sample text"), text: "Private draft" });
  assert.equal(await selected.locator("#sample").inputValue(), "Private draft");
  await success("tab_select_option", { ref: await ref("Paper"), option: "Red" });
  assert.equal(await selected.locator("select").inputValue(), "Red");
  await success("tab_click", { ref: await ref("More colors") });
  assert.ok(await selected.locator("details").evaluate((el) => el.open));
  await success("tab_stop");
  await apply("manual");
  await reviewed(ctx, "tab_click", { ref: await ref("More colors") }, "More colors");
  assert.ok(await selected.locator("details").evaluate((el) => el.open));
  await success("tab_stop");
  console.log("Trusted editing, allowlist and return to manual review verified");
}
