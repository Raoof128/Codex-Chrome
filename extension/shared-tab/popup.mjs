import { access } from "./automatic.mjs";
import { el, signal } from "./ui.mjs";
let displayed,
  revision = 0,
  timer;
function message(text, kind = "info") {
  el("message").dataset.kind = kind;
  if (el("message").textContent !== text) el("message").textContent = text;
}
function detail(title, content) {
  if (content == null || content === "") return;
  const key = document.createElement("dt"),
    value = document.createElement("dd");
  key.textContent = title;
  value.textContent = content;
  value.dir = "auto";
  el("details").append(key, value);
  return value;
}
const actionNames = {
  fill: "Fill a field",
  screenshot: "Capture the visible tab",
  upload: "Attach a file",
  download: "Save a file",
  gif: "Screen recording",
  javascript: "Inspect the page",
  computer: "Interact with a control",
  resize: "Resize the window",
  shortcut_run: "Run a shortcut",
  select_option: "Choose an option",
};
function review(pending) {
  clearInterval(timer);
  // An OS picker can outlive the request that opened it. A new input keeps
  // the previous selection from being delivered to a later upload.
  const picker = el("attachment").cloneNode(false);
  el("attachment").replaceWith(picker);
  picker.hidden = pending?.op !== "upload";
  const immediate = !picker.hidden && displayed?.yolo === true;
  el("allow").hidden = immediate;
  el("deny").textContent = immediate ? "Cancel" : "Deny";
  if (immediate) {
    picker.addEventListener("change", () => {
      if (picker.files.length && displayed?.pending?.token === pending.token)
        void decide(true);
    });
  }
  el("details").replaceChildren();
  el("details").scrollTop = 0;
  el("remaining").hidden = true;
  el("allow").disabled = el("deny").disabled = false;
  if (!pending) return;
  detail(
    "Action",
    actionNames[pending.op] || (pending.kind === "link" ? "Follow a link" : "Click a control"),
  );
  if (immediate) detail("YOLO", "Choosing a file attaches it immediately.");
  if (pending.op === "upload") {
    picker.accept = pending.accept || "";
    const limit = pending.fileProbe instanceof Blob ? "10 GiB" : "10 MiB";
    detail("File", (pending.imagesOnly ? "One image" : "One document, image or video") + " up to " + limit);
  }
  detail("Target", pending.label);
  detail("Option", pending.option);
  detail("Context", pending.context);
  detail("Destination", pending.destination);
  if (pending.op === "fill") {
    const text = pending.text;
    if (typeof text !== "string") throw Error("Missing draft");
    detail(
      "Text to enter (" + text.length.toLocaleString() + " UTF-16 units)",
      text || "Clear the field",
    ).className = "fill-preview";
  }
  if (Number.isFinite(pending.expiresAt)) {
    el("remaining").hidden = false;
    const tick = () => {
      const left = Math.ceil((pending.expiresAt - Date.now()) / 1000);
      el("remaining").textContent = left > 0 ? left + "s" : "Expired";
      if (left <= 0) {
        el("allow").disabled = true;
        clearInterval(timer);
      }
    };
    timer = setInterval(tick, 500);
    tick();
  }
}
function offers(codes) {
  const target = el("offers");
  if (target.dataset.codes === codes.join()) return;
  target.dataset.codes = codes.join();
  target.replaceChildren(
    ...codes.map((code) => {
      const button = document.createElement("button"),
        digits = document.createElement("strong");
      button.type = "button";
      button.dataset.code = code;
      digits.textContent = code;
      button.append("Share with chat ", digits);
      button.onclick = () => share(code);
      return button;
    }),
  );
}
async function refresh() {
  const at = ++revision;
  try {
    const state = await chrome.runtime.sendMessage({ ui: "status" });
    if (at !== revision) return;
    if (!state?.ok) throw Error();
    const changed = state.pending?.token !== displayed?.pending?.token;
    const { pending, origin, automatic, paused } = state;
    displayed = state;
    el("panel").disabled = !Number.isInteger(state.windowId);
    el("body").hidden = !!pending;
    el("access").hidden = !!pending;
    el("review").hidden = !pending;
    el("detach").hidden = !state.debugging;
    signal(
      el("host"),
      state.hostReady ? "Local companion connected" : "Reconnecting to companion…",
      state.hostReady ? "ready" : "pending",
    );
    document.querySelector("h1").textContent = state.shared ? "Sharing this tab" : "Codex Shared Tab";
    el("origin").textContent = origin || "Select a regular HTTPS tab to share.";
    el("origin").tabIndex = el("origin").scrollHeight > el("origin").clientHeight ? 0 : -1;
    if (paused) message("Access is paused. Resume in the Codex panel.", "warning");
    else if (pending) message("");
    else if (state.recording) message("Recording a short GIF. Stop all sessions to discard it.", "warning");
    else if (state.debugging) message("Debugger attached to this tab.", "warning");
    else if (state.connecting) message("Connecting to Codex…");
    else if (state.yolo) message("YOLO is on. Actions run without review.", "warning");
    else if (state.shared) message("Codex can work on this tab.");
    else if (state.reviewElsewhere) message("Select the task tab to review a pending action.", "warning");
    else if (state.chats)
      message(state.chats + " automatic session" + (state.chats === 1 ? "" : "s") + " connected.");
    else if (state.elsewhere) message("Return to the tab you shared to continue.");
    else message(state.notice || (state.offers.length ? "Choose the code shown in your Codex chat." : ""));
    el("access-title").querySelector("span").textContent = !automatic
      ? "Automatic connection"
      : state.online
        ? "Automatic connection is on"
        : "Reconnecting to Chrome…";
    el("access-info").textContent = automatic
      ? "Codex works in the background on requested HTTPS tabs. You can switch tabs while it works."
      : "Connect existing and new HTTPS tabs on request, including signed-in sites. Review sensitive actions in the toolbar.";
    el("toggle").textContent = automatic ? "Turn off automatic access" : "Enable automatic access";
    el("toggle").classList.toggle("granted", !!automatic);
    const hasOffers = !!state.offers.length;
    el("body").classList.toggle("has-offers", hasOffers);
    // Keyboard traversal follows the same order as the visible controls.
    if (hasOffers && el("body").firstElementChild !== el("pair")) el("body").prepend(el("pair"));
    if (!hasOffers && el("body").firstElementChild === el("pair")) el("body").append(el("pair"));
    el("pair").hidden = !!(
      paused ||
      !origin ||
      state.shared ||
      state.connecting ||
      (state.elsewhere && !state.chats) ||
      (automatic && !state.offers.length)
    );
    el("stop").querySelector("span").textContent = state.chats ? "Stop all sessions" : "Stop sharing";
    el("stop").hidden = !(state.shared || state.connecting || state.elsewhere || state.chats);
    offers(state.offers);
    if (state.shared || state.connecting) el("code").value = "";
    // Do not reset scroll or a chosen file on unrelated status updates.
    if (changed) review(pending);
  } catch {
    if (at !== revision) return;
    displayed = null;
    review(null);
    for (const id of ["body", "review", "stop", "detach"]) el(id).hidden = true;
    message("Tab controls are unavailable. Reopen this popup.", "error");
  }
}
async function submit(ui, extra = {}) {
  if (!displayed) return;
  const { tabId, origin } = displayed;
  try {
    const result = await chrome.runtime.sendMessage({ ui, tabId, origin, ...extra });
    await refresh();
    if (!result?.ok) message(result?.error || "The action could not be completed.", "error");
  } catch {
    el("message").textContent = "Codex disconnected. Reopen this popup.";
  }
}

el("toggle").addEventListener("click", async () => {
  if (!displayed) return;
  el("toggle").disabled = true;
  try {
    // Chrome requires the permission request to run directly in a user gesture.
    const ok = displayed.automatic
      ? await chrome.permissions.remove(access)
      : await chrome.permissions.request(access);
    await submit("access");
    if (!ok) el("message").textContent = "Chrome kept the previous access setting.";
  } catch {
    await refresh();
    el("message").textContent = "Check Chrome’s site permissions and try again.";
  } finally {
    el("toggle").disabled = false;
  }
});

el("pair").addEventListener("submit", (event) => {
  event.preventDefault();
  share(el("code").value);
});
function share(code) {
  void submit("share", { code, follow: el("follow").checked, keepPaired: el("keep").checked });
}
el("stop").addEventListener("click", () => void submit("stop"));
el("detach").addEventListener("click", () => void submit("detach"));
el("panel").onclick = () => {
  chrome.sidePanel
    .open({ windowId: displayed.windowId })
    .then(() => window.close())
    .catch(() => {
      el("message").textContent = "Cannot open the panel in this window.";
    });
};
el("allow").addEventListener("click", () => void decide(true));
el("deny").addEventListener("click", () => void decide(false));
async function decide(allow) {
  const pending = displayed?.pending;
  if (!pending || el(allow ? "allow" : "deny").disabled || Date.now() >= pending.expiresAt) return;
  el("allow").disabled = el("deny").disabled = true;
  let file;
  try {
    if (
      allow &&
      pending.needsDownload &&
      !(await chrome.permissions.request({ permissions: ["downloads"] }))
    )
      throw Error("Save permission was declined.");
    if (allow && pending.op === "upload") {
      const source = el("attachment").files[0];
      if (!source) throw Error("Choose a file to attach.");
      if (source.size > 10 * 1024 ** 3) throw Error("Choose a file up to 10 GiB.");
      if (pending.fileProbe instanceof Blob) {
        // Retain the browser's Blob backing without forwarding a picker path
        // or the original modification time across renderer processes.
        file = new File([source], source.name, { type: source.type });
      } else {
        // Chrome 127–147 only supports JSON messages. Never encode a large file.
        if (source.size > 10 * 1024 ** 2)
          throw Error("Files over 10 MiB require Chrome 148 or later. Reload Codex Shared Tab after upgrading.");
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(",")[1]);
          reader.onerror = reader.onabort = () => reject(Error("File unavailable."));
          reader.readAsDataURL(source);
        });
        file = { name: source.name, type: source.type, data };
      }
    }
    if (displayed?.pending?.token !== pending.token) return;
    await submit("decision", { token: pending.token, allow, file });
  } catch (error) {
    message(error.message, "error");
  } finally {
    if (displayed?.pending?.token === pending.token) {
      el("allow").disabled = Date.now() >= pending.expiresAt;
      el("deny").disabled = false;
    }
  }
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.event === "shared-tab-focus" && sender?.id === chrome.runtime.id) {
    reply({
      focused: document.visibilityState === "visible" && document.hasFocus(),
      tabId: displayed?.tabId,
      windowId: displayed?.windowId,
    });
    return;
  }
  if (message?.event === "shared-tab-updated") void refresh();
});
void refresh();
function requestOffers() {
  if (!displayed?.shared && !displayed?.connecting)
    chrome.runtime.sendMessage({ ui: "offers" }).catch(() => {});
}
requestOffers();
setInterval(requestOffers, 300);
