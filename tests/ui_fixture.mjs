// Intercept every URL in a disposable profile. No real accounts, MCP
// sessions, permissions, notifications, or external page content are used.
import { demoDocument } from "../spikes/connection/automatic_pages.mjs";
import { resolve } from "node:path";
export async function uiFixture(
  browser,
  { popup = false, width = 380, height = 770, theme = "light", state = {}, home = false, errors = [] } = {},
) {
  const page = await browser.newPage({
    viewport: { width, height },
    colorScheme: theme,
    reducedMotion: "reduce",
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1);
    if (
      !["GET", "HEAD"].includes(route.request().method()) ||
      file.startsWith(".") ||
      url.origin !== "https://companion.test" ||
      !(/^[a-z0-9.-]+$/.test(file) || file === "")
    )
      return route.abort();
    if (!file) return route.fulfill({ contentType: "text/html", body: demoDocument(url) });
    try {
      return await route.fulfill({
        path: resolve("extension/shared-tab", file),
        contentType: {
          html: "text/html",
          mjs: "text/javascript",
          css: "text/css",
          png: "image/png",
          svg: "image/svg+xml",
        }[file.split(".").pop()],
      });
    } catch {
      return route.abort();
    }
  });
  await page.addInitScript((st) => {
    const events = [];
    const event = {
      addListener(fn) {
        events.push(fn);
      },
    };
    window.refreshFixture = () =>
      events.forEach((fn) => fn({ event: "shared-tab-updated" }, {}, { active: false }));
    const preview = {
      ok: true,
      origin: "https://github.com",
      history: [],
      shortcuts: [],
      paused: false,
      policy: {},
      managed: false,
      automatic: false,
      online: false,
      tabId: 1,
      hostReady: true,
      offers: [],
      ...st,
    };
    window.preview = preview;
    window.requests = [];
    Object.assign(window.chrome, {
      permissions: { contains: async () => false, onAdded: event, onRemoved: event },
      commands: { getAll: async () => [] },
      tabs: { onActivated: event, onUpdated: event },
      windows: { onFocusChanged: event },
      runtime: {
        getManifest: () => ({ version: "0.13.1" }),
        getURL: (src) => location.origin + "/" + src,
        onMessage: event,
        sendMessage: async (request) => {
          window.requests.push(request);
          return structuredClone(request.ui ? preview : { ok: true, data: preview });
        },
      },
    });
  }, state);
  await page.goto("https://companion.test/" + (home ? "" : popup ? "popup.html" : "panel.html"));

  if (!home)
    await page
      .locator(popup ? "#origin" : "#status")
      .filter({ hasText: /./ })
      .waitFor();
  return page;
}
