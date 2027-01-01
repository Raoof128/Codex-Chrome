import { originOf } from "./automatic.mjs";

// Merge bursts of passive UI events. A post-action refresh must be able to
// supersede even a stalled read, without waiting to re-enable the controls.
export function createPanelRefresh(read, render) {
  let current;
  async function refresh() {
    const batch = {};
    current = batch;
    try {
      // A single tab change can trigger several listeners in the same turn.
      await Promise.resolve();
      if (current !== batch) return;
      do {
        batch.again = false;
        let result;
        try {
          result = await read();
        } catch (error) {
          if (current === batch && !batch.again) throw error;
          continue;
        }
        if (current === batch && !batch.again) render(result);
      } while (current === batch && batch.again);
    } finally {
      if (current === batch) current = undefined;
    }
  }
  function update() {
    if (!current) return refresh();
    current.again = true;
  }
  return { refresh, update };
}

export function allowed(origin, policy, managed) {
  if (managed.Enabled === false || !origin || origin !== originOf(origin)) return false;
  return (
    ![policy.block, managed.Block].some((list) => list?.includes(origin)) &&
    [policy.allow, managed.Allow].every((list) => !list?.length || list.includes(origin))
  );
}

export function nextRun(schedule, after = Date.now()) {
  const date = new Date(schedule.start);
  if (!Number.isFinite(date.getTime()) || !["daily", "weekly", "monthly", "yearly"].includes(schedule.repeat))
    throw Error("Invalid schedule.");
  const day = date.getDate(),
    month = date.getMonth(),
    hour = date.getHours(),
    minute = date.getMinutes();
  for (let i = 0; i < 36600 && date.getTime() <= after; i++) {
    if (schedule.repeat === "daily" || schedule.repeat === "weekly") {
      date.setDate(date.getDate() + (schedule.repeat === "daily" ? 1 : 7));
    } else {
      date.setDate(1);
      if (schedule.repeat === "monthly") date.setMonth(date.getMonth() + 1);
      else date.setFullYear(date.getFullYear() + 1, month);
      const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
      date.setDate(Math.min(last, day));
    }
    // A skipped clock hour moves one occurrence forward, not every later one.
    date.setHours(hour, minute);
  }
  if (date.getTime() <= after) throw Error("Schedule expired.");
  return date.getTime();
}

// Record only visible control names from deliberate clicks. Never intercept
// key events, typed text, input values, URLs or authentication flows.
export function recordSteps(start, origin) {
  const previous = globalThis.__codexWorkflow;
  if (previous) {
    clearTimeout(previous.timer);
    document.removeEventListener("click", previous.listener, true);
  }
  delete globalThis.__codexWorkflow;
  if (location.origin !== origin) return [];
  if (!start) return previous?.steps ?? [];
  const steps = [];
  function listener(event) {
    if (
      !event.isTrusted ||
      document.visibilityState !== "visible" ||
      steps.length >= 30 ||
      document.querySelector("input[type=password],input[autocomplete=one-time-code]")
    )
      return;
    const button = event.target.closest("a,button,summary,[role=button]");
    if (!button || button.closest("[contenteditable]") || button.querySelector("input,textarea")) return;
    const name = (button.getAttribute("aria-label") || button.innerText || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100);
    if (name && !/password|token|code|sign in|[0-9]{5}/i.test(name)) steps.push(name);
  }
  const timer = setTimeout(() => {
    document.removeEventListener("click", listener, true);
    delete globalThis.__codexWorkflow;
  }, 120000);
  document.addEventListener("click", listener, true);
  globalThis.__codexWorkflow = { listener, timer, steps };
  return [];
}

export function createWorkflows({ hostName, notify, stopAll, browserId }) {
  let policy = {},
    managed = {},
    policyRevision = 0,
    policyWrites = Promise.resolve(),
    pendingPause = null,
    paused = false,
    running = null,
    recording = null;
  const alarmPrefix = "codex-task-";
  const pendingAlarms = new Map();
  const storage = chrome.storage?.local;
  const local = async (key) => (await storage.get(key))[key];
  const check = (site) => !paused && allowed(site, policy, managed);
  async function loadPolicy() {
    if (!storage) return;
    const revision = ++policyRevision;
    try {
      // Settings storage and managed policy can both change while the calls
      // are in flight. Never restore a stale access mode over a newer pause.
      const [saved, admin] = await Promise.all([local("policy"), chrome.storage.managed.get(null)]);
      if (revision !== policyRevision) return;
      policy = saved ?? {};
      managed = admin;
      paused = pendingPause !== null || Boolean(policy.paused);
    } catch {
      if (revision === policyRevision) paused = true;
    }
  }
  const ready = loadPolicy();

  // Pause and Apply share a storage key. Serialize the entire read/modify/write
  // so each request preserves the other one's most recent changes.
  function updatePolicy(changes) {
    const pauseAtRequest = pendingPause;
    const write = policyWrites.then(async () => {
      const saved = (await local("policy")) ?? {};
      const next = {
        ...saved,
        ...changes,
        paused: changes.paused ?? (pendingPause !== null || Boolean(saved.paused)),
      };
      await storage.set({ policy: next });
      // An older write or its storage event must never lift a newer pause.
      if (pendingPause === pauseAtRequest) pendingPause = null;
      await loadPolicy();
    });
    // Report failures to the caller without blocking subsequent attempts.
    policyWrites = write.catch(() => {});
    return write;
  }

  function alert(message) {
    if (chrome.notifications)
      chrome.notifications
        .create({
          type: "basic",
          iconUrl: "icon128.png",
          title: "Codex Chrome Companion",
          message,
        })
        .catch(() => {});
  }

  async function saveConversation(prompt, answer, thread, id) {
    const history = (await local("history")) ?? [];
    const found = history.find((item) => item.id === id);
    const messages = [...(found?.messages ?? []), { prompt, answer }].slice(-8);
    const chat = { id, thread, messages, date: Date.now() };
    await storage.set({ history: [chat, ...history.filter((item) => item.id !== id)].slice(0, 10) });
  }

  function cancel() {
    if (running) {
      const { port } = running;
      running = null;
      try {
        port.disconnect();
      } catch {}
      notify();
    }
    if (recording) void record(false).catch(() => {});
  }

  async function launch({ prompt, id, image, model, target, scheduled = false }, direct = false, canLaunch) {
    await ready;
    if (model !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(model))
      throw Error("Use a Codex model ID or leave the model blank.");
    if (scheduled && !browserId()) throw Error("Enable automatic access to run schedules.");
    if (
      paused ||
      managed.Enabled === false ||
      typeof prompt !== "string" ||
      !prompt.trim() ||
      prompt.length > 12000
    )
      throw Error("Resume access and enter a prompt.");
    const chat = id && ((await local("history")) ?? []).find((item) => item.id === id);
    if (direct && target !== undefined) {
      // Revalidate after the last storage read. This is a local preflight only.
      // No tab identifier enters the native message or saved conversation.
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (
        !Number.isInteger(target?.tabId) || target.tabId <= 0 || tab?.id !== target.tabId ||
        tab.incognito || tab.pendingUrl || originOf(tab.url) !== target.origin
      ) throw Error("The selected tab changed. Check the intended tab and send again.");
    }
    if (running || paused || managed.Enabled === false || (id && !chat))
      throw Error("Wait for the current task or start a new chat.");
    // The originating tab may have changed during storage or policy reads.
    // Keep this check synchronous and adjacent to the native handoff.
    if (canLaunch && canLaunch() !== true) throw Error("The shared tab changed or sharing ended.");
    const port = chrome.runtime.connectNative(hostName);
    const job = { port, id: chat?.id ?? crypto.randomUUID(), prompt };
    running = job;
    const complete = async (response) => {
      if (running !== job || job.finished) return;
      job.finished = true;
      // Only the native host's explicit, bounded user-facing error can enter
      // history. Never copy disconnect details, raw stderr or other frames.
      const failure = response?.type === "error" && typeof response.error === "string" &&
        response.error.trim() && response.error.length <= 512
        ? response.error
        : "Codex could not finish. Check CLI sign-in and the installed host.";
      const answer = response?.type === "answer" ? response.text : failure;
      try {
        await saveConversation(prompt, answer, response?.thread || chat?.thread, job.id);
        alert(
          response?.type === "answer"
            ? "Task finished. Open the panel to see the result."
            : "Task needs attention.",
        );
      } catch {
        alert("Could not save this conversation.");
      } finally {
        if (running === job) running = null;
        try {
          port.disconnect();
        } catch {}
        notify();
      }
    };
    port.onMessage.addListener(complete);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      void complete(null);
    });
    try {
      port.postMessage({
        type: "panel",
        prompt,
        thread: chat?.thread,
        image,
        model,
        scheduled,
        ...(direct && !scheduled ? { direct: true } : {}),
        browser: browserId() || undefined,
      });
    } catch {
      cancel();
      throw Error("Local host unavailable.");
    }
    notify();
    return { id: job.id };
  }

  async function schedule(item) {
    const name = alarmPrefix + item.id;
    // Creating the same named alarm replaces it in one operation. A separate
    // clear could let a stale callback re-arm after a more recent edit.
    if (item.schedule) await chrome.alarms.create(name, { when: nextRun(item.schedule) });
    else await chrome.alarms.clear(name);
  }
  async function shortcuts() {
    return (await local("shortcuts")) ?? [];
  }
  async function saveShortcuts(item, items) {
    // Retire an in-flight alarm and keep a delayed one from running while
    // storage and Chrome still disagree about this shortcut's schedule.
    const name = alarmPrefix + item.id;
    const token = Symbol();
    pendingAlarms.set(name, token);
    try {
      await storage.set({ shortcuts: items });
      if (pendingAlarms.get(name) === token) await schedule(item);
    } finally {
      if (pendingAlarms.get(name) === token) pendingAlarms.delete(name);
    }
  }
  async function runShortcut(id, scheduled = false, expected, canLaunch) {
    const item = (await shortcuts()).find((x) => x.id === id);
    if (!item || (expected !== undefined && item.prompt !== expected))
      throw Error("Shortcut unavailable or changed.");
    return launch({ prompt: item.prompt, scheduled }, false, canLaunch);
  }
  if (storage) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "managed" || changes.policy) {
        paused = true;
        stopAll();
        void loadPolicy().then(notify);
      }
    });
    chrome.alarms.onAlarm.addListener(async ({ name, scheduledTime }) => {
      if (!name.startsWith(alarmPrefix) || pendingAlarms.has(name)) return;
      const token = Symbol();
      pendingAlarms.set(name, token);
      const current = () => pendingAlarms.get(name) === token;
      try {
        const item = (await shortcuts()).find((item) => alarmPrefix + item.id === name);
        // A delayed event from before an edit still carries the same alarm name.
        if (!current() || !item?.schedule) return;
        if (item.scheduledSince != null && !(scheduledTime > item.scheduledSince)) return;
        await schedule(item);
        if (!current()) return;
        const latest = (await shortcuts()).find((row) => row.id === item.id);
        if (
          !current() || !latest?.schedule || latest.prompt !== item.prompt ||
          latest.schedule.start !== item.schedule.start || latest.schedule.repeat !== item.schedule.repeat ||
          latest.scheduledSince !== item.scheduledSince
        ) return;
        await launch({ prompt: item.prompt, scheduled: true }, false, current);
      } catch {
        if (current()) alert("A scheduled task could not start. Check the side panel.");
      } finally {
        if (current()) pendingAlarms.delete(name);
      }
    });
    chrome.runtime.onStartup.addListener(() => {
      void shortcuts()
        .then((items) => Promise.all(items.map(schedule)))
        .catch(() => alert("Check your schedules."));
    });
  }

  async function record(start) {
    const previous = recording;
    recording = null;
    // Stopping must still reach the pinned document if no window is active.
    const [tab] = start ? await chrome.tabs.query({ active: true, lastFocusedWindow: true }) : [];
    const site = originOf(tab?.url);
    if (start && (!check(site) || tab.incognito || !tab?.id)) throw Error("Choose an allowed HTTPS page.");
    if (!start && !previous) return [];
    const target = start
      ? { tabId: tab.id, frameIds: [0] }
      : { tabId: previous.tabId, documentIds: [previous.doc] };
    const [answer] = await chrome.scripting.executeScript({
      target,
      world: "ISOLATED",
      func: recordSteps,
      args: [start, start ? site : previous.origin],
    });
    if (start) {
      recording = { tabId: tab.id, doc: answer.documentId, origin: site };
      const current = recording;
      setTimeout(() => {
        if (current === recording) {
          recording = null;
          notify();
        }
      }, 120000);
    }
    notify();
    return answer.result;
  }

  async function panel(message) {
    await ready;
    switch (message.action) {
      case "status": {
        const [[tab], saved] = await Promise.all([
          chrome.tabs.query({ active: true, lastFocusedWindow: true }),
          storage.get(["history", "shortcuts"]),
        ]);
        const origin = originOf(tab?.url);
        return {
          tabId: tab?.id,
          origin,
          blocked: !!origin && !allowed(origin, policy, managed),
          disabled: managed.Enabled === false,
          policy,
          paused,
          recording: !!recording,
          running: running && { id: running.id, prompt: running.prompt },
          history: saved.history ?? [],
          shortcuts: saved.shortcuts ?? [],
          managed: managed.Enabled === false || !!(managed.Allow?.length || managed.Block?.length),
        };
      }
      case "send":
        return launch(message, true);
      case "cancel":
        stopAll();
        return {};
      case "record": {
        const origin = recording?.origin;
        return { steps: await record(!recording), origin };
      }
      case "run":
        return runShortcut(message.id);
      case "deleteChat": {
        const history = (await local("history")) ?? [];
        await storage.set({ history: history.filter((item) => item.id !== message.id) });
        break;
      }
      case "delete":
      case "save": {
        const items = await shortcuts();
        const item = items.find((item) => item.id === message.id);
        if (message.action === "delete") {
          if (!item) throw Error();
          await saveShortcuts({ id: item.id }, items.filter((row) => row.id !== item.id));
          break;
        }
        const { name, prompt, schedule: when } = message;
        if (
          !name?.trim() ||
          !prompt?.trim() ||
          name.length > 60 ||
          prompt.length > 12000 ||
          (!item && items.length >= 50)
        )
          throw Error("Enter a shortcut name and prompt. Up to 50 shortcuts.");
        if (when) nextRun(when);
        const updated = { id: item?.id ?? crypto.randomUUID(), name, prompt, schedule: when };
        if (when) updated.scheduledSince = Date.now();
        await saveShortcuts(updated, [updated, ...items.filter((row) => row.id !== updated.id)]);
        break;
      }
      case "pause": {
        if (typeof message.paused !== "boolean") throw Error("Invalid pause state.");
        // Apply only the change the user requested. A half-written rule in an
        // open panel must never prevent an emergency pause or widen access.
        if (message.paused) {
          policyRevision++;
          pendingPause = Symbol();
          paused = true;
          stopAll();
        }
        await updatePolicy({ paused: message.paused });
        break;
      }
      case "policy": {
        const { allow, block, mode, trusted } = message;
        for (const list of [allow, block, trusted]) {
          if (
            !Array.isArray(list) ||
            list.length > 100 ||
            list.some((site) => !site || originOf(site) !== site)
          )
            throw Error("Enter exact HTTPS origins without paths.");
        }
        if (!["manual", "auto", "trusted", "yolo"].includes(mode)) throw Error();
        await updatePolicy({ allow, block, mode, trusted });
        break;
      }
      default:
        throw Error("Unknown panel request.");
    }
    notify();
    return {};
  }
  return {
    panel,
    ready,
    check,
    cancel,
    alert,
    shortcuts,
    runShortcut,
    get paused() {
      return paused;
    },
    get recording() {
      return Boolean(recording);
    },
    // Explicit review in this profile takes precedence over a CLI default.
    yolo: (s) => Boolean(s?.channel && !paused && policy.mode !== "manual" &&
      (policy.mode === "yolo" || s.chromeYolo === true)),
    mode: (site) =>
      policy.mode === "trusted" && policy.trusted?.includes(site)
        ? "trusted"
        : policy.mode === "manual"
          ? "manual"
          : "auto",
  };
}
