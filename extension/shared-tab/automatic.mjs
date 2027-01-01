// The optional host grant is made only by Chrome's permission UI. A native
// connection starts empty. No tab query or script runs until a chat requests it.
import { dialogOpened, releaseLink } from "./cdp.mjs";

// Compiled in, because Chrome can run an older cached worker next to a newer
// manifest. Keep it equal to the version in manifest.json.
export const extensionVersion = "0.15.4";
export const access = { permissions: ["tabGroups"], origins: ["https://*/*"] };

export function originOf(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" &&
      !parsed.username &&
      !parsed.password &&
      !["chromewebstore.google.com", "chrome.google.com"].includes(parsed.hostname)
      ? parsed.origin
      : "";
  } catch {
    return "";
  }
}

import {leftSite} from "./gif.mjs";

const connectionAlarm = "codex-automatic-reconnect";
const commands = new Set([
  "start",
  "status",
  "list",
  "group",
  "select",
  "open",
  "navigate",
  "back",
  "forward",
  "reload",
  "close",
]);
const failure = (error) => ({ ok: false, error });
const success = (data) => ({ ok: true, data });
const usable = (tab) =>
  tab?.id > 0 && !tab.incognito && !tab.discarded && !tab.pendingUrl && originOf(tab.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Use a known HTTPS history entry. A blind browser Back can land on a local
// file, browser settings, or another origin invisible to the extension.
function historyStep(origin, direction) {
  if (location.origin !== origin || document.prerendering || !window.navigation)
    return false;
  const entry = navigation.entries()[navigation.currentEntry.index + direction];
  if (!entry?.url || new URL(entry.url).origin !== origin) return false;
  navigation.traverseTo(entry.key);
  return true;
}

export function createAutomatic({ hostName, manual, notify, badge, receive, stop, workflows, cleanup, unlink = () => {} }) {
  const chats = new Map();
  let browser = "",
    port = null,
    ready = false,
    enabled = false,
    revision = 0,
    retry,
    timeout;
  const live = (s) => chats.get(s.channel) === s;
  const all = () => [...chats.values()];
  const owner = (id) =>
    id > 0
      ? [manual(), ...chats.values()].find(
          (s) => s && (s.tabId === id || s.navigatingId === id || s.created?.has(id)),
        )
      : undefined;
  function release(s) {
    cleanup(s);
    if (s.tabId) badge(s.tabId, "");
    s.tabId = s.windowId = s.documentId = null;
    s.signInDocument = null;
    s.origin = "";
    s.key = crypto.randomUUID();
  }
  function disconnect() {
    clearTimeout(timeout);
    clearTimeout(retry);
    for (const s of all()) stop(s, "Automatic connection ended.");
    const previous = port;
    port = null;
    ready = false;
    browser = "";
    try {
      previous?.disconnect();
    } catch {}
    notify();
  }
  function failed(current) {
    if (current !== port) return;
    disconnect();
    if (enabled) {
      retry = setTimeout(refresh, 1200);
      chrome.alarms.create(connectionAlarm, { delayInMinutes: 0.5 }).catch(() => {});
    }
  }
  async function refresh() {
    const check = ++revision;
    let granted = false;
    try {
      granted = await chrome.permissions.contains(access);
    } catch {}
    if (check !== revision) return;
    enabled = granted;
    if (!enabled) {
      disconnect();
      return;
    }
    if (port) return;
    let current;
    try {
      current = chrome.runtime.connectNative(hostName);
    } catch {
      failed(null);
      return;
    }
    port = current;
    timeout = setTimeout(() => failed(current), 10000);
    current.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      failed(current);
    });
    current.onMessage.addListener((frame) => {
      if (port !== current) return;
      if (frame?.type === "ready" && !ready) {
        clearTimeout(timeout);
        ready = true;
        browser = frame.browser || "";
        chrome.alarms.clear(connectionAlarm).catch(() => {});
        notify();
        return;
      }
      if (!ready || !frame || typeof frame.channel !== "string" || !/^[a-f0-9]{32}$/.test(frame.channel)) {
        failed(current);
        return;
      }
      // Latch the host setting once per automatic channel. Later commands
      // cannot change the review policy of an existing conversation.
      const { channel, chromeYolo, ...message } = frame;
      let s = chats.get(channel);
      if (message.type === "ended") {
        if (s) stop(s, "Codex disconnected.");
        return;
      }
      if (message.type !== "command" || typeof message.id !== "string") {
        failed(current);
        return;
      }
      if (!s) {
        if (chats.size >= 16) {
          current.postMessage({ channel, type: "stop" });
          return;
        }
        // A profile can be selected before its first tab operation. Reject
        // stale references without dropping that explicit profile selection.
        if (!["start", "list", "open", "shortcuts", "shortcut_run", "status"].includes(message.op)) {
          current.postMessage({
            channel,
            type: "result",
            id: message.id,
            ...failure("Use tab_list to select a fresh tab or tab_share for the current tab."),
          });
          return;
        }
        s = {
          channel,
          chromeYolo: chromeYolo === true,
          ready: true,
          keepPaired: true,
          follow: true,
          origin: "",
          work: null,
          tabs: new Map(),
          created: new Set(),
          // Tabs that the user looked at or the task changed. Never tidied.
          keep: new Set(),
          // Tabs that the page opened during an action, until reported.
          opened: new Set(),
          // When Chrome said that the page is opening a window, oldest first.
          announced: [],
          acting: false,
          actedAt: 0,
          used: false,
          group: null,
          key: crypto.randomUUID(),
          port: {
            postMessage: (reply) => current.postMessage({ ...reply, channel }),
            disconnect: () => chats.delete(channel),
          },
        };
        chats.set(channel, s);
        notify();
      }
      void receive(s, message).catch(() => stop(s, "Automatic session ended."));
    });
    try {
      current.postMessage({ type: "automatic" });
    } catch {
      failed(current);
    }
  }

  if (chrome.permissions) {
    chrome.permissions.onAdded.addListener(refresh);
    chrome.permissions.onRemoved.addListener((removed) => {
      // Notification and download preferences do not change tab access.
      // Unknown or site permission changes still revoke authority immediately.
      if (!removed?.origins?.length && removed?.permissions?.length &&
          removed.permissions.every((name) => name === "notifications" || name === "downloads"))
        return;
      // Revoke pending authority before the asynchronous permission check.
      enabled = false;
      disconnect();
      void refresh();
    });
    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name === connectionAlarm) void refresh();
    });
    void refresh();
  }

  function state(s) {
    return {
      state: s.tabId ? "paired" : "connected",
      mode: "automatic",
      extensionVersion,
      ...(workflows.yolo(s) ? { reviewMode: "yolo" } : {}),
      ...(s.tabId ? { origin: s.origin, created: s.created.has(s.tabId) } : {}),
    };
  }

  async function list(s, origin) {
    const tabs = [],
      entries = new Map();
    let truncated = false;
    const window = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
    const candidates = await chrome.tabs.query({ windowType: "normal" });
    for (const tab of candidates) {
      const site = usable(tab);
      if (
        !site ||
        !workflows.check(site) ||
        (origin && origin !== site) ||
        (owner(tab.id) && owner(tab.id) !== s)
      )
        continue;
      if (tabs.length === 100) {
        truncated = true;
        break;
      }
      const ref = crypto.randomUUID();
      entries.set(ref, { id: tab.id, window: tab.windowId, url: tab.url, expires: Date.now() + 120000 });
      // Never enumerate paths, query strings or fragments. Titles require
      // an explicit origin filter so an ordinary listing stays minimal.
      tabs.push({
        tab: ref,
        origin: site,
        active: tab.active && tab.windowId === window.id,
        selected: tab.id === s.tabId,
        created: s.created.has(tab.id),
        ...(tab.frozen ? { frozen: true } : {}),
        ...(Number.isInteger(tab.splitViewId) && tab.splitViewId >= 0 ? { splitView: tab.splitViewId } : {}),
        ...(origin
          ? {
              title: String(tab.title ?? "")
                .replace(/[\p{C}]/gu, " ")
                .slice(0, 120)
                .toWellFormed(),
            }
          : {}),
      });
    }
    s.tabs = entries;
    return success({ ...state(s), tabs, truncated });
  }

  function bind(s, tab) {
    if (
      !live(s) ||
      !usable(tab) ||
      !workflows.check(originOf(tab.url)) ||
      (owner(tab.id) && owner(tab.id) !== s)
    )
      return failure("That tab is unavailable or belongs to another chat. Use tab_list.");
    if (tab.frozen)
      return failure("That tab is frozen. Ask the user to restore it, then use tab_list and tab_select.");
    release(s);
    s.used = true;
    s.tabId = tab.id;
    s.windowId = tab.windowId;
    s.origin = originOf(tab.url);
    badge(s.tabId, workflows.yolo(s) ? "YOLO" : "ON");
    return success(state(s));
  }

  // Chrome names the opener. Count only tabs that arrive with an action of the
  // task, so links the user opens from the same page are left out.
  const recent = (s) => s.acting || Date.now() - s.actedAt < 1500;

  // Chrome's own word that this task's page asked for a window. It comes just
  // before the tab, and names the right page even while that page is hidden.
  function announceOpened(s) {
    if (s?.announced && live(s) && recent(s) && s.announced.length < 20) s.announced.push(Date.now());
  }

  // For a hidden page, openerTabId is the tab the user is looking at, not the
  // page that asked. Trust it last. A new tab also joins its page's group.
  function noteOpened(tab) {
    if (!(tab?.id > 0) || tab.incognito) return;
    const now = Date.now(), tasks = all().filter((s) => s.tabId && !s.managing && recent(s));
    for (const s of tasks) s.announced = s.announced.filter((at) => now - at < 1000);
    const asked = tasks.find((s) => s.announced.length && s.windowId === tab.windowId);
    const s = asked ?? tasks.find((s) => s.group !== null && s.group === tab.groupId) ??
      tasks.find((s) => s.tabId === tab.openerTabId);
    asked?.announced.shift();
    if (s && s.opened.size < 20) s.opened.add(tab.id);
  }

  // References work with tab_select. The task never moves to a new tab itself.
  // Report an origin at most, because titles and addresses are page-controlled.
  async function openedTabs(s) {
    const ids = [...s.opened].filter((id) => !s.created.has(id)), tabs = [];
    s.opened.clear();
    const until = Date.now() + 800;
    for (const id of ids.slice(0, 5)) {
      let tab;
      try {
        tab = await chrome.tabs.get(id);
        while (!usable(tab) && (tab.pendingUrl || tab.status === "loading") && Date.now() < until) {
          await sleep(80);
          tab = await chrome.tabs.get(id);
        }
      } catch {
        continue; // It closed again.
      }
      if (!live(s)) return {};
      const site = usable(tab);
      if (site && workflows.check(site) && !owner(id)) {
        const ref = crypto.randomUUID();
        s.tabs.set(ref, { id, window: tab.windowId, url: tab.url, expires: Date.now() + 120000 });
        tabs.push({ tab: ref, origin: site, active: tab.active });
      } else tabs.push({ status: tab.pendingUrl || tab.status === "loading" ? "loading" : "unavailable", active: tab.active });
    }
    if (!tabs.length) return {};
    return {
      openedTabs: {
        tabs,
        ...(ids.length > 5 ? { truncated: true } : {}),
        note: "The page opened this. The task is still on its own tab. If the user's request needs the new tab, use tab_select with its reference, or tab_list if there is none or it is refused.",
      },
    };
  }

  // At the end of a task, close the pages it opened with tab_open, only when
  // asked. Anything the user viewed, moved, pinned or is playing stays, and so
  // does any tab that the task changed, because it can hold unsaved work.
  async function tidy(s, close) {
    const { group } = s, ids = [...s.created];
    const until = Date.now() + 2500;
    let closedTabs = 0, openTabs = 0;
    s.managing = true; // Our own closes are not a tab lost during an operation.
    release(s);
    for (const id of ids) {
      let tab;
      try { tab = await chrome.tabs.get(id); } catch { continue; }
      if (!live(s)) break;
      const spare = close && Number.isInteger(group) && tab.groupId === group && owner(id) === s &&
        !s.keep.has(id) && !tab.active && !tab.pinned && !tab.audible && Date.now() < until;
      // A page may hold its close with a dialog. Leave that to the user.
      const closed = spare && await Promise.race([
        chrome.tabs.remove(id).then(() => true, () => false), sleep(800).then(() => false)]);
      if (closed) closedTabs++;
      else openTabs++;
    }
    return { closedTabs, openTabs };
  }

  async function select(s, ref) {
    const entry = s.tabs.get(ref);
    const stale = failure("That tab changed or is unavailable. Use tab_list again.");
    if (!entry || Date.now() >= entry.expires) return stale;
    const tab = await chrome.tabs.get(entry.id);
    // A same-URL reload can retire the reference while Chrome is replying.
    if (s.tabs.get(ref) !== entry || Date.now() >= entry.expires) return stale;
    if (
      !live(s) ||
      !usable(tab) ||
      !workflows.check(originOf(tab.url)) ||
      tab.url !== entry.url ||
      tab.windowId !== entry.window ||
      (owner(tab.id) && owner(tab.id) !== s)
    )
      return stale;
    // Selecting a task target never changes the user's tab or window.
    return bind(s, tab);
  }

  async function group(s, tab) {
    const params = { tabIds: [tab.id] };
    // Chrome otherwise creates a group in the current window, moving
    // the task tab there and firing onDetached during the operation.
    if (s.group !== null) params.groupId = s.group;
    else params.createProperties = { windowId: tab.windowId };
    s.group = await chrome.tabs.group(params);
    if (live(s) && params.createProperties)
      await chrome.tabGroups.update(s.group, { title: "Codex", color: "blue" });
  }

  // A watched tab can raise a leave-page dialog. Chrome holds the navigation
  // or close until it is answered, so report it instead of waiting.
  async function unlessDialog(s, tab, extra, step) {
    const link = s.link, job = { stopped: false };
    if (!link) return step(job);
    const opened = dialogOpened(link);
    link.uses.add("leaving");
    try {
      const running = step(job);
      running.catch(() => {});
      const result = await Promise.race([running, opened.promise.then(() => null)]);
      if (result) return result;
      job.stopped = true;
      if (!live(s)) return failure("Session ended.");
      s.tabId = tab.id;
      s.windowId = tab.windowId;
      s.origin = originOf(tab.url);
      badge(s.tabId, workflows.yolo(s) ? "YOLO" : "ON");
      return success({ ...state(s), ...extra, dialog: link.dialog?.type ?? "beforeunload",
        note: "A page dialog is holding this. Use tab_dialog: accept leaves the page, dismiss stays. Then check tab_list." });
    } finally {
      opened.cancel();
      releaseLink(s, "leaving");
    }
  }

  async function settled(s, id, expected, newlyOpened = false, job) {
    const tracking = () => !job?.stopped && live(s) && owner(id) === s;
    for (let i = 0; i < 100 && tracking(); i++) {
      await sleep(80);
      if (!tracking()) break;
      const tab = await chrome.tabs.get(id);
      if (!tracking() || tab.frozen || tab.incognito || tab.discarded) break;
      // Only a newly created task tab has no previous HTTPS document.
      // Wait out its blank placeholder and any pending navigation. A committed
      // page can be read once its DOM is ready even if subresources are slow.
      if (newlyOpened && (!tab.url || tab.url === "about:blank")) continue;
      if (newlyOpened && tab.status === "loading" && usable(tab) === expected)
        return bind(s, tab);
      if (!tab.pendingUrl && tab.status === "complete") {
        if (!usable(tab) || originOf(tab.url) !== expected) break;
        return bind(s, tab);
      }
    }
    return failure("Navigation may have occurred. Use tab_list to check the destination before continuing.");
  }

  async function manage(s, message) {
    const { op, origin, tab, url } = message;
    await workflows.ready;
    if (workflows.paused) return failure("Access is paused. Resume in the side panel.");
    const allowed = { start: "manual", list: "origin", select: "tab", open: "url", navigate: "url" };
    if (
      Object.keys(message).some((k) => !["op", "id", "type", allowed[op]].includes(k)) ||
      (message.manual !== undefined && message.manual !== false) ||
      (origin !== undefined && (!origin || originOf(origin) !== origin)) ||
      (op === "select" && typeof tab !== "string") ||
      (["navigate", "open"].includes(op) &&
        (typeof url !== "string" ||
          url.length > 4096 ||
          !workflows.check(originOf(url)) ||
          !url.startsWith("https://") ||
          /[\s\\\p{C}]/u.test(url) ||
          !originOf(url)))
    ) {
      return failure("Invalid tab request. Use an HTTPS address or a fresh tab reference.");
    }
    if (!live(s) || !enabled || !(await chrome.permissions.contains(access)) || !live(s))
      return failure("Automatic access is off.");
    if (op === "status") return success(state(s));
    if (op === "list") return list(s, origin);
    if (op === "start" && s.tabId) return success(state(s));
    if (op === "select") {
      // A stale or frozen target must never fall back to the previous page.
      // bind checks ownership again after the Chrome lookup. An unrelated
      // chat awaiting review need not block this selection.
      release(s);
      return select(s, tab);
    }
    // A review in another automatic chat can wait for up to 75 seconds.
    // Navigation stays on our own reserved tab or creates a new inactive one.
    const backgroundNavigation = ["open", "navigate", "back", "forward", "reload"].includes(op);
    if ([manual(), ...chats.values()].some((other) =>
      other && other !== s && other.work && !(backgroundNavigation && other.channel && other.pending)))
      return failure("Another chat is using Chrome. Wait for its action to finish.");
    s.managing = true;
    try {
      // Once a task has a window, opening its first group must not follow
      // the user into another window. An existing group takes precedence.
      const taskWindow = s.groupWindow ?? s.windowId;
      let win;
      if (op === "start" || (op === "open" && taskWindow == null)) {
        win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
        if (!live(s) || win.incognito) return failure("Open a regular Chrome window.");
      }
      if (op === "open") {
        if (s.created.size >= 24) return failure("This chat already has 24 open tabs.");
        const created = await chrome.tabs.create({ url, active: false, windowId: taskWindow ?? win.id });
        if (!live(s)) return failure("Session ended.");
        s.created.add(created.id);
        s.groupWindow = created.windowId;
        release(s);
        await group(s, created);
        return await settled(s, created.id, originOf(url), true);
      }
      if (op === "start") {
        const [active] = await chrome.tabs.query({ active: true, windowId: win.id });
        return bind(s, active);
      }
      const id = s.tabId;
      const target = id && await chrome.tabs.get(id);
      if (
        !live(s) || !target || id !== s.tabId || owner(id) !== s ||
        !workflows.check(s.origin) || target.frozen ||
        usable(target) !== s.origin || target.windowId !== s.windowId
      )
        return failure("Select the intended tab again with tab_list and tab_select.");
      if (op === "group") {
        if (target.groupId !== -1 && target.groupId !== s.group)
          return failure("This tab already belongs to a different group.");
        if (s.groupWindow != null && target.windowId !== s.groupWindow)
          return failure("The Codex group is in another window.");
        if (target.groupId !== s.group) await group(s, target);
        s.groupWindow = target.windowId;
        return success({ ...state(s), grouped: true });
      }
      if (op === "close") {
        if (!s.created.has(id) || target.groupId !== s.group || target.pinned)
          return failure("Only a tab opened in this chat’s Codex group can be closed.");
        const closed = () => success({ ...state(s), closed: true });
        if (!s.link) {
          release(s);
          await chrome.tabs.remove(id);
          return closed();
        }
        s.navigatingId = id;
        return await unlessDialog(s, target, { closed: false }, async (job) => {
          await chrome.tabs.remove(id);
          if (!job.stopped) release(s);
          return closed();
        });
      }
      return await unlessDialog(s, target, { navigated: false }, async (job) => {
        if (op === "back" || op === "forward") {
          if (!s.documentId) return failure("Read the tab before moving in history.");
          const [step] = await chrome.scripting.executeScript({
            target: { tabId: id, documentIds: [s.documentId] },
            world: "ISOLATED",
            func: historyStep,
            args: [s.origin, op === "back" ? -1 : 1],
          });
          if (!step?.result) return failure("No accessible history entry in that direction.");
        } else if (op === "reload") await chrome.tabs.reload(id);
        else if (op === "navigate") await chrome.tabs.update(id, { url });
        else return failure("Unknown tab operation.");
        if (job.stopped) return failure("Held by a page dialog.");
        const expected = url ? originOf(url) : s.origin;
        // Invalidate old document access while retaining ownership of just
        // this tab. A pre-existing tab must never acquire close authority.
        if (s.tabId === id) s.navigatingId = id;
        // Decide before release() forgets which site the frames came from.
        leftSite(s, expected);
        release(s);
        return await settled(s, id, expected, false, job);
      });
    } finally {
      s.navigatingId = null;
      s.managing = false;
      // A failed navigation leaves no selected tab to control.
      if (!s.tabId) unlink(s);
    }
  }

  function forget(id) {
    for (const s of chats.values()) {
      s.created.delete(id);
      s.keep.delete(id);
      s.opened.delete(id);
      if (s.navigatingId === id) s.navigatingId = null;
      const previousGroup = s.group;
      if (Number.isInteger(previousGroup))
        void chrome.tabs
          .query({ groupId: previousGroup })
          .then((tabs) => {
            if (!tabs.length && s.group === previousGroup) s.group = s.groupWindow = null;
          })
          .catch(() => {});
      for (const [ref, entry] of s.tabs) if (entry.id === id) s.tabs.delete(ref);
      if (s.tabId === id) {
        if (s.work && !s.managing && s.answering !== s.work) stop(s, "The tab changed during an operation.");
        else release(s);
      }
    }
    notify();
  }

  return {
    live,
    all,
    owner,
    refresh,
    forget,
    release,
    manage,
    announceOpened,
    noteOpened,
    openedTabs,
    tidy,
    handles: (op) => commands.has(op),
    get browser() {
      return browser;
    },
    get enabled() {
      return enabled;
    },
    get ready() {
      return ready;
    },
  };
}
