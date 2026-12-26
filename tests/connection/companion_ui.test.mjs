import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import { uiFixture } from "../ui_fixture.mjs";
let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true, chromiumSandbox: true });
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
