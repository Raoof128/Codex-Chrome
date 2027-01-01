import { access } from "./automatic.mjs";
import { createPanelRefresh } from "./workflows.mjs";
import { activityLabels, el, glyph, label, signal, taskList } from "./ui.mjs";

const node = (tag, text, className) => {
  const child = document.createElement(tag);
  if (text !== undefined) child.textContent = text;
  if (className) child.className = className;
  return child;
};
const notice = (text, kind = "info") => {
  el("notice").dataset.kind = kind;
  el("notice").textContent = text;
  el("noticeBar").hidden = !text;
};
let state,
  conversation,
  edit,
  dirty = false,
  sending = false;
let readingThread,
  messagesKey,
  historyKey,
  savedKey,
  attachmentUrl,
  editing = false;
function handle(task) {
  return (...args) =>
    Promise.resolve()
      .then(() => task(...args))
      .catch((error) => notice(error.message || "Check the connection and try again.", "error"));
}
async function request(action, args = {}) {
  const reply = await chrome.runtime.sendMessage({ action, ...args });
  if (!reply?.ok) throw Error(reply?.error || "Companion is unavailable. Check the extension in Chrome.");
  return reply.data;
}
// Cursor and glow default to on. Page scripts stay off unless saved on.
const preferences = {
  showCursor: { action: "cursor", name: "Agent cursor", fallback: true },
  showHud: { action: "hud", name: "Screen glow and task status", fallback: true },
  allowScripts: { action: "scripts", name: "Page scripts", fallback: false },
};
const saving = new Set();
const isOn = (field) => state?.[field] ?? preferences[field].fallback;
function view(name) {
  el("scriptsConfirm").hidden = true;
  for (const button of document.querySelectorAll("nav button")) {
    const active = name === button.dataset.view;
    button.setAttribute("aria-pressed", String(active));
    el(button.dataset.view).hidden = !active;
  }
  notice("");
  if (name === "chat" && state) renderChat();
}
for (const button of document.querySelectorAll("nav button"))
  button.onclick = () => view(button.dataset.view);
el("dismiss").onclick = () => notice("");
el("setup").onclick = () => {
  view("access");
  el(state?.paused ? "pause" : "toggle").focus();
};
function button(icon, text, task, hint, cls = "quiet") {
  const control = node("button");
  control.type = "button";
  control.className = text ? cls : cls + " icon";
  label(control, text, icon);
  if (hint) {
    control.setAttribute("aria-label", hint);
    control.title = hint;
  }
  control.onclick = handle(task);
  return control;
}
function editItem(item = {}) {
  view("library");
  editing = true;
  edit = item.id;
  el("editor").hidden = false;
  el("create").hidden = true;
  el("heading").textContent = edit ? "Edit shortcut" : "New shortcut";
  el("name").value = item.name || "";
  el("instructions").value = item.prompt || "";
  el("repeat").value = item.schedule?.repeat || "";
  el("start").value = item.schedule?.start || "";
  el("repeat").onchange();
  el("reset").textContent = state?.shortcuts.length ? "Cancel" : "Clear";
  el("heading").scrollIntoView({ block: "start" });
  el("name").focus({ preventScroll: true });
}
const suggestions = {
  "mail.google.com": ["Review promotions", "List promotions for review. Do not delete or send anything."],
  "drive.google.com": [
    "Find duplicate files",
    "Identify possible duplicates and suggest a folder plan before moving files.",
  ],
  "calendar.google.com": ["Plan tomorrow", "Summarize tomorrow’s events and flag missing meeting details."],
  "docs.google.com": ["Review this document", "Review this document and propose edits before applying them."],
  "github.com": [
    "Review changes and checks",
    "Summarize the visible changes and checks on this pull request.",
  ],
  "app.slack.com": ["Summarize this conversation", "Summarize this conversation and list open questions."],
  "www.salesforce.com": ["Draft a call summary", "Prepare a draft activity log from the visible call notes."],
};
// Format common assistant text without interpreting HTML, links, or embedded
// content. Even a response quoting an untrusted site remains inert.
function renderAnswer(answer) {
  const body = node("article", undefined, "answer");
  body.dir = "auto";
  const blocks = answer.split("```");
  for (const [index, chunk] of blocks.entries()) {
    if (index % 2) {
      body.append(node("pre", chunk.replace(/^[\w-]*\n/, "").trimEnd()));
      continue;
    }
    const parts = chunk.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|^#{1,4} .+$)/gm);
    for (const part of parts) {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4)
        body.append(node("strong", part.slice(2, -2)));
      else if (part.startsWith("`") && part.endsWith("`") && part.length > 2)
        body.append(node("code", part.slice(1, -1)));
      else if (/^#{1,4} /.test(part)) body.append(node("strong", part.replace(/^#+ /, "")));
      else body.append(part);
    }
  }
  return body;
}
function renderThread() {
  const running = state.running;
  if (conversation === undefined) conversation = running?.id || "";
  const current = state.history.find((chat) => chat.id === conversation);
  const active = running?.id === conversation;
  const recent = state.history.map((chat) => [chat.id, chat.messages[0].prompt.slice(0, 55)]);
  const listKey = JSON.stringify(recent);
  if (listKey !== historyKey) {
    historyKey = listKey;
    el("history").replaceChildren(
      new Option("New chat", ""),
      ...recent.map(([id, title]) => new Option(title, id)),
    );
  }
  el("recent").hidden = !recent.length;
  el("history").value = current?.id || "";
  el("history").disabled = !!running;
  el("newChat").disabled = !!running;
  el("remove").hidden = !current;
  el("remove").disabled = !!running;
  const key = JSON.stringify([conversation, current?.messages, running?.id, running?.prompt]);
  if (key === messagesKey || el("chat").hidden) return;
  messagesKey = key;
  const pane = el("messages");
  const follow =
    readingThread !== conversation || pane.scrollHeight - pane.scrollTop - pane.clientHeight < 60;
  const position = pane.scrollTop;
  const fragment = document.createDocumentFragment();
  function user(prompt) {
    const entry = node("article", prompt, "user");
    entry.dir = "auto";
    entry.setAttribute("aria-label", "You");
    fragment.append(entry);
  }
  el("welcome").hidden = !!(current || running);
  for (const message of current?.messages ?? []) {
    user(message.prompt);
    const author = node("div", "Codex", "author row");
    const logo = node("img");
    logo.alt = "";
    logo.src = "icon32.png";
    author.prepend(logo);
    fragment.append(author, renderAnswer(message.answer));
  }
  if (running) {
    if (active || !current) user(running.prompt);
    fragment.append(
      node("p", active ? "Codex is working…" : "A task is running in another chat.", "pending"),
    );
  }
  el("thread").replaceChildren(fragment);
  readingThread = conversation;
  pane.scrollTop = follow && el("welcome").hidden ? pane.scrollHeight : position;
}
function canSend() {
  el("send").disabled = !!(
    sending ||
    !state ||
    state.running ||
    state.paused ||
    state.disabled ||
    !el("prompt").value.trim()
  );
}
function renderChat() {
  const site = state.origin?.slice(8);
  el("site").textContent = site || "Select an HTTPS tab";
  el("site").title = state.origin || "Choose a regular HTTPS tab in Chrome";
  const status = state.paused
    ? "Resume"
    : state.disabled
      ? "Managed"
      : state.blocked
        ? "Site blocked"
        : state.automatic
          ? ""
          : "Set up access";
  el("setup").textContent = status;
  el("setup").hidden = !status;
  el("suggestion").querySelector("span").textContent = suggestions[site]?.[0] || "Summarize this page";
  el("intro").textContent = state.paused
    ? "Resume access to continue."
    : state.blocked
      ? "This site is blocked by your access settings."
      : "Pick a starting point or write your own prompt.";
  renderThread();
  canSend();
  label(el("record"), state.recording ? "Finish" : "Record steps", state.recording ? "stop" : "record");
  el("record").setAttribute("aria-pressed", String(!!state.recording));
  el("record").title = state.recording
    ? "Finish recording on the original page"
    : "Record clicked labels on this page for up to two minutes";
  el("record").disabled = !state.recording && !!(state.paused || state.disabled || state.blocked || !site);
}
function renderLibrary() {
  const { shortcuts } = state;
  const populated = !!shortcuts.length;
  el("emptyLibrary").hidden = populated;
  el("create").hidden = !populated || editing;
  el("editor").hidden = populated && !editing;
  const key = JSON.stringify([shortcuts, !!state.running, state.paused, state.disabled]);
  if (key === savedKey) return;
  savedKey = key;
  const fragment = document.createDocumentFragment();
  for (const item of shortcuts) {
    const row = node("article"),
      description = node("div"),
      actions = node("div", undefined, "row");
    const when = item.schedule;
    const date = when && new Date(when.start);
    const timing = node(
      "small",
      when
        ? when.repeat[0].toUpperCase() +
            when.repeat.slice(1) +
            " · " +
            date.toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })
        : "Run manually",
    );
    if (when) timing.prepend(glyph("time"));
    const title = node("strong", item.name);
    title.dir = "auto";
    description.append(title, timing);
    const run = button(
      "play",
      "Run",
      async () => {
        conversation = (await request("run", { id: item.id })).id;
        view("chat");
        await refresh();
      },
      "Run " + item.name,
      "run",
    );
    run.disabled = !!(state.running || state.paused || state.disabled);
    actions.append(
      run,
      button("edit", "", () => editItem(item), "Edit " + item.name),
      button(
        "trash",
        "",
        async () => {
          if (!confirm("Delete this shortcut and its schedule?")) return;
          await request("delete", { id: item.id });
          if (edit === item.id) resetEditor();
          await refresh();
          notice("Shortcut removed.");
        },
        "Delete " + item.name,
        "quiet danger",
      ),
    );
    row.append(description, actions);
    fragment.append(row);
  }
  el("items").replaceChildren(fragment);
}
// Keep page content, typed values and tab names out of the live region.
function renderActivity(action) {
  const row = el("activity");
  const text = activityLabels.get(action) || "";
  el("reviewHint").hidden = !state.reviewing || action === "review";
  if (el("activityLabel").textContent === text) return;
  row.hidden = !text;
  row.dataset.action = text ? action : "";
  el("activityLabel").textContent = text;
}
function modeHelp() {
  const mode = el("mode").value;
  el("trustedField").hidden = mode !== "trusted";
  el("modeHelp").textContent = {
    manual: "Review clicks and text changes in the toolbar. Page reads and navigation remain available.",
    auto: "Simple same-site links can open directly. Review other clicks and text changes in the toolbar.",
    yolo: "All automatic chats in this profile can click, submit forms, make purchases and capture visible content without review. Limit sites below. This stays on until you change it.",
    trusted:
      "Listed sites can accept text, selections and disclosure clicks without review. Changes may autosave. YOLO skips reviews on all allowed sites.",
  }[mode];
}
function renderAccess() {
  el("toggle").textContent = state.automatic ? "Turn off automatic access" : "Enable automatic access";
  el("toggle").classList.toggle("primary", !state.automatic);
  el("toggle").disabled = state.disabled && !state.automatic;
  el("scope").textContent = state.automatic
    ? "Codex can use existing and new HTTPS tabs when requested, including signed-in pages."
    : "Allow Codex to connect to existing and new HTTPS tabs, including signed-in sites. Chrome will ask once.";
  el("browserId").hidden = !state.browser;
  el("browserId").textContent = state.browser ? "Browser ID  " + state.browser : "";
  label(el("pause"), state.paused ? "Resume access" : "Pause and stop all", state.paused ? "play" : "pause");
  el("pause").disabled = !!state.disabled;
  el("admin").textContent = state.disabled
    ? "Access is disabled by your organization."
    : state.managed
      ? "Your organization also manages access."
      : "";
  for (const field of Object.keys(preferences)) {
    if (saving.has(field)) continue;
    el(field).checked = isOn(field);
    el(field).disabled = false;
  }
  if (isOn("allowScripts")) el("scriptsConfirm").hidden = true;
  const override = state.online && state.yoloActive && state.policy.mode !== "yolo";
  const savedMode = [...el("mode").options].find((option) => option.value === (state.policy.mode || "auto"));
  el("taskMode").hidden = !override || !savedMode;
  el("taskMode").textContent = override && savedMode
    ? `A task is using YOLO without review. Your saved mode is still ${savedMode.textContent}.`
    : "";
  if (!dirty) {
    el("mode").value = state.policy.mode || "auto";
    for (const key of ["allow", "block", "trusted"]) el(key).value = (state.policy[key] || []).join("\n");
    modeHelp();
  }
  el("unsaved").hidden = !dirty;
  label(el("alerts"), state.alerts ? "Turn off notifications" : "Enable notifications", "bell");
}
async function readStatus() {
  const [next, alerts] = await Promise.all([
    request("status"),
    chrome.permissions.contains({ permissions: ["notifications"] }).catch(() => false),
  ]);
  return { ...next, alerts };
}
function renderStatus(next) {
  state = next;
  const yolo = state.online && (state.policy.mode === "yolo" || state.yoloActive);
  const [status, tone] = state.disabled
    ? ["Disabled", "error"]
    : state.paused
      ? ["Paused", "paused"]
      : state.reviewing
        ? ["Review", "pending"]
        : state.recording
          ? ["Recording", "pending"]
          : yolo
            ? ["YOLO", "pending"]
            : state.running
              ? ["Working", "working"]
              : state.online
                ? ["Connected", "ready"]
                : state.automatic
                  ? ["Connecting", "pending"]
                  : ["Manual", "idle"];
  signal(el("status"), status, tone);
  el("status").title = state.reviewing
    ? "Review the pending action in the Codex Shared Tab toolbar popup."
    : yolo
      ? state.policy.mode === "yolo"
        ? "Automatic actions run without review in this profile."
        : "An active task can run actions without review. Your profile settings are unchanged."
      : state.online ? "Automatic connection ready" : "Use the toolbar for manual sharing";
  renderActivity(state.activity);
  taskList(el("tasksArea"), state.tasks ?? [], taskAction, el("stop"));
  renderChat();
  renderLibrary();
  renderAccess();
}
const { refresh, update: updateStatus } = createPanelRefresh(readStatus, renderStatus);
const update = handle(updateStatus);
el("history").onchange = () => {
  conversation = el("history").value;
  renderThread();
};
el("newChat").onclick = () => {
  conversation = "";
  renderThread();
  el("prompt").focus();
};
el("remove").onclick = handle(async () => {
  if (
    !conversation ||
    !confirm("Forget this conversation in the panel? The Codex CLI keeps its own history.")
  )
    return;
  await request("deleteChat", { id: conversation });
  conversation = "";
  await refresh();
  el("prompt").focus();
  notice("Removed from this panel. Codex session history is separate.");
});
function usePrompt(text, replace = false) {
  const prompt = el("prompt");
  const previous = replace ? "" : prompt.value;
  const value = (previous ? previous + "\n" : "") + text;
  if (value.length > prompt.maxLength) {
    notice("Shorten the prompt to 12,000 characters.", "error");
    return;
  }
  prompt.value = value;
  el("matches").replaceChildren();
  prompt.focus();
  canSend();
}
for (const idea of el("ideas").children) idea.append(glyph("use"));
el("suggestion").onclick = () =>
  usePrompt(
    suggestions[state?.origin?.slice(8)]?.[1] || "Summarize this page and highlight any open questions.",
  );
el("compare").onclick = () =>
  usePrompt("Compare the pages in my Codex tab group. Show the key differences in a table.");
el("tasks").onclick = () =>
  usePrompt("List the action items on this page. Include an owner and deadline only when they’re shown.");
el("prompt").oninput = () => {
  canSend();
  const value = el("prompt").value;
  const matches = value.startsWith("/")
    ? (state?.shortcuts || []).filter((item) =>
        item.name.toLowerCase().startsWith(value.slice(1).toLowerCase()),
      )
    : [];
  el("matches").replaceChildren(
    ...matches.map((item) => button("flash", item.name, () => usePrompt(item.prompt, true))),
  );
};
el("prompt").onkeydown = (event) => {
  if (event.isComposing) return;
  if (event.key === "Escape") el("matches").replaceChildren();
  if (event.key === "ArrowUp" && el("matches").firstElementChild) {
    event.preventDefault();
    el("matches").firstElementChild.focus();
  }
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    el("send").click();
  }
};
el("matches").onkeydown = (event) => {
  if (event.key === "Escape") {
    el("matches").replaceChildren();
    el("prompt").focus();
  }
};
function modelOptions(open) {
  el("options").hidden = !open;
  el("modelButton").setAttribute("aria-expanded", String(open));
  el(open ? "model" : "prompt").focus();
}
el("modelButton").append(glyph("down"), glyph("sliders"));
el("modelButton").onclick = () => modelOptions(el("options").hidden);
el("closeOptions").onclick = () => modelOptions(false);
el("model").oninput = () => {
  const token = el("model").value.trim();
  el("modelButton").querySelector("span").textContent = token || "Model";
  el("modelButton").title = token || "Use CLI default";
};
el("model").onkeydown = (event) => {
  if (event.key === "Escape" || event.key === "Enter") modelOptions(false);
};
async function picture(file) {
  if (!file) return;
  if (file.size > 10000000 || !["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw Error("Choose a PNG, JPEG or WebP up to 10 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    for (const max of [1200, 900, 600, 360]) {
      const scale = Math.min(1, max / bitmap.width, max / bitmap.height);
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const image = canvas.toDataURL("image/jpeg", 0.7).split(",")[1];
      if (image.length <= 96000) return image;
    }
    throw Error("Choose a smaller image.");
  } finally {
    bitmap.close();
  }
}
function clearImage() {
  if (attachmentUrl) URL.revokeObjectURL(attachmentUrl);
  attachmentUrl = null;
  el("thumb").removeAttribute("src");
  el("filename").textContent = "";
  el("file").hidden = true;
  el("image").value = "";
}
el("attach").onclick = () => el("image").click();
el("clearImage").onclick = () => {
  clearImage();
  el("attach").focus();
};
el("image").onchange = () => {
  const file = el("image").files[0];
  if (!file) return clearImage();
  if (file.size > 10000000 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    clearImage();
    notice("Choose a PNG, JPEG or WebP up to 10 MB.", "error");
    return;
  }
  if (attachmentUrl) URL.revokeObjectURL(attachmentUrl);
  attachmentUrl = URL.createObjectURL(file);
  el("thumb").src = attachmentUrl;
  el("filename").textContent = file.name;
  el("file").hidden = false;
  notice("");
};
el("send").onclick = handle(async () => {
  if (sending || el("send").disabled) return;
  const prompt = el("prompt").value;
  const file = el("image").files[0];
  const model = el("model").value.trim() || undefined;
  const id = conversation || undefined;
  // Capture what was shown at Send. Image conversion can outlive a tab switch.
  const target = state.tabId === undefined ? undefined : { tabId: state.tabId, origin: state.origin };
  sending = true;
  canSend();
  try {
    const image = await picture(file);
    const job = await request("send", { prompt, id, image, model, target });
    conversation = job.id;
    if (el("prompt").value === prompt) el("prompt").value = "";
    if (el("image").files[0] === file) clearImage();
    el("matches").replaceChildren();
    el("options").hidden = true;
    el("modelButton").setAttribute("aria-expanded", "false");
    notice("");
    await refresh();
  } finally {
    sending = false;
    canSend();
  }
});
el("record").onclick = handle(async () => {
  const finishing = state.recording;
  const { steps, origin } = await request("record");
  if (steps.length) {
    editItem({
      prompt:
        "Follow these recorded steps on " +
        origin +
        ". Check each target first.\n" +
        steps.map((step, index) => index + 1 + ". Click " + JSON.stringify(step)).join("\n"),
    });
    notice("Check the recorded labels before you save.");
  } else
    notice(
      finishing
        ? "Recording ended. No eligible clicks were recorded."
        : "Recording click labels for up to two minutes. Finish on this page before navigating.",
      "warning",
    );
  await refresh();
});
el("stop").onclick = handle(async () => {
  await request("cancel");
  await refresh();
  notice("Sessions stopped.");
});
el("repeat").onchange = () => {
  const manual = !el("repeat").value;
  el("timing").hidden = el("start").hidden = manual;
  el("start").required = !manual;
  el("start").disabled = manual;
};
function resetEditor() {
  edit = undefined;
  editing = false;
  el("editor").reset();
  el("repeat").onchange();
  el("heading").textContent = "New shortcut";
  el("reset").textContent = "Clear";
  renderLibrary();
}
el("create").onclick = () => editItem();
el("reset").onclick = () => {
  resetEditor();
  el(el("create").hidden ? "name" : "create").focus();
};
el("editor").onsubmit = (event) => {
  event.preventDefault();
  const repeat = el("repeat").value;
  const submit = el("editor").querySelector(".primary");
  if (submit.disabled) return;
  submit.disabled = true;
  handle(async () => {
    try {
      await request("save", {
        id: edit,
        name: el("name").value.trim(),
        prompt: el("instructions").value,
        schedule: repeat ? { repeat, start: el("start").value } : null,
      });
      resetEditor();
      await refresh();
      el("library").scrollTop = 0;
      el("create").focus();
      notice(
        repeat && !state.automatic ? "Saved. Enable automatic access for scheduled runs." : "Shortcut saved.",
      );
    } finally {
      submit.disabled = false;
    }
  })();
};
async function changeGrant(button, permission, granted) {
  // Chrome needs this call during the original button gesture.
  button.disabled = true;
  try {
    const ok = await (granted
      ? chrome.permissions.remove(permission)
      : chrome.permissions.request(permission));
    await refresh();
    if (!ok) notice("Chrome kept your previous permission settings.", "warning");
    else
      notice(
        button === el("toggle")
          ? granted
            ? "Automatic access turned off."
            : "Automatic access enabled."
          : granted
            ? "Notifications turned off."
            : "Notifications enabled.",
      );
  } catch {
    notice("Check the extension’s permissions in Chrome.", "error");
  } finally {
    button.disabled = false;
  }
}
el("toggle").onclick = () => state && changeGrant(el("toggle"), access, state.automatic);
el("alerts").onclick = () => state && changeGrant(el("alerts"), { permissions: ["notifications"] }, state.alerts);
async function savePreference(field, enabled) {
  const { action, name } = preferences[field];
  const input = el(field);
  if (!state || saving.has(field)) return;
  const focused = document.activeElement === input;
  saving.add(field);
  input.disabled = true;
  try {
    const reply = await request(action, { enabled });
    if (typeof reply[field] !== "boolean") throw Error("Couldn’t save the setting.");
    state[field] = reply[field];
    // Supersede earlier status reads that could otherwise undo the new value.
    await refresh();
  } catch (error) {
    throw Error(`${error.message} ${name} is still ${isOn(field) ? "on" : "off"}.`);
  } finally {
    input.checked = isOn(field);
    input.disabled = false;
    saving.delete(field);
    if (focused && document.activeElement === document.body) input.focus({ preventScroll: true });
  }
}
for (const field of ["showCursor", "showHud"])
  el(field).onchange = handle(() => savePreference(field, el(field).checked));
function confirmScripts(open) {
  el("scriptsConfirm").hidden = !open;
  // Start on the safe choice, so a repeated key press cannot turn scripts on.
  if (open) el("scriptsCancel").focus();
}
el("allowScripts").onchange = handle(() => {
  const input = el("allowScripts");
  if (input.checked) {
    input.checked = false;
    confirmScripts(true);
    return;
  }
  confirmScripts(false);
  return savePreference("allowScripts", false);
});
el("scriptsCancel").onclick = () => {
  confirmScripts(false);
  el("allowScripts").focus();
};
el("scriptsConfirm").onkeydown = (event) => {
  if (event.key === "Escape") el("scriptsCancel").click();
};
el("scriptsOn").onclick = handle(() => {
  confirmScripts(false);
  el("allowScripts").focus();
  return savePreference("allowScripts", true);
});
const taskAction = handle(async (action, task) => {
  await request(action, { task });
  await refresh();
  if (action === "stopTask") notice("Task stopped.");
});
el("mode").onchange = modeHelp;
el("settings").oninput = (event) => {
  dirty = true;
  el("unsaved").hidden = false;
  event.target.removeAttribute("aria-invalid");
};
el("settings").onsubmit = (event) => {
  event.preventDefault();
  handle(async () => {
    const policies = {};
    for (const key of ["allow", "block", "trusted"]) {
      const field = el(key);
      const sites = [...new Set(field.value.split(/\s+/).filter(Boolean))];
      if (
        sites.length > 100 ||
        sites.some((site) => {
          try {
            return !site.startsWith("https://") || new URL(site).origin !== site;
          } catch {
            return true;
          }
        })
      ) {
        if (key === "trusted") el("trustedField").hidden = false;
        field.setAttribute("aria-invalid", "true");
        field.focus();
        throw Error(
          "Enter up to 100 exact HTTPS origins, such as https://example.com. Remove paths and trailing slashes.",
        );
      }
      policies[key] = sites;
    }
    await request("policy", { ...policies, mode: el("mode").value, paused: state.paused });
    dirty = false;
    await refresh();
    notice("Access settings updated.");
  })();
};
// Pausing must work even with an invalid or unsaved rule in the form.
el("pause").onclick = handle(async () => {
  const paused = !state.paused;
  await request("pause", { paused });
  await refresh();
  notice(paused ? "Access paused. Current sessions stopped." : "Access resumed.");
});
el("report").onclick = () => {
  if (!state) return;
  el("reportText").hidden = false;
  el("reportText").value = JSON.stringify(
    {
      version: state.version ?? "unknown",
      automatic: state.automatic,
      connected: state.online,
      paused: state.paused,
      managed: state.managed,
    },
    null,
    2,
  );
  el("reportText").focus();
  el("reportText").select();
};
chrome.runtime.onMessage.addListener((message) => {
  if (message.event === "shared-tab-updated") update();
});
chrome.tabs.onActivated.addListener(update);
chrome.tabs.onUpdated.addListener((id, changes, tab) => {
  if (tab.active && (changes.url || changes.status === "complete")) update();
});
chrome.windows.onFocusChanged.addListener(update);
chrome.permissions.onAdded.addListener(update);
chrome.permissions.onRemoved.addListener(update);
update();
