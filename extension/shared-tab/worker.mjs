import {operatePage} from "./page.mjs";

const hostName = "com.codex_chrome.shared_tab";
const popupUrl = chrome.runtime.getURL("popup.html");
const loadingMessage = "The shared tab is still loading. Read again in a moment.";
class PageUnavailable extends Error {}
let session = null;
let lastNotice = "";

function originOf(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? parsed.origin : "";
  } catch { return ""; }
}

function notify() {
  chrome.runtime.sendMessage({event:"shared-tab-updated"}).catch(() => {});
}

function badge(tabId, text) {
  chrome.action.setBadgeText({tabId, text}).catch(() => {});
  if (text) chrome.action.setBadgeBackgroundColor({tabId, color:text === "?" ? "#a0460b" : "#16634b"}).catch(() => {});
}

function stop(s, message) {
  if (session !== s || !s) return;
  session = null;
  lastNotice = message;
  clearTimeout(s.pairTimer);
  clearTimeout(s.pending?.timer);
  s.pending = null;
  s.documentId = null;
  try { s.port.disconnect(); } catch {}
  badge(s.tabId, "");
  notify();
}

async function selected() {
  const [tab] = await chrome.tabs.query({active:true, lastFocusedWindow:true});
  return tab;
}

async function verify(s, reading = false) {
  if (session !== s || !s.ready) throw Error("Sharing ended.");
  const win = await chrome.windows.getLastFocused();
  const tab = await chrome.tabs.get(s.tabId);
  if (originOf(tab.url) !== s.origin || (tab.pendingUrl && originOf(tab.pendingUrl) !== s.origin)) {
    stop(s, "Sharing stopped when the site changed.");
    throw Error("Sharing ended.");
  }
  if (session !== s || !tab.active || tab.windowId !== win.id || win.state === "minimized" ||
      tab.discarded) throw new PageUnavailable("Open the shared tab and try again.");
  // A modern site can keep loading resources after its visible DOM is ready.
  // Reads use the document's actual readiness; writes wait for navigation to finish.
  if (!reading && (tab.status === "loading" || tab.pendingUrl)) throw new PageUnavailable(loadingMessage);
}

function send(s, message) {
  if (session !== s) return;
  try { s.port.postMessage(message); }
  catch { stop(s, "Codex disconnected."); }
}

function finish(s, id, result) {
  if (s.work !== id) return;
  clearTimeout(s.pending?.timer);
  s.pending = null;
  s.work = null;
  if (session === s) {
    badge(s.tabId, "ON");
    send(s, {type:"result", id, ...result});
    notify();
  }
}

async function inject(s, phase, command) {
  await verify(s, phase === "read");
  const doc = s.documentId;
  if (phase !== "read" && !doc) throw Error("Read the shared tab again.");
  if (session !== s || s.work !== command.id) throw Error("Sharing ended.");
  const target = phase === "read" ? {tabId:s.tabId, frameIds:[0]} : {tabId:s.tabId, documentIds:[doc]};
  // Only this packaged function is injected. Untrusted arguments never become
  // executable source. Chrome pins reviewed actions to an exact document.
  const [answer] = await chrome.scripting.executeScript({
    target, world:"ISOLATED", func:operatePage, args:[s.origin, s.key, phase, command]
  });
  if (session !== s || s.work !== command.id || !answer || answer.frameId !== 0 ||
      !answer.documentId || (doc && phase !== "read" && answer.documentId !== doc)) throw Error("Read the shared tab again.");
  if (!answer.result?.ok) return {ok:false,error:answer.result?.error || "This page is unavailable for sharing."};
  if (phase === "read") {
    await verify(s, true);
    s.documentId = answer.documentId;
  }
  return answer.result;
}

async function apply(s, command) {
  try {
    const result = await inject(s, "apply", command);
    finish(s, command.id, result);
  } catch { finish(s, command.id, {ok:false,error:"Outcome unknown. The action may have occurred. Read the page and verify before repeating it."}); }
}

async function receive(s, message) {
  if (session !== s || !message || typeof message !== "object") return;
  if (message.type === "error") {
    stop(s, "Pairing ended. Request a fresh code in the same Codex chat.");
    return;
  }
  if (!s.ready) {
    if (message.type !== "paired") { stop(s, "Unexpected reply from the local host."); return; }
    clearTimeout(s.pairTimer);
    s.ready = true;
    lastNotice = "";
    badge(s.tabId, "ON");
    notify();
    return;
  }
  if (message.type !== "command" || typeof message.id !== "string" || !message.id || message.id.length > 128) return;
  const {id, op, ref, text, query} = message;
  const ordinary = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max &&
    value.isWellFormed() && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);
  if (!["read","fill","click"].includes(op) ||
      (query !== undefined && (op !== "read" || !ordinary(query, 80) || !query.trim())) ||
      (op !== "read" && (typeof ref !== "string" || !/^[\w-]{1,100}$/.test(ref))) ||
      (op === "fill" && !ordinary(text, 256))) {
    send(s, {type:"result",id,ok:false,error:"Unsupported shared-tab request."});
    return;
  }
  if (s.work) { send(s,{type:"result",id,ok:false,error:"Another shared-tab request is pending."}); return; }
  s.work = id;
  const command = {id,op,...(op !== "read" ? {ref} : {}),...(op === "fill" ? {text} : {}),...(query !== undefined ? {query} : {})};
  try {
    if (op === "read") {
      s.documentId = null;
      let result = await inject(s, "read", command);
      for (let tries = 0; tries < 5 && result.error === loadingMessage; tries++) {
        await new Promise(resolve => setTimeout(resolve, 250));
        result = await inject(s, "read", command);
      }
      finish(s, id, result);
      return;
    }
    const prepared = await inject(s, "prepare", command);
    if (!prepared.ok) { finish(s, id, prepared); return; }
    if (s.follow && op === "click" && prepared.data.autoLink) { await apply(s, command); return; }
    const token = crypto.randomUUID();
    s.pending = {command, preview:prepared.data, token, timer:setTimeout(() => {
      finish(s, id, {ok:false,error:"Approval expired. Request the action again."});
    }, 45000)};
    badge(s.tabId, "?");
    notify();
    // A toolbar badge remains if Chrome cannot show a popup in this window.
    chrome.action.openPopup({windowId:s.windowId}).catch(() => {});
  } catch (error) {
    finish(s, id, {ok:false,error:error instanceof PageUnavailable ? error.message : "The shared page is unavailable. Select it and read again."});
  }
}

async function popup(request) {
  if (request.ui === "stop") {
    stop(session, "Sharing stopped.");
    return {ok:true};
  }
  const tab = await selected();
  const origin = originOf(tab?.url);
  if (request.ui === "status") {
    const s = session;
    const here = s && tab?.id === s.tabId && origin === s.origin;
    const pending = here && s.pending;
    return {ok:true, tabId:tab?.id, origin, shared:Boolean(here && s.ready), connecting:Boolean(here && !s.ready), notice:lastNotice,
      pending:pending ? {token:pending.token, op:pending.command.op, text:pending.command.text, ...pending.preview} : null};
  }
  if (!tab?.id || !origin || tab.incognito || tab.id !== request.tabId || origin !== request.origin) {
    return {ok:false,error:"Select the HTTPS tab you want to share, then open this popup again."};
  }
  if (request.ui === "share") {
    if (session || typeof request.code !== "string" || !/^\d{8}$/.test(request.code)) return {ok:false,error:"Enter the eight-digit code from this Codex chat."};
    const port = chrome.runtime.connectNative(hostName);
    const s = {tabId:tab.id,windowId:tab.windowId,origin,key:crypto.randomUUID(),port,ready:false,follow:request.follow === true,documentId:null,work:null,pending:null};
    session = s;
    lastNotice = "";
    port.onMessage.addListener(message => { void receive(s, message).catch(() => stop(s, "The connection ended.")); });
    port.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError;
      stop(s, error && !s.ready ? "The local host is unavailable. Run the shared-tab installer from your checkout." : "Codex disconnected.");
    });
    s.pairTimer = setTimeout(() => stop(s, "Pairing timed out. Request a fresh code in Codex."), 12000);
    send(s, {type:"pair",code:request.code,origin});
    notify();
    return {ok:true};
  }
  const s = session;
  if (request.ui !== "decision" || !s?.ready || s.tabId !== tab.id || s.origin !== origin || !s.pending ||
      s.pending.token !== request.token || typeof request.allow !== "boolean") return {ok:false,error:"That action is no longer pending."};
  const {command,timer} = s.pending;
  clearTimeout(timer);
  s.pending = null;
  notify();
  if (request.allow) await apply(s, command);
  else finish(s, command.id, {ok:false,error:"The user declined this action."});
  return {ok:true};
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== popupUrl || typeof request?.ui !== "string") return;
  popup(request).then(respond, () => respond({ok:false,error:"Chrome could not complete this request. Reopen the tab controls."}));
  return true;
});

chrome.tabs.onRemoved.addListener(id => {
  if (session?.tabId === id) stop(session, "The shared tab closed.");
});
chrome.tabs.onReplaced.addListener((added, removed) => {
  if (session?.tabId === removed) stop(session, "The shared tab was replaced.");
});
chrome.tabs.onDetached.addListener(id => {
  if (session?.tabId === id) stop(session, "The shared tab moved to another window.");
});
chrome.tabs.onActivated.addListener(({tabId,windowId}) => {
  if (session && session.windowId === windowId && session.tabId !== tabId) stop(session, "Sharing stopped when the selected tab changed.");
});
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  const s = session;
  if (!s || s.tabId !== id) return;
  // activeTab can hide the URL after cross-origin navigation. Treat missing
  // permission on commit as revocation even when change.url was omitted.
  if (change.discarded || (change.url && originOf(change.url) !== s.origin) ||
      (change.status === "complete" && originOf(tab?.url) !== s.origin)) {
    stop(s, "Sharing stopped when the site changed.");
  } else if (change.url || change.status === "loading") {
    s.documentId = null;
    if (s.pending) finish(s, s.work, {ok:false,error:"The document changed. Read the shared tab again."});
  }
});
chrome.windows.onFocusChanged.addListener(id => {
  if (session && id !== chrome.windows.WINDOW_ID_NONE && id !== session.windowId) stop(session, "Sharing stopped when the Chrome window changed.");
});
