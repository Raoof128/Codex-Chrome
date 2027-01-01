import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import { uiFixture } from "../ui_fixture.mjs";
let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chromium", headless: true, chromiumSandbox: true });
});
after(async () => browser?.close());
async function fixture(t, settings) {
  const errors = [];
  const page = await uiFixture(browser, { ...settings, errors });
  page.setDefaultTimeout(4500);
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  return page;
}
test("narrow and short panels leave room for chat and keep Send beside the model picker", async (t) => {
  const page = await fixture(t);
  for (const [width, height] of [
    [300, 460],
    [320, 540],
    [350, 620],
    [380, 770],
    [560, 910],
  ]) {
    await page.setViewportSize({ width, height });
    const layout = await page.evaluate(() => {
      const bounds = (id) => document.getElementById(id).getBoundingClientRect();
      return {
        offset: Math.abs(bounds("send").top - bounds("modelButton").top),
        chat: bounds("messages").height,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        lower: bounds("send").bottom,
      };
    });
    assert.ok(
      layout.offset < 2 && layout.chat >= 140 && layout.overflow === 0 && layout.lower <= height,
      JSON.stringify({ width, layout }),
    );
  }
});
test("a task-scoped YOLO session is visible without changing profile settings", async (t) => {
  const page = await fixture(t, {
    state: { automatic: true, online: true, policy: { mode: "auto" }, yoloActive: true },
  });
  await page.locator("#status").filter({ hasText: "YOLO" }).waitFor();
  assert.equal(await page.locator("#mode").inputValue(), "auto");
  await page.evaluate(() => {
    window.preview.yoloActive = false;
    window.refreshFixture();
  });
  await page.locator("#status").filter({ hasText: "Connected" }).waitFor();
});

test("activity only shows known actions and leaves room for narrow chat controls", async (t) => {
  const page = await fixture(t, { width: 300, height: 460, theme: "dark" });
  const row = page.locator("#activity");
  assert.ok(await row.isHidden());
  const change = (action) =>
    page.evaluate((action) => {
      window.preview.activity = action;
      window.preview.reviewing = action === "review";
      window.refreshFixture();
    }, action);
  for (const action of [
    "click", "double", "right", "hover", "drag", "key", "fill", "select", "scroll",
    "upload", "read", "search", "inspect", "navigate", "review",
  ]) {
    await change(action);
    await page.locator(`[aria-live=polite] #activity[data-action="${action}"]`).waitFor();
    assert.match(await row.innerText(), /^[A-Z][a-zA-Z -]+$/);
  }
  assert.equal(await page.locator("#status").innerText(), "Review");
  assert.ok(await page.locator("#reviewHint").isHidden());
  assert.match(await row.innerText(), /popup/);
  assert.equal(await row.locator("svg").evaluate((svg) => getComputedStyle(svg).animationName), "none");
  const send = await page.locator("#send").boundingBox();
  assert.ok(send.y + send.height <= 460);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 300);
  for (const invalid of [null, "constructor", "__proto__", ["fill"], "<script>private</script>"]) {
    await change("fill");
    await row.filter({ hasText: "Filling a field" }).waitFor();
    await change(invalid);
    await row.waitFor({ state: "hidden" });
    assert.equal((await row.textContent()).trim(), "");
  }
});

test("the page cursor saves independently of activity, grants and draft site rules", async (t) => {
  const page = await fixture(t, {
    state: { online: true, automatic: true, policy: { mode: "trusted" }, yoloActive: true, activity: "scroll" },
  });
  await page.locator("[data-view=access]").click();
  const cursor = page.getByRole("checkbox", { name: "Show agent cursor" });
  assert.ok(await cursor.isChecked());
  assert.match(await page.locator("#modeHelp").innerText(), /YOLO skips reviews on all allowed sites/);
  assert.match(await page.locator("#taskMode").innerText(), /YOLO.*saved mode is still Trusted sites/);
  await page.locator("#mode").selectOption("manual");
  await page.locator("#block").fill("unfinished");
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage;
    chrome.runtime.sendMessage = async (request) => {
      if (request.action === "cursor") window.preview.showCursor = request.enabled;
      return send(request);
    };
  });
  await cursor.uncheck();
  await page.evaluate(() => {
    window.preview.yoloActive = false;
    window.refreshFixture();
  });
  await page.locator("#taskMode").waitFor({ state: "hidden" });
  assert.ok(!(await cursor.isChecked()));
  assert.ok(await page.locator("#unsaved").isVisible());
  assert.equal(await page.locator("#mode").inputValue(), "manual");
  assert.equal(await page.locator("#block").inputValue(), "unfinished");
  assert.equal(await page.locator("#activity").innerText(), "Scrolling");
  await cursor.check();
  assert.deepEqual(
    await page.evaluate(() => window.requests.filter((r) => r.action !== "status")),
    [{ action: "cursor", enabled: false }, { action: "cursor", enabled: true }],
  );
});

test("a failed cursor change restores the saved preference", async (t) => {
  const page = await fixture(t, { state: { showCursor: false } });
  await page.locator("[data-view=access]").click();
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage;
    chrome.runtime.sendMessage = async (request) =>
      request.action === "cursor" ? { ok: false, error: "Storage unavailable." } : send(request);
  });
  const cursor = page.locator("#showCursor");
  await cursor.press("Space");
  await page.locator("#notice").filter({ hasText: "Storage unavailable." }).waitFor();
  assert.ok(await cursor.isEnabled());
  assert.ok(!(await cursor.isChecked()));
  assert.ok(await cursor.evaluate((node) => document.activeElement === node));
});

test("a delayed activity update cannot revert the saved cursor setting", async (t) => {
  const page = await fixture(t, { state: { showCursor: true, activity: "read" } });
  await page.locator("[data-view=access]").click();
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage;
    const pending = new Promise((resolve) => { window.releaseStatus = resolve; });
    chrome.runtime.sendMessage = async (request) => {
      if (request.action === "cursor") window.preview.showCursor = request.enabled;
      const reply = await send(request);
      if (request.action === "status" && reply.data.showCursor) await pending;
      return reply;
    };
    window.refreshFixture();
  });
  const cursor = page.locator("#showCursor");
  await cursor.uncheck();
  await page.locator("#showCursor:enabled").waitFor();
  await page.evaluate(() => {
    window.releaseStatus();
    return new Promise((resolve) => requestAnimationFrame(resolve));
  });
  assert.ok(!(await cursor.isChecked()));
});

test("image preparation preserves the initial tab and a rejected send keeps the draft", async (t) => {
  const page = await fixture(t, { state: { tabId: 17, origin: "https://example.org" } });
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage;
    chrome.runtime.sendMessage = async (request) => {
      if (request.action !== "send") return send(request);
      window.attemptedTarget = request.target;
      return { ok: false, error: "The selected tab changed." };
    };
    window.createImageBitmap = async () => {
      await new Promise((resolve) => { window.resumeImage = resolve; });
      const bitmap = document.createElement("canvas");
      bitmap.close = () => {};
      return bitmap;
    };
  });
  await page.locator("#image").setInputFiles({ name: "test.png", mimeType: "image/png", buffer: Buffer.from("mock") });
  await page.locator("#prompt").fill("Review this page");
  await page.locator("#send").click();
  await page.waitForFunction(() => !!window.resumeImage);
  await page.evaluate(() => {
    window.preview.tabId = 18;
    window.preview.paused = true;
    window.refreshFixture();
  });
  await page.locator("#status").filter({ hasText: "Paused" }).waitFor();
  await page.evaluate(() => window.resumeImage());
  await page.locator("#notice").filter({ hasText: "selected tab changed" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.attemptedTarget), { tabId: 17, origin: "https://example.org" });
  assert.equal(await page.locator("#prompt").inputValue(), "Review this page");
  assert.ok(await page.locator("#file").isVisible());
});

test("keyboard suggestions and slash shortcuts fill a draft without running it", async (t) => {
  const page = await fixture(t, {
    state: { shortcuts: [{ id: "a", name: "Brief", prompt: "Review the weekly report." }] },
  });
  const prompt = page.locator("#prompt");
  await page.locator("#suggestion").press("Enter");
  assert.match(await prompt.inputValue(), /changes/);
  await prompt.fill("/b");
  await prompt.press("ArrowUp");
  assert.equal(await page.locator("#matches button:focus").innerText(), "Brief");
  await page.keyboard.press("Enter");
  assert.equal(await prompt.inputValue(), "Review the weekly report.");
  await page.locator("#modelButton").press("Space");
  assert.ok(await page.locator("#model").evaluate((n) => document.activeElement === n));
  await page.keyboard.press("Escape");
  assert.ok(await prompt.evaluate((n) => document.activeElement === n));
  assert.equal(await page.evaluate(() => window.requests.filter((r) => r.action === "send").length), 0);
});
test("inert page text and chat history survive status updates without resetting scroll", async (t) => {
  const sample = '<img src=x onerror="window.leak=true"> سلام **bold**';
  const page = await fixture(t, {
    state: { history: [{ id: "a", messages: [{ prompt: "Task", answer: (sample + "\n").repeat(100) }] }] },
  });
  await page.locator("#history").selectOption("a");
  const body = page.locator(".answer");
  assert.ok((await body.innerText()).includes("<img src=x"));
  assert.equal(await body.locator("img").count(), 0);
  assert.equal(await body.locator("strong").count(), 100);
  await page.evaluate(() => {
    window.old = document.querySelector(".answer");
    document.querySelector("#messages").scrollTop = 50;
    window.preview.paused = true;
    window.refreshFixture();
  });
  await page.locator("#status").filter({ hasText: "Paused" }).waitFor();
  assert.ok(await body.evaluate((n) => window.old === n));
  assert.equal(await page.locator("#messages").evaluate((n) => n.scrollTop), 50);
});
test("popup keeps access visible and decisions reachable for long drafts and origins", async (t) => {
  const page = await fixture(t, {
    popup: true,
    width: 320,
    height: 600,
    state: { origin: "https://" + "abc.".repeat(32) + "example.test" },
  });
  assert.equal(await page.locator("#toggle").innerText(), "Enable automatic access");
  assert.ok(await page.locator("#toggle").isVisible());
  await page.evaluate(() => {
    window.preview.shared = true;
    window.preview.pending = {
      op: "fill",
      label: "Notes",
      token: "a",
      text: "پیام Hello\n".repeat(2400),
      expiresAt: Date.now() + 75000,
    };
    window.refreshFixture();
  });
  await page.locator("#remaining").waitFor();
  for (const id of ["allow", "deny", "stop"]) {
    const box = await page.locator("#" + id).boundingBox();
    assert.ok(box.y + box.height <= 600 && box.x >= 0 && box.x + box.width <= 320);
  }
  await page.locator("#details").focus();
  await page.keyboard.press("End");
  await page.waitForFunction(() => document.querySelector("#details").scrollTop > 0);
  assert.equal(await page.locator("#allow").isEnabled(), true);
  await page.locator("#deny").press("Enter");
  assert.deepEqual(
    await page.evaluate(() =>
      window.requests.filter((r) => r.ui === "decision").map((r) => [r.token, r.allow]),
    ),
    [["a", false]],
  );
});
test("shortcut schedule and access mode expose only relevant fields", async (t) => {
  const page = await fixture(t);
  await page.locator("[data-view=library]").click();
  assert.ok(!(await page.locator("#start").isVisible()));
  await page.locator("#repeat").selectOption("monthly");
  assert.ok(await page.locator("#start").isVisible());
  await page.locator("[data-view=access]").click();
  assert.ok(!(await page.locator("#trusted").isVisible()));
  await page.locator("#mode").selectOption("trusted");
  assert.ok(await page.locator("#trusted").isVisible());
  await page.locator("#block").fill("not a site");
  await page.locator("#settings button.primary").click();
  await page.locator("#block[aria-invalid=true]").waitFor();
  assert.equal(await page.evaluate(() => window.requests.filter((r) => r.action === "policy").length), 0);
});
test("a JSON-only or older worker never sends a large selection to FileReader", async (t) => {
  const page = await fixture(t, {
    popup: true,
    state: {
      shared: true,
      pending: { op: "upload", token: "a", label: "Video", expiresAt: Date.now() + 45000 },
    },
  });
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsDataURL;
    window.encodes = 0;
    FileReader.prototype.readAsDataURL = function (file) {
      window.encodes++;
      return read.call(this, file);
    };
    const files = new DataTransfer();
    files.items.add(new File([new Uint8Array(10 * 1024 ** 2 + 1)], "clip.mov"));
    document.querySelector("#attachment").files = files.files;
  });
  await page.locator("#allow").click();
  assert.match(await page.locator("#message").innerText(), /Chrome 148/);
  assert.equal(await page.evaluate(() => window.encodes), 0);
  assert.equal(await page.evaluate(() => window.requests.some((r) => r.ui === "decision")), false);
  await page.locator("#attachment").setInputFiles({name:"note.txt",mimeType:"text/plain",buffer:Buffer.from("OK")});
  await page.locator("#allow").click();
  await page.waitForFunction(() => window.requests.some((r) => r.ui === "decision"));
  assert.deepEqual(await page.evaluate(() => window.requests.find((r) => r.ui === "decision").file),
    {name:"note.txt",type:"text/plain",data:"T0s="});
});

test("expired approval is disabled and never sends a decision", async (t) => {
  const page = await fixture(t, {
    popup: true,
    width: 320,
    height: 600,
    state: {
      shared: true,
      pending: { op: "click", label: "Save changes", token: "b", expiresAt: Date.now() - 100 },
    },
  });
  assert.equal(await page.locator("#remaining").innerText(), "Expired");
  assert.ok(await page.locator("#allow").isDisabled());
  await page.locator("#allow").evaluate((node) => node.click());
  assert.equal(await page.evaluate(() => window.requests.filter((r) => r.ui === "decision").length), 0);
});

test("panel requests optional grants only on the corresponding controls and handles refusal", async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.calls = [];
    const permissions = chrome.permissions;
    let alerts = false;
    permissions.contains = async () => alerts;
    for (const action of ["request", "remove"]) {
      permissions[action] = async (grant) => {
        calls.push({ action, grant });
        if (grant.permissions.includes("notifications")) {
          alerts = action === "request";
          return true;
        }
        return false;
      };
    }
  });
  await page.locator("[data-view=access]").click();
  assert.deepEqual(await page.evaluate(() => calls), []);
  await page.locator("#toggle").click();
  await page.locator("#notice").filter({ hasText: "kept your previous permission settings" }).waitFor();
  assert.equal(await page.locator("#status").innerText(), "Manual");
  await page.locator("#alerts").click();
  await page.locator("#alerts").filter({ hasText: "Turn off notifications" }).click();
  await page.locator("#alerts").filter({ hasText: "Enable notifications" }).waitFor();
  assert.deepEqual(await page.evaluate(() => calls), [
    { action: "request", grant: { origins: ["https://*/*"], permissions: ["tabGroups"] } },
    { action: "request", grant: { permissions: ["notifications"] } },
    { action: "remove", grant: { permissions: ["notifications"] } },
  ]);
});

// A worker stand-in that saves preferences, or fails to.
const saves = (page, fail = false) =>
  page.evaluate((fail) => {
    const send = chrome.runtime.sendMessage;
    const fields = { cursor: "showCursor", hud: "showHud", scripts: "allowScripts" };
    chrome.runtime.sendMessage = async (request) => {
      const field = fields[request.action];
      if (!field) return send(request);
      window.requests.push(request);
      if (fail) return { ok: false, error: "Could not save this preference." };
      window.preview[field] = request.enabled;
      return { ok: true, data: structuredClone(window.preview) };
    };
  }, fail);
const writes = (page) =>
  page.evaluate(() => window.requests.filter((r) => r.action !== "status").map((r) => [r.action, r.enabled]));

test("page scripts start off and turn on only after a second step in the panel", async (t) => {
  const page = await fixture(t);
  page.on("dialog", () => assert.fail("No browser dialog"));
  await page.locator("[data-view=access]").click();
  await saves(page);
  const scripts = page.getByRole("checkbox", { name: "Page scripts" });
  const confirm = page.locator("#scriptsConfirm");
  assert.ok(!(await scripts.isChecked()));
  assert.ok(await page.getByRole("checkbox", { name: "Show screen glow and task status" }).isChecked());
  assert.match(await page.locator("#scriptsHelp").innerText(), /read or change anything on that page/);
  await scripts.press("Space");
  assert.ok(!(await scripts.isChecked()));
  assert.ok(await confirm.isVisible());
  // A repeated key press lands on Cancel, never on Turn on.
  await page.keyboard.press("Space");
  assert.ok(await confirm.isHidden());
  assert.ok(await scripts.evaluate((n) => document.activeElement === n));
  await scripts.click();
  await page.keyboard.press("Escape");
  assert.ok(await confirm.isHidden());
  await scripts.click();
  await page.locator("[data-view=chat]").click();
  await page.locator("[data-view=access]").click();
  assert.ok(await confirm.isHidden());
  assert.deepEqual(await writes(page), []);
  await scripts.click();
  await page.locator("#scriptsOn").click();
  await page.locator("#allowScripts:checked:enabled").waitFor();
  assert.ok(await confirm.isHidden());
  await scripts.click();
  await page.locator("#allowScripts:not(:checked):enabled").waitFor();
  assert.ok(await confirm.isHidden());
  await page.locator("#showHud").click();
  await page.locator("#showHud:not(:checked):enabled").waitFor();
  assert.deepEqual(await writes(page), [["scripts", true], ["scripts", false], ["hud", false]]);
});

test("a failed glow or script save restores the old value and says so", async (t) => {
  const page = await fixture(t, { state: { allowScripts: true, showHud: false } });
  await page.locator("[data-view=access]").click();
  await saves(page, true);
  for (const [id, name, saved] of [["#allowScripts", "Page scripts", true], ["#showHud", "Screen glow", false]]) {
    await page.locator(id).click();
    await page.locator("#notice").filter({ hasText: new RegExp(name + ".*still " + (saved ? "on" : "off")) }).waitFor();
    assert.equal(await page.locator(id).isChecked(), saved);
    assert.ok(await page.locator(id).isEnabled());
  }
  await page.evaluate(() => {
    window.preview.allowScripts = false;
    window.refreshFixture();
  });
  await page.locator("#allowScripts:not(:checked)").waitFor();
  await page.locator("#allowScripts").click();
  await page.locator("#scriptsOn").click();
  await page.locator("#notice").filter({ hasText: "Page scripts is still off" }).waitFor();
  assert.ok(!(await page.locator("#allowScripts").isChecked()));
});

const task = (i, extra = {}) => ({
  id: "task" + i,
  origin: "https://site" + i + ".example",
  activity: null,
  mode: "auto",
  shared: false,
  hasTab: true,
  background: false,
  recording: false,
  inspecting: false,
  debugging: false,
  ...extra,
});
const five = [
  task(1, { activity: "click", mode: "yolo", debugging: true }),
  task(2, { activity: "read", background: true, recording: true }),
  task(3, { origin: "https://" + "very-long-label.".repeat(12) + "example.net", mode: "manual", inspecting: true }),
  task(4, { activity: "review", mode: "trusted", shared: true }),
  task(5, { origin: "", hasTab: false }),
];
const show = (page, tasks) =>
  page.evaluate((tasks) => {
    window.preview.tasks = tasks;
    window.refreshFixture();
  }, tasks);
const layout = (page) =>
  page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    wide: [...document.querySelectorAll(".tasks, .tasks li, .tasks strong")].filter(
      (n) => n.offsetParent && n.scrollWidth > n.clientWidth + 1,
    ).length,
    small: [...document.querySelectorAll("button, input[type=checkbox], summary")]
      .filter((n) => n.offsetParent)
      // A checkbox is used through its label.
      .map((n) => (n.matches("input") ? n.closest("label") : n).getBoundingClientRect())
      .filter((box) => box.width < 24 || box.height < 24).length,
  }));

test("the task list is empty without tasks, compact with one and complete with five", async (t) => {
  const page = await fixture(t, { width: 320, height: 640 });
  const area = page.locator("#tasksArea");
  assert.ok(await area.isHidden());
  await show(page, [task(1, { activity: "click" })]);
  await area.waitFor();
  assert.ok(await area.locator("h2").isHidden());
  assert.ok(await area.locator(".debug-note").isHidden());
  assert.doesNotMatch(await area.locator("li").innerText(), /Clicking/);
  await show(page, five);
  await area.locator("h2").filter({ hasText: "5 tasks" }).waitFor();
  const rows = area.locator("li");
  assert.equal(await rows.count(), 5);
  const words = await rows.allInnerTexts();
  for (const [index, expected] of [
    /site1\.example[\s\S]*Clicking[\s\S]*YOLO/,
    /Reading the page[\s\S]*In background[\s\S]*Recording/,
    /example\.net[\s\S]*Waiting[\s\S]*Review each[\s\S]*Inspecting/,
    /Needs review[\s\S]*Trusted site[\s\S]*Shared by code/,
    /No tab selected/,
  ].entries())
    assert.match(words[index], expected);
  assert.ok(await rows.nth(4).getByRole("button", { name: /Show tab/ }).isHidden());
  assert.match(await area.locator(".debug-note").innerText(), /Cancel on the banner stops that task/);
  // Status changes are not announced row by row.
  assert.equal(await area.evaluate((n) => !!n.closest("[aria-live],[role=status],[role=log]")), false);
  assert.deepEqual(await layout(page), { overflow: 0, wide: 0, small: 0 });
  assert.ok((await area.boundingBox()).height <= 640 * 0.31);
  assert.ok((await page.locator("#send").boundingBox()).y < 640 - 36);
  await page.evaluate(() => (document.documentElement.dir = "rtl"));
  assert.deepEqual(await layout(page), { overflow: 0, wide: 0, small: 0 });
  await show(page, []);
  await area.waitFor({ state: "hidden" });
});

test("Show tab and Stop name their task, keep focus through updates and report failures", async (t) => {
  const page = await fixture(t, { state: { tasks: five.slice(0, 3) } });
  const stop = page.getByRole("button", { name: "Stop task: site2.example" });
  await stop.focus();
  await show(page, [five[0], { ...five[1], activity: "scroll" }, five[2]]);
  await page.locator("#tasksArea li").filter({ hasText: "Scrolling" }).waitFor();
  assert.ok(await stop.evaluate((n) => document.activeElement === n));
  await page.getByRole("button", { name: "Show tab: site1.example" }).press("Enter");
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage;
    chrome.runtime.sendMessage = async (request) => {
      if (request.action === "stopTask") window.preview.tasks = window.preview.tasks.filter((t) => t.id !== request.task);
      return send(request);
    };
  });
  await stop.press("Enter");
  await page.locator("#notice").filter({ hasText: "Task stopped." }).waitFor();
  assert.ok(
    await page.getByRole("button", { name: /Stop task: very-long/ }).evaluate((n) => document.activeElement === n),
  );
  assert.deepEqual(
    await page.evaluate(() => window.requests.filter((r) => r.task).map((r) => [r.action, r.task])),
    [["showTask", "task1"], ["stopTask", "task2"]],
  );
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage;
    chrome.runtime.sendMessage = async (request) =>
      request.action === "showTask" ? { ok: false, error: "That task has already ended." } : send(request);
  });
  await page.getByRole("button", { name: "Show tab: site1.example" }).click();
  await page.locator("#notice").filter({ hasText: "already ended" }).waitFor();
});

test("the popup lists other tasks and leaves a single shared tab uncluttered", async (t) => {
  const page = await fixture(t, { popup: true, width: 320, height: 600, state: { shared: true, chats: 1, tasks: [task(1)] } });
  assert.ok(await page.locator("#tasksArea").isHidden());
  await show(page, five);
  await page.locator("#tasksArea li").nth(4).waitFor();
  assert.deepEqual(await layout(page), { overflow: 0, wide: 0, small: 0 });
  await page.getByRole("button", { name: "Stop task: site1.example" }).click();
  assert.deepEqual(
    await page.evaluate(() => window.requests.filter((r) => r.task).map((r) => [r.action, r.task])),
    [["stopTask", "task1"]],
  );
  assert.ok((await page.locator("#stop").boundingBox()).y < 600);
});

const review = (pending) => ({
  popup: true,
  width: 320,
  height: 600,
  state: { shared: true, pending: { token: "r", expiresAt: Date.now() + 75000, ...pending } },
});

test("a script review shows every character in logical order", async (t) => {
  const code =
    "// \u202e safe \u2066\nconst a\u200b = '\u3164';\u00a0\r\n\treturn \"\u0633\u0644\u0627\u0645\"; // <img src=x onerror=leak()>\n" +
    "x();\n".repeat(80) +
    "last\u{e0041}();";
  const page = await fixture(t, review({
    op: "script",
    label: "Run\u202e this",
    code,
    context: "This code runs in the page with your signed-in access:\n\n" + code,
  }));
  const block = page.getByRole("region", { name: "Code to run" });
  const marks = await block.locator("mark").allInnerTexts();
  assert.deepEqual(marks, ["202E", "2066", "200B", "3164", "00A0", "000D", "E0041"].map((c) => "[U+" + c + "]"));
  // Replacing each mark gives back exactly what will run.
  assert.equal(
    await block.evaluate((node) => {
      const copy = node.cloneNode(true);
      for (const mark of copy.querySelectorAll("mark"))
        mark.replaceWith(String.fromCodePoint(parseInt(mark.textContent.slice(3, -1), 16)));
      return copy.textContent;
    }),
    code,
  );
  assert.equal(await block.locator("img").count(), 0);
  assert.match(await page.locator("#details").innerText(), /Run JavaScript on this page[\s\S]*84 lines[\s\S]*7 hidden/);
  assert.match(await page.locator("#details").innerText(), /Run\[U\+202E\] this/);
  // The code is shown once, not again as context.
  assert.equal((await page.locator("#details").innerText()).match(/last\[U\+E0041\]/g).length, 1);
  assert.equal(await block.evaluate((n) => getComputedStyle(n).direction), "ltr");
  await block.focus();
  await page.keyboard.press("End");
  await page.waitForFunction(() => document.querySelector(".code").scrollTop > 0);
  assert.notEqual(await block.evaluate((n) => getComputedStyle(n).userSelect), "none");
  for (const id of ["allow", "deny", "stop"]) {
    const box = await page.locator("#" + id).boundingBox();
    assert.ok(box.y + box.height <= 600);
  }
});

test("a script review without its code cannot be allowed", async (t) => {
  const page = await fixture(t, review({ op: "script", label: "Run" }));
  await page.locator("#message").filter({ hasText: "unavailable" }).waitFor();
  assert.ok(await page.locator("#review").isHidden());
});

test("form, point and dialog reviews name the action and its values as plain text", async (t) => {
  const page = await fixture(t, review({
    op: "form",
    label: "Fill 3 fields",
    external: true,
    destination: "https://other.example",
    fields: [
      { label: "Name", value: "<b>Sam</b>" },
      { label: "News\u202e", value: "Unchecked" },
      { label: "Note", value: "" },
    ],
  }));
  const details = page.locator("#details");
  assert.match(await details.innerText(), /Fill a form[\s\S]*other\.example[\s\S]*Fields \(3\)/);
  assert.equal(await details.locator("li").count(), 3);
  assert.equal(await details.locator("li b").count(), 0);
  assert.match(await details.locator("li").nth(1).innerText(), /News\[U\+202E\]\s+Unchecked/);
  assert.match(await details.locator("li").nth(2).innerText(), /Clear the field/);
  const next = (pending) =>
    page.evaluate((pending) => {
      window.preview.pending = { expiresAt: Date.now() + 45000, ...pending };
      window.refreshFixture();
    }, pending);
  await next({ token: "p", op: "pixel", action: "type", label: "Type here", text: "Hello" });
  await details.filter({ hasText: "Type text" }).waitFor();
  assert.match(await details.innerText(), /Text to enter \(5 [\s\S]*Hello/);
  await next({ token: "k", op: "pixel", action: "key", label: "Press", keys: "cmd+a", repeat: 2 });
  await details.filter({ hasText: "Press keys" }).waitFor();
  assert.match(await details.innerText(), /cmd\+a × 2/);
  await next({ token: "d", op: "dialog", action: "dismiss", label: "Page dialog", context: "Leave this page?" });
  await details.filter({ hasText: "Dismiss a page dialog" }).waitFor();
  assert.match(await details.innerText(), /Leave this page\?/);
});

test("large text, forced colours and reduced motion keep every control reachable", async (t) => {
  const page = await fixture(t, { width: 320, height: 800, state: { tasks: five, allowScripts: false } });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.addStyleTag({ content: ":root{font-size:28px!important}" });
  assert.deepEqual(await layout(page), { overflow: 0, wide: 0, small: 0 });
  await page.locator("[data-view=access]").click();
  await page.locator("#allowScripts").press("Space");
  await page.locator("#scriptsOn").scrollIntoViewIfNeeded();
  assert.ok(await page.locator("#scriptsOn").isVisible());
  assert.deepEqual(await layout(page), { overflow: 0, wide: 0, small: 0 });
  assert.notEqual(await page.locator("#scriptsCancel").evaluate((n) => getComputedStyle(n).outlineStyle), "none");
});

test("Allow is never offered when a review is missing or malformed", async (t) => {
  const fields = [{ label: "Name", value: "Sam" }];
  for (const pending of [
    { op: "form", label: "Fill" },
    { op: "form", label: "Fill", fields: [] },
    { op: "form", label: "Fill", fields: [{ label: "Name" }] },
    { op: "form", label: "Fill", fields: [null] },
    { op: "form", label: "Fill", fields, fieldCount: 2 },
    { op: "form", fields },
    { op: "script", label: "Run", code: "" },
    { op: "script", code: "x()" },
    { op: "pixel", action: "type", label: "Type" },
    { op: "pixel", action: "key", label: "Press" },
    { op: "pixel", action: "teleport", label: "Go" },
    { op: "dialog", action: "accept" },
    { op: "dialog", action: "accept", label: "Dialog", text: 7 },
    { op: "fill", label: "Notes" },
    { op: "format_disk", label: "Anything" },
  ]) {
    const page = await fixture(t, review(pending));
    await page.locator("#message").filter({ hasText: "unavailable" }).waitFor();
    assert.ok(await page.locator("#allow").isHidden(), JSON.stringify(pending));
    assert.ok(await page.locator("#allow").isDisabled(), JSON.stringify(pending));
    await page.locator("#allow").evaluate((node) => node.click());
    assert.equal(await page.evaluate(() => window.requests.filter((r) => r.ui === "decision").length), 0);
    await page.close();
  }
});

test("every value is on the review before Allow can be used", async (t) => {
  const fields = Array.from({ length: 25 }, (_, i) => ({
    label: "Field " + i,
    value: i === 24 ? "first\n" + "long ".repeat(1500) + "می\u200cشود \u202eEND" : "value " + i,
  }));
  const page = await fixture(t, review({ op: "form", label: "Fill 25 fields", fields, fieldCount: 25 }));
  await page.locator("#allow:enabled").waitFor();
  const shown = await page.locator("#details li > span").allTextContents();
  assert.deepEqual(shown, fields.map((field) => field.value.replace("\u202e", "[U+202E]")));
  assert.deepEqual(await page.locator("#details li > strong").allTextContents(), fields.map((f) => f.label));
  assert.deepEqual(await layout(page), { overflow: 0, wide: 0, small: 0 });
  assert.equal(await page.locator("#details").evaluate((n) => n.scrollWidth <= n.clientWidth), true);
  // Nothing is cut off: the end of the last value can be scrolled to.
  await page.locator("#details").evaluate((n) => (n.scrollTop = n.scrollHeight));
  const box = await page.locator("#details").boundingBox();
  const last = await page.locator("#details li").last().boundingBox();
  assert.ok(last.y + last.height <= box.y + box.height + 1);
  const next = (pending) =>
    page.evaluate((pending) => {
      window.preview.pending = { expiresAt: Date.now() + 45000, label: "Type", ...pending };
      window.refreshFixture();
    }, pending);
  const text = "a\u00a0b " + "c".repeat(20000) + " END";
  await next({ token: "t", op: "pixel", action: "type", text });
  await page.locator("#details").filter({ hasText: "Type text" }).waitFor();
  assert.equal(await page.locator("#details .fill-preview").textContent(), text.replace("\u00a0", "[U+00A0]"));
  await next({ token: "d", op: "dialog", action: "accept", text: "my answer" });
  await page.locator("#details").filter({ hasText: "Accept a page dialog" }).waitFor();
  assert.equal(await page.locator("#details .fill-preview").textContent(), "my answer");
  await next({ token: "e", op: "dialog", action: "accept" });
  await page.locator("#details").filter({ hasText: "default text" }).waitFor();
});
