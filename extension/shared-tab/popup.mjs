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
    element("host").textContent = state.hostReady ? "Local companion connected" : "Local companion reconnecting…";
    document.querySelector("h1").textContent = state.shared ? "Sharing this tab" : "Share this tab";
    element("origin").textContent = state.origin || "Select a regular HTTPS tab to share.";
    element("message").textContent = state.notice || (state.connecting ? "Connecting to Codex…" :
      state.pending ? "Codex is waiting for your decision." :
      state.elsewhere ? "Return to the tab you shared to continue." :
      state.shared ? "Codex can work on this tab." : "Select the code shown in your Codex chat.");
    element("pair").hidden = !state.origin || state.shared || state.connecting || state.elsewhere;
    element("stop").hidden = !(state.shared || state.connecting || state.elsewhere);
    const choices = element("offers");
    if (choices.dataset.codes !== state.offers.join()) {
      choices.dataset.codes = state.offers.join();
      choices.replaceChildren(...state.offers.map(code => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.code = code;
        button.textContent = "Share with chat " + code;
        button.addEventListener("click", () => share(code));
        return button;
      }));
    }
    element("review").hidden = !state.pending;
    if (state.shared || state.connecting) element("code").value = "";
    element("details").replaceChildren();
    if (state.pending) {
      detail("Action", state.pending.op === "fill" ? "Fill field" : state.pending.kind === "link" ? "Follow link" : "Click");
      detail("Target", state.pending.label);
      detail("Context", state.pending.context);
      detail("Destination", state.pending.destination);
      if (state.pending.op === "fill") {
        const text = state.pending.text;
        detail("Text to enter (" + text.length.toLocaleString() + " UTF-16 units)", text);
        const preview = element("details").lastElementChild;
        preview.className = "fill-preview";
        preview.dir = "auto";
        preview.tabIndex = 0;
      }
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
  share(element("code").value);
});
function share(code) {
  void submit("share", {code, follow:element("follow").checked, keepPaired:element("keep").checked});
}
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
function requestOffers() {
  if (!displayed?.shared && !displayed?.connecting && !displayed?.elsewhere)
    chrome.runtime.sendMessage({ui:"offers"}).catch(() => {});
}
requestOffers();
setInterval(requestOffers, 300);
