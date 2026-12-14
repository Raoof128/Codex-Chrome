import {moveViewport} from "./scroll.mjs";
import {operatePage} from "./page.mjs";

const hostName = "com.codex_chrome.shared_tab";
const popupUrl = chrome.runtime.getURL("popup.html");
const loadingMessage = "The shared tab is still loading. Read again in a moment.";
class PageUnavailable extends Error {}
let session = null;
let lastNotice = "";
const reconnectAlarm = "codex-standby-reconnect";
let standby = null;
let hostReady = false;
let offers = [];
let quick = null;
let retryTimer, failures = 0;

function retryStandby() {
  // A worker timer is fast while awake. An alarm survives worker suspension.
  if (failures < 6) {
    retryTimer = setTimeout(connectStandby, 250 * 2 ** failures++);
    retryTimer.unref?.();
  }
  chrome.alarms.create(reconnectAlarm, {delayInMinutes:0.5}).catch(() => {});
}

function connectStandby() {
  if (standby) return;
  clearTimeout(retryTimer);
  let port;
  try { port = chrome.runtime.connectNative(hostName); }
  catch { retryStandby(); return; }
  standby = port;
  const timeout = setTimeout(() => {
    if (standby === port && !hostReady) detach();
  }, 10000);
  function detach() {
    if (standby !== port) return;
    clearTimeout(timeout);
    standby = null;
    hostReady = false;
    offers = [];
    try { port.disconnect(); } catch {}
    retryStandby();
    notify();
  }
  port.onDisconnect.addListener(() => { void chrome.runtime.lastError; detach(); });
  port.onMessage.addListener(message => {
    if (standby !== port) return;
    if (message?.type === "ready" && !hostReady) {
      clearTimeout(timeout);
      hostReady = true;
      failures = 0;
      chrome.alarms.clear(reconnectAlarm).catch(() => {});
      if (quick) requestQuick();
      port.postMessage({type:"offers"});
      notify();
    } else if (hostReady && ["offers","quick"].includes(message?.type) && Array.isArray(message.codes) &&
        message.codes.length <= 16 && message.codes.every(code => typeof code === "string" && /^\d{8}$/.test(code))) {
      if (message.type === "quick") {
        if (quick?.id === message.id) void resolveQuick(quick, message.codes);
        return;
      }
      if (offers.join() !== message.codes.join()) { offers = message.codes; notify(); }
    } else detach();
  });
  try { port.postMessage({type:"standby"}); } catch { detach(); }
}

chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === reconnectAlarm) connectStandby(); });
chrome.runtime.onStartup.addListener(connectStandby);
chrome.runtime.onInstalled.addListener(connectStandby);
connectStandby();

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
  try { s.port.postMessage({type:"stop"}); } catch {}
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
  await verify(s, phase === "read" || phase === "viewport");
  const doc = s.documentId;
  if (phase !== "read" && !doc) throw Error("Read the shared tab again.");
  if (session !== s || s.work !== command.id) throw Error("Sharing ended.");
  const target = phase === "read" ? {tabId:s.tabId, frameIds:[0]} : {tabId:s.tabId, documentIds:[doc]};
  // Only this packaged function is injected. Untrusted arguments never become
  // executable source. Chrome pins reviewed actions to an exact document.
  const [answer] = await chrome.scripting.executeScript({
    target, world:"ISOLATED", func:phase === "scroll" ? moveViewport : operatePage, args:phase === "scroll" ?
      [{origin:s.origin, sessionKey:s.key, command}] : [s.origin, s.key, phase, command]
  });
  if (session !== s || s.work !== command.id || !answer || answer.frameId !== 0 ||
      !answer.documentId || (doc && phase !== "read" && answer.documentId !== doc)) throw Error("Read the shared tab again.");
  if (!answer.result?.ok) return {ok:false,error:answer.result?.error || "This page is unavailable for sharing."};
  if (phase === "read" || phase === "viewport") {
    await verify(s, true);
    if (session !== s || s.work !== command.id || (phase === "viewport" && s.documentId !== doc))
      throw Error("The shared document changed.");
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
  if (message.type === "ended") { stop(s, "Codex disconnected."); return; }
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
  const {id, op, ref, text, query, direction, pixels, region, timeoutMs} = message;
  const scoped = ["read_region","read_messages","scroll_region","find","wait"].includes(op);
  const scrolling = op === "scroll" || op === "scroll_region";
  const allowed = new Set(["type","id","op"]);
  if (scoped) allowed.add("region");
  if (scrolling) { allowed.add("direction"); allowed.add("pixels"); }
  if (op === "wait") allowed.add("timeoutMs");
  if (op === "find" || op === "read") allowed.add("query");
  if (op === "click" || op === "fill") allowed.add("ref");
  if (op === "fill") allowed.add("text");
  const ordinary = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max &&
    value.isWellFormed() && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);
  if ((!scoped && !["read","scroll","fill","click","regions","diagnose"].includes(op)) ||
      Object.keys(message).some(key => !allowed.has(key)) ||
      (scoped && (typeof region !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(region))) ||
      (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 5000)) ||
      (scrolling && (!["up","down","left","right","top","bottom"].includes(direction) ||
       (pixels !== undefined && (["top","bottom"].includes(direction) ||
        !Number.isInteger(pixels) || pixels < 1 || pixels > 10000)))) ||
      ((query !== undefined || op === "find") && (!ordinary(query, 80) || !query.trim())) ||
      (["click","fill"].includes(op) && (typeof ref !== "string" || !/^[\w-]{1,100}$/.test(ref))) ||
      (op === "fill" && (typeof text !== "string" ||
        !ordinary(text.replace(/[\n\u200c\u200d]/g, " "), 32000) ||
        /[\p{C}\p{Z}]/u.test(text.replace(/[ \n\u200c\u200d]/g, ""))))) {
    send(s, {type:"result",id,ok:false,error:"Unsupported shared-tab request."});
    return;
  }
  if (s.work) { send(s,{type:"result",id,ok:false,error:"Another shared-tab request is pending."}); return; }
  s.work = id;
  const command = {id,op,...(["click","fill"].includes(op) ? {ref} : {}),...(op === "fill" ? {text} : {}),...(query !== undefined ? {query} : {})};
  try {
    if (scoped) command.region = region;
    if (timeoutMs !== undefined) command.timeoutMs = timeoutMs;
    if (scoped && !scrolling) {
      const view = await inject(s, "viewport", command);
      finish(s, id, view);
      return;
    }
    if (scrolling) {
      const doc = s.documentId;
      try {
        command.direction = direction;
        if (pixels !== undefined) command.pixels = pixels;
        const movement = await inject(s, "scroll", command);
        if (!movement.ok) { s.documentId = null; finish(s, id, movement); return; }
        // Yield one turn for scroll listeners and virtualised lists. Never
        // retry the movement, even if navigation interrupts the new view.
        if (!scoped) await new Promise(resolve => setTimeout(resolve, 32));
        if (s.documentId !== doc) throw Error("The document changed.");
        const view = await inject(s, "viewport", command);
        if (view.ok) view.data.scroll = movement.data;
        else s.documentId = null;
        finish(s, id, view);
      } catch (error) { s.documentId = null; throw error; }
      return;
    }
    if (["read","regions","diagnose"].includes(op)) {
      s.documentId = null;
      let result = await inject(s, "read", command);
      for (let tries = 0; tries < 5 && result.error === loadingMessage; tries++) {
        await new Promise(resolve => setTimeout(resolve, 250));
        result = await inject(s, "read", command);
      }
      if (op === "diagnose" && result.ok) result.data.extensionVersion = chrome.runtime.getManifest().version;
      finish(s, id, result);
      return;
    }
    const prepared = await inject(s, "prepare", command);
    if (!prepared.ok) { finish(s, id, prepared); return; }
    if (s.follow && op === "click" && prepared.data.autoLink) { await apply(s, command); return; }
    const token = crypto.randomUUID();
    s.pending = {command, preview:prepared.data, token, timer:setTimeout(() => {
      finish(s, id, {ok:false,error:"Approval expired. Request the action again."});
    }, op === "fill" && text.length > 256 ? 75000 : 45000)};
    badge(s.tabId, "?");
    notify();
    // A toolbar badge remains if Chrome cannot show a popup in this window.
    chrome.action.openPopup({windowId:s.windowId}).catch(() => {});
  } catch (error) {
    finish(s, id, {ok:false,error:error instanceof PageUnavailable ? error.message : "The shared page is unavailable. Select it and read again."});
  }
}

function attach(s, code) {
  if (session !== s) return;
  let port;
  try { port = chrome.runtime.connectNative(hostName); }
  catch { stop(s, "The local host is unavailable."); return; }
  s.port = port;
  port.onMessage.addListener(message => {
    if (s.port === port) void receive(s, message).catch(() => stop(s, "The connection ended."));
  });
  port.onDisconnect.addListener(() => {
    const error = chrome.runtime.lastError;
    if (session !== s || s.port !== port) return;
    if (!s.ready || s.work) {
      stop(s, error && !s.ready ? "The local host is unavailable. Check the shared-tab installation." : "Codex disconnected.");
      return;
    }
    // The bridge accepts this in-memory grant for five seconds after idle
    // host loss. A stopped or different chat has no matching listener.
    s.ready = false;
    s.documentId = null;
    s.key = crypto.randomUUID();
    s.port = null;
    badge(s.tabId, "…");
    notify();
    s.pairTimer = setTimeout(async () => {
      try {
        const tab = await chrome.tabs.get(s.tabId);
        if (tab.windowId !== s.windowId || tab.discarded || tab.incognito || originOf(tab.url) !== s.origin ||
            (tab.pendingUrl && originOf(tab.pendingUrl) !== s.origin)) throw Error();
        attach(s);
      } catch { stop(s, "The shared tab changed."); }
    }, 150);
  });
  s.pairTimer = setTimeout(() => stop(s, "Pairing timed out. Request a fresh code in Codex."), code ? 12000 : 5000);
  send(s, {type:code ? "pair" : "resume", ...(code ? {code} : {}), origin:s.origin, resumeKey:s.resumeKey});
  notify();
}

function cancelQuick() {
  clearTimeout(quick?.timer);
  quick = null;
}

function requestQuick() {
  try { standby.postMessage({type:"quick", id:quick.id}); }
  catch { cancelQuick(); }
}

async function resolveQuick(attempt, codes) {
  try {
    const tab = await selected();
    if (quick !== attempt || session || tab?.id !== attempt.tabId ||
        tab.windowId !== attempt.windowId || originOf(tab.url) !== attempt.origin) return;
    if (codes.length !== 1) {
      lastNotice = codes.length ? "Several chats are waiting. Choose the matching code." : "Ask Codex to share a tab first.";
      await chrome.action.openPopup({windowId:tab.windowId});
      return;
    }
    // Only an explicit shortcut grants this tab. Never use cached offers or
    // silently select between chats. Leave optional direct navigation off.
    await popup({ui:"share", tabId:tab.id, origin:attempt.origin, code:codes[0], keepPaired:true, attempt});
  } catch { /* The tab or popup may already have closed. */ }
  finally { if (quick === attempt) cancelQuick(); }
}

chrome.commands.onCommand.addListener((name, tab) => {
  if (name !== "share-selected-tab" || !tab?.id || tab.incognito || !tab.active || session) return;
  const origin = originOf(tab.url);
  if (!origin) return;
  cancelQuick();
  quick = {tabId:tab.id, windowId:tab.windowId, origin, id:crypto.randomUUID(), timer:setTimeout(cancelQuick, 2500)};
  if (hostReady) requestQuick();
  else connectStandby();
});

async function popup(request) {
  if (request.ui === "offers") {
    if (hostReady) standby.postMessage({type:"offers"});
    return {ok:true};
  }
  if (request.ui === "stop") {
    cancelQuick();
    stop(session, "Sharing stopped.");
    return {ok:true};
  }
  const tab = await selected();
  const origin = originOf(tab?.url);
  if (request.ui === "status") {
    const s = session;
    const here = s && tab?.id === s.tabId && origin === s.origin;
    const pending = here && s.pending;
    return {ok:true, tabId:tab?.id, origin, shared:Boolean(here && s.ready), connecting:Boolean(here && !s.ready),
      elsewhere:Boolean(s && !here), hostReady, offers, notice:lastNotice,
      pending:pending ? {token:pending.token, op:pending.command.op, text:pending.command.text, ...pending.preview} : null};
  }
  if (!tab?.id || !origin || tab.incognito || tab.id !== request.tabId || origin !== request.origin) {
    return {ok:false,error:"Select the HTTPS tab you want to share, then open this popup again."};
  }
  if (request.ui === "share") {
    if ((request.attempt && request.attempt !== quick) || tab.discarded || tab.pendingUrl)
      return {ok:false,error:"The tab changed. Share it again."};
    if (session || typeof request.code !== "string" || !/^\d{8}$/.test(request.code)) return {ok:false,error:"Enter the eight-digit code from this Codex chat."};
    cancelQuick();
    const s = {tabId:tab.id, windowId:tab.windowId, origin, key:crypto.randomUUID(),
      resumeKey:crypto.randomUUID().replaceAll("-",""), ready:false, follow:request.follow === true,
      keepPaired:request.keepPaired === true, documentId:null, work:null, pending:null};
    session = s;
    lastNotice = "";
    attach(s, request.code);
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
  if (quick?.tabId === id) cancelQuick();
  if (session?.tabId === id) stop(session, "The shared tab closed.");
});
chrome.tabs.onReplaced.addListener((added, removed) => {
  if (session?.tabId === removed) stop(session, "The shared tab was replaced.");
});
chrome.tabs.onDetached.addListener(id => {
  if (session?.tabId === id) stop(session, "The shared tab moved to another window.");
});
function leaveTab(s) {
  if (!s.keepPaired || !s.ready || s.work) {
    stop(s, "Sharing ended when you switched away.");
    return;
  }
  // verify() checks foreground tab and origin for every operation. Forget
  // the document so returning to it requires a fresh read before any write.
  s.documentId = null;
}
chrome.tabs.onActivated.addListener(({tabId,windowId}) => {
  if (quick && quick.windowId === windowId && quick.tabId !== tabId) cancelQuick();
  if (session && session.windowId === windowId && session.tabId !== tabId) leaveTab(session);
});
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (quick?.tabId === id && (change.url || change.status === "loading")) cancelQuick();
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
  if (quick && id !== quick.windowId) cancelQuick();
  if (session && id !== chrome.windows.WINDOW_ID_NONE && id !== session.windowId) leaveTab(session);
});
