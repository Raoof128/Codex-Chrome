import { chromium } from "../spikes/connection/node_modules/playwright-core/index.mjs";
import { uiFixture } from "./ui_fixture.mjs";
import assert from "node:assert/strict";
const errors = [];
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
const folder = resolve("dist", "companion-ui-0.15.4");
await mkdir(folder, { recursive: true });
const browser = await chromium.launch({ channel: "chromium", headless: true, chromiumSandbox: true });
const metrics = [];
async function shot(
  name,
  {
    popup = false,
    width = 380,
    height = 770,
    theme = "light",
    view = "chat",
    state = {},
    home = false,
    zoom = false,
    rtl = false,
    press,
  } = {},
) {
  const page = await uiFixture(browser, { popup, width, height, theme, state, home, errors });
  if (!popup && !home && view !== "chat") await page.locator("[data-view=" + view + "]").click();
  if (zoom) await page.addStyleTag({ content: ":root{font-size:20px!important}" });
  if (rtl) await page.evaluate(() => (document.documentElement.dir = "rtl"));
  if (press) await page.locator(press).press("Space");
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  if (popup) {
    const dims = await page.locator("main").boundingBox();
    await page.setViewportSize({ width, height: Math.min(600, Math.ceil(dims.height)) });
  }
  await page.screenshot({ path: folder + "/" + name + ".png" });
  const results = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    overflow: Math.max(document.documentElement.scrollWidth - innerWidth, 0),
    overflowCount: [...document.querySelectorAll("section,form,article,nav,.row,main,header")].filter(
      (e) => e.scrollWidth > e.clientWidth + 1,
    ).length,
    messages: document.getElementById("messages")?.clientHeight,
    bottom: Math.round(
      document
        .querySelector("#review:not([hidden]) #deny,#composer #send,#pair:not([hidden]) summary")
        ?.getBoundingClientRect().bottom || 0,
    ),
    smallButtons: [...document.querySelectorAll("button")].filter(
      (e) => e.offsetHeight && e.offsetHeight < 32,
    ).length,
    // WCAG 2.2 target size. A checkbox is used through its label.
    tinyTargets: [...document.querySelectorAll("button, summary, input[type=checkbox]")]
      .filter((e) => e.offsetParent)
      .map((e) => (e.matches("input") ? e.closest("label") : e).getBoundingClientRect())
      .filter((box) => box.width < 24 || box.height < 24).length,
  }));
  if (process.env.AXE) {
    await page.addScriptTag({ path: process.env.AXE });
    const a = await page.evaluate(async () => {
      const a = await axe.run({
        runOnly: {
          type: "tag",
          values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
        },
      });
      // A clipped label can be inconclusive until its scroll pane reveals it.
      // Keep the first result as well as the focused, visible retest.
      const contrast = [];
      for (const test of a.incomplete.filter((v) => v.id === "color-contrast")) {
        for (const node of test.nodes) {
          const selector = node.target.join(" ");
          const element = document.querySelector(selector);
          element.scrollIntoView({ block: "center", behavior: "instant" });
          await new Promise((done) => requestAnimationFrame(done));
          const result = await axe.run(element, { runOnly: ["color-contrast"] });
          const ratios = result.passes
            .flatMap((v) => v.nodes)
            .flatMap((n) => n.any.map((check) => check.data?.contrastRatio))
            .filter(Number.isFinite);
          // A single reply can be taller than its viewport even after scrolling.
          // Check only the simple opaque sRGB case. Never assume a background.
          let method = "axe";
          if (!ratios.length && result.incomplete.length && selector === ".answer") {
            const luminance = (rgb) => {
              if (!/^rgb\(\d+, \d+, \d+\)$/.test(rgb)) throw Error("Inspect this color manually");
              const [r, g, b] = rgb
                .match(/\d+/g)
                .map((value) => Number(value) / 255)
                .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
              return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            };
            let background;
            for (let node = element; node; node = node.parentElement) {
              const style = getComputedStyle(node);
              if (style.opacity !== "1" || style.backgroundImage !== "none")
                throw Error("Inspect the rendered background manually");
              if (!background && style.backgroundColor !== "rgba(0, 0, 0, 0)")
                background = style.backgroundColor;
            }
            const a = luminance(getComputedStyle(element).color),
              b = luminance(background);
            ratios.push(Math.floor((100 * (Math.max(a, b) + 0.05)) / (Math.min(a, b) + 0.05)) / 100);
            method = "computed sRGB";
          }
          contrast.push({
            selector,
            method,
            ratios,
            passed:
              !!ratios.length &&
              ratios.every((r) => r >= 4.5) &&
              !result.violations.length &&
              (method !== "axe" || !result.incomplete.length),
          });
        }
      }
      return {
        contrast,
        axe: axe.version,
        violations: a.violations.map((v) => [v.id, v.nodes.map((n) => n.target.join(" "))]),
        incomplete: a.incomplete.map((v) => [v.id, v.nodes.map((n) => n.target.join(" "))]),
      };
    });
    Object.assign(results, a);
  }
  if (name === "manual") {
    // The image starts hidden and has no source until the user chooses one.
    await page.locator("#image").setInputFiles(resolve("extension/shared-tab/icon128.png"));
    const thumb = page.locator("#thumb");
    await thumb.waitFor();
    assert.equal(
      await thumb.evaluate(async (image) => {
        await image.decode();
        return image.naturalWidth;
      }),
      128,
    );
    await page.locator("#clearImage").click();
    assert.equal(await thumb.getAttribute("src"), null);
    assert.ok(await thumb.isHidden());
  }
  metrics.push({ name, ...results });
  await page.close();
}
const auto = {
  automatic: true,
  online: true,
  browser: "f09a3b425da27c6e",
  origin: "https://docs.google.com",
};
const pending = {
  ...auto,
  shared: true,
  pending: {
    op: "fill",
    kind: "field",
    token: "1",
    expiresAt: Date.now() + 75000,
    label: "Project summary",
    text: "Project changes\n\nThis week we published the revised dashboard, resolved two layout issues, and scheduled an accessibility review.\n\nLong line ".repeat(
      65,
    ),
    context: "Quarterly update",
  },
};
const library = {
  shortcuts: [
    {
      id: "1",
      name: "Weekly project update",
      prompt: "Read",
      schedule: { repeat: "weekly", start: "2027-02-03T09:00" },
    },
    { id: "2", name: "Review open issues", prompt: "Summarize" },
  ],
};
const hist = {
  history: [
    {
      id: "1",
      messages: [
        {
          prompt: "Summarize the open reviews.",
          answer:
            "I found three open requests.\n\n**Ready for review**\n- Update account details\n- Fix mobile spacing\n\nThe settings redesign still needs one check.",
        },
      ],
    },
  ],
};
try {
  await Promise.all([
    shot("manual"),
    shot("automatic-dark", { theme: "dark", state: auto }),
    shot("narrow", { width: 300, height: 460, state: auto }),
    shot("access", { view: "access", state: auto }),
    shot("shortcuts", { view: "library", state: library }),
    shot("popup", { popup: true }),
    shot("review", { popup: true, state: pending }),
    shot("manual-dark", {
      width: 340,
      popup: true,
      theme: "dark",
      state: { offers: ["05884112", "03164530"] },
    }),
  ]);
  await Promise.all([
    shot("narrow-access", { width: 300, height: 480, view: "access", theme: "dark", state: auto }),
    shot("narrow-shortcuts", {
      width: 300,
      height: 530,
      view: "library",
      state: { shortcuts: [{ name: "A".repeat(60), id: "1", prompt: "test" }] },
    }),
    shot("narrow-review", {
      width: 320,
      popup: true,
      state: { ...pending, origin: "https://" + "x".repeat(124) + ".example.net" },
    }),
    shot("home", { home: true, width: 1024, height: 720 }),
    shot("zoom", { width: 320, height: 568, zoom: true }),
    shot("popup-on", { popup: true, state: { ...auto, shared: true, debugging: true }, theme: "dark" }),
    shot("chat", {
      theme: "dark",
      state: { ...auto, ...hist, running: { prompt: "What's still open?", id: "1" } },
    }),
  ]);
  await Promise.all([
    shot("start-shortcut", { view: "library" }),
    shot("yolo", { view: "access", width: 320, state: { ...auto, policy: { mode: "yolo" } } }),
    shot("popup-yolo", { popup: true, state: { ...auto, shared: true, yolo: true } }),
    shot("trusted", {
      view: "access",
      theme: "dark",
      state: { ...auto, policy: { mode: "trusted", trusted: ["https://example.com"] } },
    }),
    shot("disabled", { view: "access", state: { disabled: true, managed: true } }),
    shot("paused", { state: { ...auto, paused: true } }),
    shot("review-dark", {
      popup: true,
      theme: "dark",
      state: {
        ...pending,
        pending: {
          ...pending.pending,
          op: "click",
          text: undefined,
          label: "Save changes",
          context: "Update the selected review.",
        },
      },
    }),
    shot("long-chat", {
      width: 320,
      height: 506,
      theme: "dark",
      state: {
        ...auto,
        running: { id: "1", prompt: "خلاصه کن" },
        history: [
          {
            id: "1",
            messages: [{ prompt: "لطفاً این صفحه را مرور کن", answer: "Preview: " + "x".repeat(900) }],
          },
        ],
      },
    }),
    shot("home-dark", { theme: "dark", width: 320, height: 640, home: true }),
  ]);
  const task = (id, origin, extra = {}) => ({
    id,
    origin,
    activity: "read",
    mode: "auto",
    hasTab: true,
    background: true,
    ...extra,
  });
  const tasks = [
    task("1", "https://docs.google.com", { activity: "click", mode: "yolo", debugging: true, background: false }),
    task("2", "https://github.com", { recording: true }),
    task("3", "https://" + "very-long-label.".repeat(12) + "example.net", { inspecting: true, mode: "manual" }),
    task("4", "https://mail.google.com", { activity: "review", mode: "trusted", shared: true }),
    task("5", "", { hasTab: false, activity: null }),
  ];
  const many = { ...auto, chats: 5, tasks };
  const review = (values) => ({ ...pending, pending: { token: "1", expiresAt: Date.now() + 75000, ...values } });
  await Promise.all([
    shot("tasks-one", { state: { ...auto, chats: 1, activity: "click", tasks: tasks.slice(0, 1) } }),
    shot("tasks-five", { theme: "dark", state: many }),
    shot("tasks-narrow", { width: 320, height: 540, state: many }),
    shot("tasks-rtl", { width: 320, rtl: true, state: many }),
    shot("popup-tasks", { popup: true, width: 320, state: { ...many, shared: true } }),
    shot("scripts-confirm", { view: "access", width: 320, state: auto, press: "#allowScripts" }),
    shot("scripts-on", { view: "access", theme: "dark", state: { ...auto, allowScripts: true } }),
  ]);
  await Promise.all([
    shot("review-script", {
      popup: true,
      state: review({ op: "script", label: "Run a page script", code: "return document.title; // \u202e\n".repeat(40) }),
    }),
    shot("review-form", {
      popup: true,
      theme: "dark",
      state: review({
        op: "form",
        label: "Fill 2 fields",
        fields: [{ label: "Name", value: "Sam" }, { label: "Updates", value: "Unchecked" }],
      }),
    }),
  ]);
  const cover = await browser.newPage({ viewport: { width: 1280, height: 940 } });
  const tiles = await Promise.all(
    [
      ["manual", "Start a chat"],
      ["chat", "Follow a task"],
      ["review", "Review text before filling"],
    ].map(async ([id, label]) => {
      const png = await readFile(resolve(folder, id + ".png"));
      return (
        "<figure><figcaption>" +
        label +
        '</figcaption><img alt="' +
        label +
        '" src="data:image/png;base64,' +
        png.toString("base64") +
        '"></figure>'
      );
    }),
  );
  await cover.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Codex Companion · Preview</title>
<style>
body{margin:0;background:#e4ede7;color:#142d26;font-family:-apple-system,BlinkMacSystemFont,sans-serif}
main{width:1196px;margin:auto;padding:31px 0 45px}header{display:flex;align-items:center;justify-content:space-between;margin-bottom:27px}
h1{font-size:29px;letter-spacing:-1px;font-weight:630;margin:0}small{font-size:15px;color:#446255}
section{display:grid;grid-template-columns:repeat(3,380px);gap:28px}
figure{margin:0}figcaption{font-size:16px;font-weight:560;margin:0 0 13px 2px;color:#305649}
img{max-width:100%;border-radius:14px;box-shadow:0 2px 4px #1737200a,0 12px 30px #163c2811}
</style>
<main><header><h1>Codex Chrome Companion</h1><small>Interface preview &nbsp; / &nbsp; 0.15.4</small></header><section>${tiles.join("")}</section></main></html>`);
  await cover.screenshot({ path: folder + "/preview.png", fullPage: true });
} finally {
  await browser.close();
  metrics.sort((a, b) => a.name.localeCompare(b.name));
  await writeFile(folder + "/results.json", JSON.stringify(metrics, null, 2));
  for (const m of metrics)
    console.log(
      m.name,
      m.width,
      m.height,
      m.overflow,
      m.overflowCount,
      m.messages,
      m.bottom,
      m.violations?.map((v) => v[0]).join(","),
    );
}

assert.deepEqual(errors, []);
for (const m of metrics) {
  assert.equal(m.overflow, 0, m.name);
  assert.equal(m.overflowCount, 0, m.name);
  assert.equal(m.tinyTargets, 0, m.name);
  if (m.violations) assert.deepEqual(m.violations, [], m.name);
  for (const check of m.contrast ?? []) assert.ok(check.passed, m.name + " " + check.selector);
}
console.log("UI states checked", metrics.length, process.env.AXE ? "with axe-core" : "without axe-core");
