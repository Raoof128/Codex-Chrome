const element = id => document.getElementById(id);
let displayed = null;
let revision = 0;

function detail(title, content) {
  if (!content) return;
  const label = document.createElement("dt");
  const value = document.createElement("dd");
  label.textContent = title;
  value.textContent = content;
  element("details").append(label, value);
}

async function refresh() {
  const at = ++revision;
  try {
    const state = await chrome.runtime.sendMessage({ui:"status"});
    if (at !== revision) return;
    if (!state?.ok) throw Error();
    displayed = state;
    document.querySelector("h1").textContent = state.shared ? "Sharing this tab" : "Share this tab";
    element("origin").textContent = state.origin || "Select a regular HTTPS tab to share.";
    element("message").textContent = state.notice || (state.connecting ? "Connecting to Codex…" :
      state.pending ? "Codex is waiting for your decision." :
      state.shared ? "Codex is connected. Keep this tab selected while you work." : "");
    element("pair").hidden = !state.origin || state.shared || state.connecting;
    element("stop").hidden = !(state.shared || state.connecting);
    element("review").hidden = !state.pending;
    if (state.shared || state.connecting) element("code").value = "";
    element("details").replaceChildren();
    if (state.pending) {
      detail("Action", state.pending.op === "fill" ? "Fill field" : state.pending.kind === "link" ? "Follow link" : "Click");
      detail("Target", state.pending.label);
      detail("Context", state.pending.context);
      detail("Destination", state.pending.destination);
      detail("Text to enter", state.pending.text);
    }
  } catch {
    displayed = null;
    element("pair").hidden = element("review").hidden = element("stop").hidden = true;
    element("message").textContent = "Tab controls are unavailable. Reopen this popup.";
  }
}

async function submit(ui, extra = {}) {
  if (!displayed) return;
  const {tabId,origin} = displayed;
  try {
    const result = await chrome.runtime.sendMessage({ui,tabId,origin,...extra});
    await refresh();
    if (!result?.ok) element("message").textContent = result?.error || "The action could not be completed.";
  } catch { element("message").textContent = "Codex disconnected. Reopen this popup."; }
}

element("pair").addEventListener("submit", event => {
  event.preventDefault();
  void submit("share", {code:element("code").value, follow:element("follow").checked});
});
element("stop").addEventListener("click", () => void submit("stop"));
for (const [id,allow] of [["allow",true],["deny",false]]) {
  element(id).addEventListener("click", () => {
    if (displayed?.pending) void submit("decision", {token:displayed.pending.token, allow});
  });
}
chrome.runtime.onMessage.addListener(message => {
  if (message?.event === "shared-tab-updated") void refresh();
});
void refresh();
