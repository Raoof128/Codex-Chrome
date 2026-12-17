// The optional host grant is made only by Chrome's permission UI. A native
// connection starts empty. No tab query or script runs until a chat requests it.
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

export function createAutomatic({ hostName, manual, notify, badge, receive, stop, workflows, cleanup }) {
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
      ? [manual(), ...chats.values()].find((s) => s && (s.tabId === id || s.created?.has(id)))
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
    chrome.permissions.onRemoved.addListener(() => {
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
      ...(workflows.yolo(s) ? { reviewMode: "yolo" } : {}),
      ...(s.tabId ? { origin: s.origin, created: s.created.has(s.tabId) } : {}),
    };
  }

  async function list(s, origin) {
    const tabs = [],
      entries = new Map();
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
      if (tabs.length === 100) break;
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
    return success({ ...state(s), tabs, truncated: tabs.length === 100 });
  }

  function bind(s, tab) {
    if (
      !live(s) ||
      !usable(tab) ||
      !workflows.check(originOf(tab.url)) ||
      tab.frozen ||
      (owner(tab.id) && owner(tab.id) !== s)
    )
      return failure("That tab is unavailable or belongs to another chat. Use tab_list.");
    release(s);
    s.tabId = tab.id;
    s.windowId = tab.windowId;
    s.origin = originOf(tab.url);
    badge(s.tabId, workflows.yolo(s) ? "YOLO" : "ON");
    return success(state(s));
  }

  async function select(s, ref) {
    const entry = s.tabs.get(ref);
    const stale = failure("That tab changed or is unavailable. Use tab_list again.");
    if (!entry || Date.now() >= entry.expires) return stale;
    const tab = await chrome.tabs.get(entry.id);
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

  async function group(s, id) {
    const params = { tabIds: [id] };
    if (s.group !== null) params.groupId = s.group;
    s.group = await chrome.tabs.group(params);
    if (live(s) && !params.groupId)
      await chrome.tabGroups.update(s.group, { title: "Codex", color: "green" });
  }

  async function settled(s, id, expected) {
    for (let i = 0; i < 100 && live(s); i++) {
      await sleep(80);
      if (!live(s)) break;
      const tab = await chrome.tabs.get(id);
      if (tab.frozen || tab.incognito || tab.discarded) break;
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
      (op === "select" && (typeof tab !== "string" || !s.tabs.has(tab))) ||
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
    if (op === "status") return success({ ...state(s), extensionVersion: chrome.runtime.getManifest().version });
    if (op === "list") return list(s, origin);
    if (op === "start" && s.tabId) return success(state(s));
    if ([manual(), ...chats.values()].some((other) => other && other !== s && other.work))
      return failure("Another chat is using Chrome. Wait for its action to finish.");
    s.managing = true;
    try {
      if (op === "select") {
        s.documentId = null;
        return await select(s, tab);
      }
      // Only the initial share and the first new tab use the last window.
      // All subsequent operations use this chat's exact target.
      let win;
      if (op === "start" || (op === "open" && s.groupWindow == null)) {
        win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
        if (!live(s) || win.incognito) return failure("Open a regular Chrome window.");
      }
      if (op === "open") {
        if (s.created.size >= 24) return failure("This chat already has 24 open tabs.");
        const created = await chrome.tabs.create({ url, active: false, windowId: s.groupWindow ?? win.id });
        if (!live(s)) return failure("Session ended.");
        s.created.add(created.id);
        s.groupWindow = created.windowId;
        release(s);
        await group(s, created.id);
        return await settled(s, created.id, originOf(url));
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
        if (target.groupId !== s.group) await group(s, id);
        s.groupWindow = target.windowId;
        return success({ ...state(s), grouped: true });
      }
      if (op === "close") {
        if (!s.created.has(id) || target.groupId !== s.group || target.pinned)
          return failure("Only a tab opened in this chat’s Codex group can be closed.");
        release(s);
        await chrome.tabs.remove(id);
        return success({ ...state(s), closed: true });
      }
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
      const expected = url ? originOf(url) : s.origin;
      release(s);
      return await settled(s, id, expected);
    } finally {
      s.managing = false;
    }
  }

  function forget(id) {
    for (const s of chats.values()) {
      s.created.delete(id);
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
        if (s.work && !s.managing) stop(s, "The tab changed during an operation.");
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
