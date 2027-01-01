import {createWorkflows} from "./workflows.mjs";
import {compilePattern, detach, setupInspector, inspect} from "./inspector.mjs";
import {base64, discardRecording, exportGif, leftSite, noteAction, notePoint, noteView, recordDemo, recordingAction} from "./gif.mjs";
import {access, createAutomatic, extensionVersion, originOf} from "./automatic.mjs";
import {moveViewport} from "./scroll.mjs";
import {operatePage} from "./page.mjs";
import {rank} from "./rank.mjs";
import {waitForChange} from "./readiness.mjs";
import {LinkError, dialogMessage, dialogOpened, openLink, setupLinks, unlink, watchLinks} from "./cdp.mjs";
import {isExtra, parseExtra} from "./commands.mjs";
import * as pixel from "./pixel.mjs";
import * as form from "./form.mjs";
import * as frames from "./frames.mjs";
import * as dialog from "./dialogs.mjs";
import * as script from "./script.mjs";

const extraTools = {pixel, form, frames, dialog, script};

const hostName = "com.codex_chrome.shared_tab";
const popupUrl = chrome.runtime.getURL("popup.html");
const loadingMessage = "The shared tab is still loading. Read again in a moment.";
const expiredMessage = "Approval expired. Request the action again.";
const maxUploadBytes = 10 * 1024 ** 3;
const legacyUploadBytes = 10 * 1024 ** 2;
class PageUnavailable extends Error {}
let session = null;
let lastNotice = "";
const reconnectAlarm = "codex-standby-reconnect";
let standby = null;
let hostReady = false;
let offers = [];
let quick = null;
let retryTimer, failures = 0;

// Keep these preferences independent of access policy. A policy change revokes
// live sessions and is never needed to hide a display.
const preferences = {showCursor:false, showHud:false, allowScripts:false};
const preferenceActions = {cursor:"showCursor", hud:"showHud", scripts:"allowScripts"};
const cursorEnabled = () => preferences.showCursor;
const preferencesReady = (async () => {
  try {
    const read = async key => (await chrome.storage?.local?.get(key))?.[key];
    const [cursor, hud, scripts] = await Promise.all(Object.keys(preferences).map(read));
    Object.assign(preferences, {showCursor:cursor !== false, showHud:hud !== false, allowScripts:scripts === true});
  } catch { /* Keep every option off if the saved preferences are unavailable. */ }
})();
let preferenceWrites = preferencesReady;
async function panelRequest(request) {
  const key = Object.hasOwn(preferenceActions, request.action) ? preferenceActions[request.action] : null;
  if (!key) {
    const data = await workflows.panel(request);
    await preferenceWrites;
    return data;
  }
  const {enabled} = request;
  if (typeof enabled !== "boolean") throw Error("Invalid display preference.");
  // Serialize changes from multiple panel windows, including startup reads.
  const write = preferenceWrites.then(async () => {
    try { await chrome.storage.local.set({[key]:enabled}); }
    catch { throw Error(key === "showCursor" ? "Could not save the cursor preference." : "Could not save this preference."); }
    preferences[key] = enabled;
    if (!enabled && key === "showCursor") for (const s of sessions()) clearCursor(s);
    if (!enabled && key === "showHud") for (const s of sessions()) void removeHud(s);
    notify();
  });
  preferenceWrites = write.catch(() => {});
  await write;
  return {};
}

// Only fixed activity names reach the panel. Never retain a command, ref,
// label, URL or draft for this indicator, even while awaiting review.
function actionKind({op, action}) {
  if (op === "computer") {
    switch (action) {
      case "left_click": case "triple_click": return "click";
      case "double_click": return "double";
      case "right_click": return "right";
      case "scroll_to": return "scroll";
      case "hover": case "drag": case "key": return action;
    }
  }
  switch (op) {
    case "pixel": return {left_click:"click",triple_click:"click",double_click:"double",right_click:"right",type:"fill"}[action] ?? action;
    case "form": return "fill";
    case "frames": return "read";
    case "script": case "dialog": return "inspect";
    case "click": case "fill": case "upload": return op;
    case "select_option": return "select";
    case "scroll": case "scroll_region": return "scroll";
    case "find": case "locate": return "search";
    case "debug": case "console": case "network": case "diagnose":
    case "performance": case "javascript": case "screenshot": return "inspect";
    case "read": case "text": case "page": case "regions": case "tables":
    case "read_region": case "read_messages": case "wait": case "group_read": return "read";
    default: return null;
  }
}
let activityOrder = 0;
function clearActivity(s, announce = true) {
  if (!s.activity) return;
  clearTimeout(s.activity.timer);
  s.activity = null;
  if (announce) notify();
}
function panelActivity() {
  let latest;
  for (const s of sessions()) {
    if (!s.ready || s.signInDocument) continue;
    if (s.pending) return "review";
    if (s.activity && (!latest || s.activity.order > latest.order)) latest = s.activity;
  }
  return latest?.kind ?? null;
}
function beginActivity(s, kind, announce = true) {
  if (!kind || !live(s) || s.signInDocument) return;
  s.activity = {kind, order:++activityOrder};
  if (announce) notify();
}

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

function stopAll() {
  cancelQuick();
  workflows.cancel();
  for (const s of sessions()) stop(s,"Sharing stopped.");
  notify();
}
// A background task can keep its display, recording and diagnostics.
function cleanup(s, keep = {}) {
  if (!keep.hud) void removeHud(s);
  s.upload = null;
  clearCursor(s);
  if (!s.work || s.signInDocument) clearActivity(s);
  if (!keep.inspector) detach(s);
  if (!keep.recording) discardRecording(s);
}
const workflows = createWorkflows({hostName,notify,stopAll,browserId:()=>automatic.browser});
setupInspector();
setupLinks((s, byUser) => {
  s.inspector = null;
  if (byUser) stop(s, "You cancelled browser control in Chrome.");
  else notify();
});
// A same-tab navigation keeps its debugger link. Reattaching would flash
// Chrome's banner and move the page between a screenshot and the next click.
const automatic = createAutomatic({hostName, manual:() => session, notify, badge, receive, stop, workflows, unlink,
  cleanup:s => { cleanup(s, {recording:!!s.navigatingId}); if (!s.navigatingId) unlink(s); }});
const live = s => s && (s.channel ? automatic.live(s) : session === s);
const sessions = () => [...(session ? [session] : []), ...automatic.all()];

// ---- HUD: persistent on-page task display (hud.js) --------------------------
// One load per document, then small messages. It draws in background tabs too,
// because the user may switch to the task tab at any time. Every failure is
// ignored: a drawing must never change the result of an action.
const hudWords = {read:"Reading", click:"Clicking", double:"Clicking", right:"Clicking", fill:"Typing",
  select:"Choosing", upload:"Attaching", scroll:"Scrolling", search:"Searching", inspect:"Inspecting",
  navigate:"Opening a page", hover:"Pointing", drag:"Dragging", key:"Pressing keys"};

function hudView(s) {
  if (!chrome.tabs.sendMessage || !preferences.showHud || !live(s) || !s.ready || !s.tabId ||
      (s.recording?.active && !s.channel) || s.hudOff) return null;
  // A read clears the pin for a moment. The display stays on the same document.
  const doc = s.documentId ?? (s.hud?.tabId === s.tabId ? s.hud.doc : null);
  if (!doc || s.signInDocument === doc || (!workflows.paused && !workflows.check(s.origin))) return null;
  const state = workflows.paused ? "paused" : s.pending ? "waiting" : s.work || s.activity ? "working" : "idle";
  const label = state === "working" ? hudWords[s.work ? s.hudKind : s.activity.kind] ?? "" : "";
  return {doc, view:{state, label, mode:workflows.yolo(s) ? "yolo" : ""}};
}
function hudSend(h, message) {
  return chrome.tabs.sendMessage(h.tabId, {...message, token:h.token}, {documentId:h.doc});
}
function removeHud(s) {
  const h = s.hud;
  s.hud = null;
  if (h) s.hudPast = [h, ...s.hudPast ?? []].slice(0, 4);
  return h ? hudSend(h, {companionHud:"hide"}).catch(() => {}) : Promise.resolve();
}
function syncHud(s) {
  if (!chrome.tabs.sendMessage) return;
  if (s.hud && !hudView(s)) { void removeHud(s); return; }
  if (s.hudWaiting || (!s.hud && !hudView(s))) return;
  s.hudWaiting = true;
  s.hudQueue = (s.hudQueue ?? preferencesReady)
    .then(() => { s.hudWaiting = false; return drawHud(s); }).catch(() => {});
}
async function drawHud(s) {
  let next = hudView(s);
  if (s.hud && (!next || s.hud.doc !== next.doc || s.hud.tabId !== s.tabId)) await removeHud(s);
  if (!next) return;
  if (!s.hud) {
    if (s.hudHold) return; // Releasing the hold draws it.
    const {tabId} = s, {doc} = next;
    if (s.hudLoaded !== tabId + ":" + doc) {
      const [loaded] = await chrome.scripting.executeScript(
        {target:{tabId,documentIds:[doc]}, world:"ISOLATED", files:["hud.js"]});
      if (loaded?.documentId !== doc || loaded.frameId !== 0) return;
      s.hudLoaded = tabId + ":" + doc;
    }
    next = hudView(s);
    if (!next || next.doc !== doc || s.tabId !== tabId) return;
    s.hud = {token:crypto.randomUUID(), tabId, doc, origin:s.origin, shown:""};
  }
  const h = s.hud, shown = JSON.stringify(next.view);
  if (h.shown === shown) return;
  h.shown = shown;
  let reply;
  try { reply = await hudSend(h, {companionHud:"show", view:next.view}); } catch {}
  if (reply?.ok !== true && s.hud === h) { s.hudLoaded = null; void removeHud(s); }
}
// Never wait on a page that cannot answer, such as one holding a dialog open.
function hudWithin(promise, ms = 1000) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error("late")), ms); })])
    .finally(() => clearTimeout(timer));
}
// Run a capture, or trusted input with {input:true}, with the display out of the
// way. A capture does not start unless the page confirmed, or has gone.
async function unobstructed(s, run, {input = false} = {}) {
  if (!chrome.tabs.sendMessage) return run();
  s.hudHold = (s.hudHold ?? 0) + 1;
  let h;
  try {
    await hudWithin(s.hudQueue ?? Promise.resolve()).catch(() => {});
    h = s.hud;
    if (h) await hudWithin(hudSend(h, {companionHud:"conceal", input})).catch(error => {
      if (error.message === "late") throw new PageUnavailable("The page did not respond. Read it again.");
    });
    const stopped = () => { if (!live(s)) throw new PageUnavailable("Sharing stopped."); };
    stopped();
    const result = await run();
    stopped();
    return result;
  } finally {
    s.hudHold--;
    if (h) await hudWithin(hudSend(h, {companionHud:"reveal"})).catch(() => {});
    syncHud(s);
  }
}
// Stop and liveness checks from hud.js. Website scripts cannot reach the
// isolated world, and the token, tab, frame and document must all match.
// A click can cross a redraw, so Stop also honours a recently retired token.
function hudMessage(request, sender) {
  const matches = item => item?.token === request.token;
  const s = sessions().find(item => matches(item.hud) || (request.hud === "stop" && item.hudPast?.some(matches)));
  const h = s && (matches(s.hud) ? s.hud : s.hudPast.find(matches));
  const ok = Boolean(h && live(s) && sender.tab?.id === h.tabId && sender.frameId === 0 &&
    sender.documentId === h.doc && originOf(sender.url) === h.origin);
  if (request.hud === "check") return {ok:ok && h.tabId === s.tabId};
  if (request.hud !== "stop" || !ok) return {ok:false};
  // Stop at once, even while concealed for input or capture. If the agent's own
  // click ever reaches the pill, stopping is the safe outcome. This ends the
  // session before ctx.valid() or any result can be used again.
  stop(s, "Sharing stopped.");
  return {ok:true};
}
// ---- end HUD ----------------------------------------------------------------

function notify() {
  queueMicrotask(() => sessions().forEach(syncHud));
  chrome.runtime.sendMessage({event:"shared-tab-updated"}).catch(() => {});
}

function badge(tabId, text) {
  chrome.action.setBadgeText({tabId, text}).catch(() => {});
  if (text) chrome.action.setBadgeBackgroundColor({tabId, color:["?", "YOLO"].includes(text) ? "#a0460b" : "#0369a1"}).catch(() => {});
}

function stop(s, message) {
  if (!live(s)) return;
  clearActivity(s, false);
  cleanup(s);
  unlink(s);
  if (!s.channel) session = null;
  lastNotice = message;
  clearTimeout(s.pairTimer);
  clearTimeout(s.pending?.timer);
  s.pending = null;
  s.documentId = null;
  try { s.port.postMessage({type:"stop"}); } catch {}
  try { s.port.disconnect(); } catch {}
  if (s.tabId) badge(s.tabId, "");
  notify();
}

// Origins, fixed words and flags for the panel's task list. Never titles,
// paths or page text. The session key only works for showTask and stopTask.
async function taskList() {
  return Promise.all(sessions().filter(s => s.ready).map(async s => {
    let background = false;
    try {
      const tab = await chrome.tabs.get(s.tabId);
      background = !tab.active || (await chrome.windows.get(tab.windowId)).state === "minimized";
    } catch { /* No tab selected, or it just closed. */ }
    return {id:s.key, origin:s.origin, shared:!s.channel, background,
      activity:s.signInDocument ? null : s.pending ? "review" : s.activity?.kind ?? null,
      mode:workflows.yolo(s) ? "yolo" : workflows.mode(s.origin),
      hasTab:!!s.tabId, recording:!!s.recording?.active, inspecting:!!s.inspector, debugging:!!s.link};
  }));
}
async function taskAction({action, task}) {
  const s = sessions().find(s => s.ready && s.key === task);
  if (!s) return {ok:false,error:"That task has already ended."};
  if (action === "stopTask") { stop(s,"Sharing stopped."); return {ok:true}; }
  if (!s.tabId) return {ok:false,error:"That task has no tab selected yet."};
  const tab = await chrome.tabs.get(s.tabId);
  if (!live(s) || tab.id !== s.tabId) return {ok:false,error:"That task has already ended."};
  await chrome.tabs.update(tab.id, {active:true});
  const win = await chrome.windows.get(tab.windowId);
  await chrome.windows.update(tab.windowId, {focused:true, ...(win.state === "minimized" ? {state:"normal"} : {})});
  return {ok:true};
}

async function selected() {
  const [tab] = await chrome.tabs.query({active:true, lastFocusedWindow:true});
  return tab;
}

// Fail closed for new operations. In particular, captureVisibleTab targets
// the active tab of a window, so it must never use the background path.
const backgroundOps = new Set([
  "read", "text", "page", "locate", "regions", "read_region", "read_messages",
  "find", "wait", "diagnose", "tables", "performance", "scroll", "scroll_region",
  "click", "fill", "select_option", "computer", "javascript", "group_read", "shortcuts", "gif",
  "pixel", "form", "frames", "dialog", "script", "debug", "console", "network",
  // Automatic screenshots come from the debugger, so no tab is activated.
  "screenshot",
]);
function inBackground(s, command) {
  return Boolean(s.channel && !command.signIn && backgroundOps.has(command.op));
}

// On macOS Chrome can mark its own window unfocused while the toolbar
// popup holds focus. Ask the popup at dispatch time. An old decision or
// an open popup alone says nothing about the current foreground window.
async function focusedPopup(s) {
  try {
    const reply = await chrome.runtime.sendMessage({event:"shared-tab-focus"});
    if (reply?.focused !== true || reply.tabId !== s.tabId || reply.windowId !== s.windowId)
      return false;
    const tab = await selected();
    return live(s) && tab?.id === s.tabId && tab.windowId === s.windowId &&
      !tab.incognito && !tab.pendingUrl && originOf(tab.url) === s.origin;
  } catch {
    return false;
  }
}

// A dialog freezes the page, so a script cannot start, and one that raised a
// dialog cannot return until it is answered. Null means that happened.
async function scripted(s, request) {
  if (s.link?.dialog) throw new PageUnavailable(dialogMessage);
  if (!s.link) return chrome.scripting.executeScript(request);
  const opened = dialogOpened(s.link);
  const running = chrome.scripting.executeScript(request);
  try { return await Promise.race([running, opened.promise.then(() => null)]); }
  finally { opened.cancel(); running.catch(() => {}); }
}

// dialog: a leave-page dialog holds a navigation pending. The committed
// document is still the task's, so only that is compared.
async function verify(s, reading = false, background = false, dialog = false) {
  if (!live(s) || !s.ready) throw Error("Sharing ended.");
  await workflows.ready;
  if (!s.tabId) throw new PageUnavailable("Choose an HTTPS tab using tab_list and tab_select.");
  if (s.channel && !(await chrome.permissions.contains(access)))
    throw new PageUnavailable("Automatic access is off.");
  const win = background ? null : await chrome.windows.getLastFocused();
  const tab = await chrome.tabs.get(s.tabId);
  if (!live(s) || tab.id !== s.tabId || automatic.owner(tab.id) !== s) throw Error("Sharing ended.");
  if (!workflows.check(s.origin)) throw new PageUnavailable("The site is blocked or access is paused.");
  if (originOf(tab.url) !== s.origin || (!dialog && tab.pendingUrl && originOf(tab.pendingUrl) !== s.origin)) {
    stop(s, "Sharing stopped when the site changed.");
    throw Error("Sharing ended.");
  }
  if (tab.incognito || tab.windowId !== s.windowId || tab.discarded || tab.frozen)
    throw new PageUnavailable("The shared tab moved, was discarded or is frozen. Ask the user to restore it.");
  // The last Chrome window may still report an active tab while the user
  // works in another app. This applies to every manual share as well as
  // foreground-only operations on an automatic task.
  if (!background && (!tab.active || tab.windowId !== win.id || win.state === "minimized" ||
      (win.focused === false && !await focusedPopup(s))))
    throw new PageUnavailable("This operation needs the shared tab in front. Ask the user to select it.");
  // A modern site can keep loading resources after its visible DOM is ready.
  // Reads use the document's actual readiness; writes wait for navigation to finish.
  if (!reading && (tab.status === "loading" || tab.pendingUrl)) throw new PageUnavailable(loadingMessage);
}

function send(s, message) {
  if (!live(s)) return;
  try { s.port.postMessage(message); }
  catch { stop(s, "Codex disconnected."); }
}

function finish(s, id, result, completedKind) {
  if (s.work !== id) return;
  noteView(s, completedKind, result.ok);
  s.upload = null;
  clearTimeout(s.pending?.timer);
  s.pending = null;
  s.work = null;
  s.foregroundWork = false;
  if (live(s)) {
    if (!result.ok) clearCursor(s);
    // A read can discover a sign-in form. Wait for its result before
    // announcing any read, then briefly retain successful short actions.
    if (!result.ok || result.data?.signIn || s.signInDocument) clearActivity(s, false);
    else {
      if (completedKind) beginActivity(s, completedKind, false);
      if (s.activity && !s.activity.timer)
        s.activity.timer = setTimeout(() => clearActivity(s), 900);
    }
    if (s.tabId) badge(s.tabId, s.recording?.active ? "REC" : s.inspector ? "DEV" : workflows.yolo(s) ? "YOLO" : "ON");
    const reply = extra => send(s, {type:"result", id, ...result, ...(extra ? {data:{...result.data, ...extra}} : {})});
    // A tab can appear just after its action, so the next result may carry it.
    // A large result has no room to spare and leaves it for the one after.
    if (result.ok && result.data && s.opened?.size && JSON.stringify(result.data).length < 60000)
      void automatic.openedTabs(s).then(reply, () => reply());
    else reply();
    notify();
  }
}

// Pin cleanup independently of the latest read. A slow dismissal must never
// clear feedback for a newer command or follow a tab across navigation.
function clearCursor(s) {
  const cursor = s.cursor;
  s.cursor = null;
  if (!cursor) return;
  void chrome.scripting.executeScript({
    target:{tabId:cursor.tabId,documentIds:[cursor.doc]}, world:"ISOLATED",
    func:token => { globalThis.__codexCompanionCursor?.clear(token); }, args:[cursor.token],
  }).catch(() => {}); // The document may have already closed or lost access.
}

function canShowCursor(s, phase, command) {
  return cursorEnabled() && !s.recording?.active && !s.signInDocument && !command.signIn &&
    (phase === "scroll" || (phase === "apply" &&
      ["click","fill","select_option","computer","upload"].includes(command.op)));
}

async function inject(s, phase, command, background = inBackground(s, command), pin) {
  // Like a text read, a background capture only needs a ready document.
  await verify(s, phase === "read" || phase === "viewport" || (background && command.op === "screenshot"), background);
  const doc = s.documentId;
  if (phase !== "read" && !doc)
    throw new PageUnavailable(command.region ? "Use tab_regions to choose a fresh pane." : "Use tab_read to get fresh controls before this action.");
  if (!live(s) || s.work !== command.id) throw Error("Sharing ended.");
  const allowSignIn = workflows.yolo(s);
  if (command.signIn && (!allowSignIn || command.origin !== s.origin || s.signInDocument !== doc ||
      s.inspector || s.recording)) throw new PageUnavailable("Read the intended sign-in form in YOLO first.");
  pin?.check();
  const pinnedDoc = pin?.doc;
  const target = phase === "read" && !pinnedDoc ? {tabId:s.tabId, frameIds:[0]} : {tabId:s.tabId, documentIds:[doc]};
  if (canShowCursor(s,phase,command) && s.effectsDoc !== doc) {
    // Loading the packaged renderer never touches the DOM. Do this once per
    // document, then repeat session checks before dispatching the real action.
    try {
      const [loaded] = await chrome.scripting.executeScript({target,world:"ISOLATED",files:["effects.js"]});
      if (loaded?.documentId === doc && loaded.frameId === 0) s.effectsDoc = doc;
    } catch { /* An optional visual may be unavailable on a restricted page. */ }
    await verify(s, false, background);
    if (!live(s) || s.work !== command.id || s.documentId !== doc || s.tabId !== target.tabId)
      throw new PageUnavailable("The shared document changed.");
  }
  let effectToken = null;
  if (s.effectsDoc === doc && canShowCursor(s,phase,command)) {
    effectToken = crypto.randomUUID();
    s.cursor = {token:effectToken,doc,tabId:s.tabId};
  }
  // Neither the file path nor executable code comes from the calling tool.
  const answers = await scripted(s, {
    target, world:"ISOLATED", func:phase === "scroll" ? moveViewport : operatePage, args:phase === "scroll" ?
      [{origin:s.origin, sessionKey:s.key, command, background, effectToken}] :
      [s.origin, s.key, phase, command, allowSignIn, background, effectToken]
  });
  if (!answers) {
    if (phase !== "apply") throw new PageUnavailable(dialogMessage);
    return {ok:true,data:{dialog:true, note:"The action opened a page dialog. Answer it with tab_dialog, then read the page. Do not repeat the action."}};
  }
  const [answer] = answers;
  if (!live(s) || s.work !== command.id || !answer || answer.frameId !== 0 ||
      !answer.documentId || (doc && (pinnedDoc || phase !== "read") && answer.documentId !== doc)) throw Error("Read the shared tab again.");
  if (!answer.result?.ok) {
    clearCursor(s);
    // A refused page may hold protected fields. Draw nothing on it.
    if (phase === "read" && answer.result?.error !== loadingMessage) void removeHud(s);
    return {ok:false,error:answer.result?.error || "This page is unavailable for sharing."};
  }
  if (phase === "read" || phase === "viewport") {
    await verify(s, true, background);
    // Navigation can invalidate a document while Chrome resolves either
    // injection or the trailing verification. Never restore that stale ID.
    pin?.check();
    if (!live(s) || s.work !== command.id || (phase === "viewport" && s.documentId !== doc))
      throw Error("The shared document changed.");
    s.documentId = answer.documentId;
    s.signInDocument = answer.result.data?.signIn ? answer.documentId : null;
    if (s.signInDocument) cleanup(s);
  }
  return answer.result;
}

// Everything an added tool may use. Each helper rechecks the session, so a
// stop, navigation or tab switch during an await ends the work.
function context(s, command) {
  const doc = s.documentId;
  const background = inBackground(s, command);
  // A dialog can open before any read, and survives the loading state that
  // clears the document. It is pinned by its own identity instead.
  const dialog = command.op === "dialog", tabId = s.tabId;
  const valid = () => live(s) && s.work === command.id && !workflows.paused &&
    (dialog ? s.tabId === tabId : !!doc && s.documentId === doc);
  const demand = () => { if (!valid()) throw new PageUnavailable("The page changed. Read the shared tab again."); };
  return {
    s, valid, background, yolo:workflows.yolo(s), scripts:preferences.allowScripts,
    origin:s.origin, tabId:s.tabId, documentId:doc,
    url:async () => (await chrome.tabs.get(tabId)).url,
    allowed:site => workflows.check(site),
    // Confirm tab, origin, policy and (for manual shares) foreground.
    async verify() { await verify(s, dialog, background, dialog); demand(); },
    // Trusted input and capture. The link stays open until the task ends.
    async link(reading = false) { await verify(s, reading, background); demand(); return openLink(s, "input", valid); },
    // Watch for dialogs without asking the page to behave as focused.
    async watch() { await this.verify(); return openLink(s, "dialog", valid); },
    // Run operatePage in the pinned document. phase "probe" is read-only.
    // Its checks follow the calling tool's background rule, not their own name.
    page:(phase, request) => inject(s, phase, {...request, id:command.id}, background),
    // Run one packaged function in the pinned document, or in one frame.
    async call(func, args = [], target = {documentIds:[doc]}, world = "ISOLATED", options = {}) {
      await verify(s, false, background); demand();
      const answers = await scripted(s, {...options, target:{tabId:s.tabId,...target}, world, func, args});
      if (!answers) throw new PageUnavailable("This opened a page dialog. Answer it with tab_dialog, then check the page. Do not repeat the action.");
      demand();
      return answers;
    },
    // Hide the HUD around a capture, or trusted input with {input:true}.
    unobstructed:(run, options) => unobstructed(s, run, options),
    // Show the agent cursor at a point that the caller has already checked.
    draw:(kind, point, destination, box) => {
      notePoint(s, point, destination);
      return drawCursor(s, doc, kind, point, destination, box);
    },
  };
}

async function drawCursor(s, doc, kind, point, destination = null, box = null) {
  if (!cursorEnabled() || s.recording?.active || s.signInDocument || s.documentId !== doc || s.link?.dialog) return;
  const target = {tabId:s.tabId, documentIds:[doc]};
  try {
    if (s.effectsDoc !== doc) {
      const [loaded] = await chrome.scripting.executeScript({target,world:"ISOLATED",files:["effects.js"]});
      if (loaded?.documentId !== doc) return;
      s.effectsDoc = doc;
    }
    if (!live(s) || s.documentId !== doc) return;
    const token = crypto.randomUUID();
    s.cursor = {token,doc,tabId:s.tabId};
    await chrome.scripting.executeScript({target, world:"ISOLATED",
      func:(token, ...cue) => { globalThis.__codexCompanionCursor?.arm(token)?.(...cue); },
      args:[token, kind, point, destination, box]});
  } catch { /* A visual never changes the result of an action. */ }
}

async function saveFile(s,url,filename) {
  if (!chrome.downloads || !await chrome.permissions.contains({permissions:["downloads"]}))
    throw Error("Download permission required.");
  if (!live(s) || !workflows.check(s.origin)) throw Error("Session ended.");
  await chrome.downloads.download({url,filename,saveAs:!workflows.yolo(s),conflictAction:"uniquify"});
  return {ok:true,data:{saved:true,status:"save_requested"}};
}

// Models shrink larger images themselves, which would skew click coordinates.
const shot = {edge:2000, tokens:4784, bytes:90000, zoom:3, saved:1440, margin:4};
const movedMessage = "The page kept changing during capture. Wait a moment, then take the screenshot again.";
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// An open dialog blocks page scripts. Give up before the bridge does.
async function bounded(work, ms = 6000) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() =>
    reject(new PageUnavailable("The page did not respond. A dialog may be open. Check tab_dialog, then try again.")), ms); });
  try { return await Promise.race([work, late]); }
  finally { clearTimeout(timer); }
}

// A mutation only prompts another protected read. A literal search can
// match page text, while action follow-ups require an exact usable control.
async function controlRead(s, command) {
  const {id,query,timeoutMs,literalWait} = command;
  const until = performance.now()+timeoutMs;
  const normalize = text => text.normalize("NFC").trim().replace(/\s+/gu," ").toLowerCase();
  const label = literalWait ? null : normalize(query);
  const read = {id,op:"read",query:literalWait ? query : query.trim().replace(/\s+/gu," ")};
  const background = inBackground(s,read);
  const tabId = s.tabId, revision = s.navigationRevision;
  const pin = {
    doc:null,
    check() {
      if (!live(s) || s.work !== id || s.tabId !== tabId || s.navigationRevision !== revision ||
          (this.doc && s.documentId !== this.doc))
        throw new PageUnavailable("The document changed during the wait. Read the tab again.");
    },
  };
  let result = await inject(s,"read",read,background,pin);
  for (let i=0; i<5 && result.error === loadingMessage; i++) {
    pin.check();
    const remaining = until-performance.now();
    if (remaining < 30) break;
    await pause(Math.min(remaining, 50 * 2**i, 250));
    pin.check();
    result = await inject(s,"read",read,background,pin);
  }
  if (!result.ok) return result;
  const doc = s.documentId;
  if (!doc) throw new PageUnavailable("The tab changed. Read it again.");
  pin.doc = doc;
  // Browser timers can be throttled. Bound each observer on the worker too.
  // Limit the total scans even on pages animating on every frame.
  const maxProbes = 32, maxWindow = 400;
  for (let probe=0; ; probe++) {
    pin.check();
    const view = result.data;
    const finishRead = controlState => ({ok:true,data:literalWait
      ? {...view,timedOut:controlState==="timeout" || controlState==="busy"}
      : {...view,controlState}});
    if (view.signIn) return finishRead("sign_in");
    if (view.origin !== s.origin || !Array.isArray(view.controls))
      throw new PageUnavailable("The requested control could not be verified.");
    if (literalWait) {
      // The page reader has already filtered this view by the literal query.
      if (view.text || view.controls.length || view.unavailable?.length || view.rowCount)
        return finishRead("matched");
    } else {
      const hits = view.controls.filter(row=>row.ref && typeof row.label === "string" &&
        normalize(row.label) === label && !row.disabled);
      if (hits.length > 1) return finishRead("ambiguous");
      if (hits.length === 1) return finishRead(view.truncated ? "partial" : "ready");
    }
    const remaining = Math.floor(until-performance.now());
    if (remaining < 20) return finishRead("timeout");
    if (probe >= maxProbes) return finishRead("busy");
    const windowMs = Math.min(remaining,maxWindow,60 * 2**Math.min(probe,3));
    const start = performance.now();
    // A noisy document must not spend all literal probes early and report
    // a timeout before the requested deadline. Reserve one final read.
    const reserve = literalWait ? remaining - (maxProbes-probe-1)*maxWindow : 0;
    const floor = Math.min(windowMs,Math.max(probe < 4 ? 24 : 90,reserve));
    await verify(s,true,background);
    pin.check();
    let timer;
    try {
      await Promise.race([
        chrome.scripting.executeScript({target:{tabId,documentIds:[doc]},world:"ISOLATED",
          injectImmediately:true,func:waitForChange,args:[s.origin,windowMs]}),
        new Promise(resolve=>{timer=setTimeout(resolve,windowMs);}),
      ]);
    } finally { clearTimeout(timer); }
    const rest = floor-(performance.now()-start);
    if (rest > 0) await pause(rest);
    pin.check();
    result = await inject(s,"read",read,background,pin);
    if (!result.ok) return result;
  }
}

// The guarded read phase that text reads use. It refuses protected pages.
async function pinCapture(s, command) {
  const request = {op:"screenshot",id:command.id};
  let result = await bounded(inject(s, "read", request));
  for (let tries = 0; tries < 5 && result.error === loadingMessage; tries++) {
    await pause(250);
    result = await bounded(inject(s, "read", request));
  }
  return result;
}

// What must be covered right now, with the facts that have to hold still.
async function measure(s, command) {
  const top = await bounded(inject(s, "prepare", {op:"screenshot",id:command.id}));
  if (!top.ok) return top;
  const {viewport, scroll, dpr, boxes, frames, children, others} = top.data;
  const zoom = await bounded(chrome.tabs.getZoom(s.tabId));
  let answers = [];
  if (frames.length) {
    try {
      answers = await bounded(chrome.scripting.executeScript({target:{tabId:s.tabId,allFrames:true},
        world:"ISOLATED", injectImmediately:true, func:operatePage,
        args:[s.origin,s.key,"frame",{op:"screenshot"},false,true]}), 3000);
    } catch { /* Every frame stays covered. */ }
  }
  const inner = answers.filter(answer => answer.frameId !== 0);
  const safe = answer => !!answer?.result?.ok && answer.result.data.safe && workflows.check(answer.result.data.origin);
  // Either every frame in the tab answered and is clear, or each one has to be
  // traced to its element through same-origin parents.
  // Counts only prove anything when every document host is a plain frame.
  const complete = !others && inner.every(safe) && inner.every(answer => !answer.result.data.others) &&
    new Set(inner.map(answer => answer.documentId)).size === inner.length &&
    inner.length === inner.reduce((sum, answer) => sum + answer.result.data.children, children);
  const paths = new Map(inner.filter(answer => answer.result?.data?.path)
    .map(answer => [JSON.stringify(answer.result.data.path), answer]));
  const clear = path => {
    const answer = paths.get(JSON.stringify(path));
    return safe(answer) && !answer.result.data.others && Array.from({length:answer.result.data.children}, (_, index) => index)
      .every(index => clear([...path, [index, answer.result.data.children]]));
  };
  const covered = frames.filter(frame => !complete && !clear([[frame.index, children]])).map(frame => frame.box);
  // Anything that moved, grew or appeared between measurements counts.
  return {ok:true, viewport, scroll, dpr, zoom, boxes:[...boxes,...covered],
    still:JSON.stringify([viewport, scroll, dpr, zoom, children, others,
      inner.map(answer => answer.documentId).sort(), boxes, frames.map(frame => frame.box), covered])};
}

function imageScale(width, height, most) {
  let scale = Math.min(most, shot.edge / width, shot.edge / height);
  // Vision models count 28 pixel patches.
  while (Math.ceil(width * scale / 28) * Math.ceil(height * scale / 28) > shot.tokens) scale *= 0.99;
  return scale;
}

// Covers carry a word, hatching and an outline, so they never rely on colour.
function cover(context, x, y, width, height) {
  context.save();
  context.beginPath();
  context.rect(x, y, width, height);
  context.fillStyle = "#202020";
  context.fill();
  context.clip();
  context.strokeStyle = "#6e6e6e";
  context.lineWidth = 2;
  context.beginPath();
  for (let at = -height; at < width; at += 10) {
    context.moveTo(x + at, y + height);
    context.lineTo(x + at + height, y);
  }
  context.stroke();
  context.strokeStyle = "#ffffff";
  context.strokeRect(x + 1, y + 1, width - 2, height - 2);
  const size = Math.min(14, height - 4);
  if (size >= 8 && width >= size * 4) {
    context.fillStyle = "#202020";
    context.fillRect(x + width / 2 - size * 2, y + (height - size) / 2 - 1, size * 4, size + 2);
    context.fillStyle = "#ffffff";
    context.font = "bold " + size + "px sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText("Hidden", x + width / 2, y + height / 2);
  }
  context.restore();
}

async function captureTab(s, command) {
  // A reviewed capture covers only the document that the user approved.
  const approved = workflows.yolo(s) ? null : s.documentId;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const pinned = await pinCapture(s, command);
      if (!pinned.ok) return pinned;
      if (approved && s.documentId !== approved) return {ok:false,error:"The page changed. Take the screenshot again."};
      const ctx = context(s, command);
      const fresh = !s.link;
      const link = await ctx.link(true);
      // Chrome's debugging banner resizes the page as it appears.
      if (fresh) await pause(300);
      // The HUD stays out of the way for both measurements and the pixels.
      const taken = await ctx.unobstructed(async () => {
        const before = await measure(s, command);
        if (!before.ok) return {result:before};
        const [vw, vh] = before.viewport;
        const {x=0, y=0, width=vw, height=vh} = command;
        if (x + width > vw || y + height > vh)
          return {result:{ok:false,error:"Choose a rectangle inside the viewport."}};
        const zoom = command.width !== undefined;
        const scale = command.save ? Math.min(zoom ? shot.zoom : before.dpr, shot.saved / width, shot.saved / height)
          : imageScale(width, height, zoom ? shot.zoom : 1);
        // Render again only when the screen lacks the detail. A clip mixes units
        // under page zoom, so zoomed pages are cropped from the viewport.
        const sharper = zoom && before.zoom === 1 && scale > before.dpr;
        const {data} = await link.send("Page.captureScreenshot", {format:"jpeg", quality:92, ...(sharper ? {clip:{
          x:before.scroll[0] + x, y:before.scroll[1] + y, width, height, scale:scale / before.dpr}} : {})}, 8000);
        const after = await measure(s, command);
        if (!after.ok) return {result:after};
        return {before, after, data, sharper, scale, region:[x,y,width,height]};
      });
      if (taken.result) return taken.result;
      const {before, after, data, sharper, scale, region} = taken;
      if (before.still !== after.still) { await pause(250); continue; }
      await verify(s, true, true);
      if (!ctx.valid()) throw new PageUnavailable(movedMessage);
      const bitmap = await createImageBitmap(await (await fetch("data:image/jpeg;base64," + data)).blob());
      try {
        // Coordinates and covers both rely on knowing what the pixels show.
        const [across, down] = sharper ? [region[2] * scale, region[3] * scale]
          : before.viewport.map(side => side * before.dpr);
        if (Math.abs(bitmap.width - across) > 2 || Math.abs(bitmap.height - down) > 2)
          throw new PageUnavailable("Chrome returned an unexpected image size. Take the screenshot again, or turn off device emulation in DevTools.");
        return await encode(s, command, ctx, bitmap, {viewport:before.viewport, region, sharper, scale,
          boxes:[...before.boxes,...after.boxes]});
      } finally { bitmap.close(); }
    } catch (error) {
      if (!live(s) || s.work !== command.id) throw error;
      if (error instanceof LinkError) return {ok:false,error:error.message.startsWith("Chrome did not confirm")
        ? "Chrome did not return a screenshot. Try tab_screenshot again." : error.message};
      // A capture changes nothing, so a page that moved gets one more try.
      if (attempt) return {ok:false,error:error instanceof PageUnavailable ? error.message : movedMessage};
      await pause(250);
    }
  }
  return {ok:false,error:movedMessage};
}

// Cover every box that reaches the drawn region, for screenshots and
// recordings alike. Boxes are CSS pixels. Returns how many were covered.
function paintCovers(draw, boxes, [x, y, width, height], kx, ky) {
  const m = shot.margin;
  const unique = [...new Map(boxes.map(box => [box.join(), box])).values()];
  const covered = unique.map(([bx,by,bw,bh]) => [bx - m, by - m, bw + 2 * m, bh + 2 * m])
    .filter(([bx,by,bw,bh]) => bx < x + width && bx + bw > x && by < y + height && by + bh > y);
  for (const [bx,by,bw,bh] of covered) {
    const left = Math.floor((bx - x) * kx), top = Math.floor((by - y) * ky);
    cover(draw, left, top, Math.ceil((bx - x + bw) * kx) - left, Math.ceil((by - y + bh) * ky) - top);
  }
  return covered.length;
}

async function encode(s, command, ctx, bitmap, {viewport, region, sharper, scale, boxes}) {
  const [x, y, width, height] = region;
  // Without a clip the bitmap is the whole viewport in device pixels.
  const source = sharper ? [0, 0, bitmap.width, bitmap.height] : [x * bitmap.width / viewport[0],
    y * bitmap.height / viewport[1], width * bitmap.width / viewport[0], height * bitmap.height / viewport[1]];
  for (const factor of [1, 0.85, 0.7, 0.55, 0.4, 0.3]) {
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale * factor)),
      Math.max(1, Math.round(height * scale * factor)));
    const draw = canvas.getContext("2d");
    draw.imageSmoothingQuality = "high";
    draw.drawImage(bitmap, ...source, 0, 0, canvas.width, canvas.height);
    const kx = canvas.width / width, ky = canvas.height / height;
    const covered = paintCovers(draw, boxes, region, kx, ky);
    // Lower the quality before the size, which keeps coordinates exact.
    for (const quality of command.save ? [0.85] : factor === 1 ? [0.75, 0.6, 0.45, 0.35] : [0.55, 0.35]) {
      const blob = await canvas.convertToBlob({type:"image/jpeg", quality});
      if (!command.save && blob.size > shot.bytes) continue;
      const jpeg = base64(new Uint8Array(await blob.arrayBuffer()));
      if (!ctx.valid()) throw new PageUnavailable(movedMessage);
      if (command.save) return saveFile(s, "data:image/jpeg;base64," + jpeg, "Codex-screenshot.jpg");
      return {ok:true,data:{width:canvas.width, height:canvas.height, viewport,
        scale:Math.round(kx * 10000) / 10000, ...(command.width !== undefined ? {region} : {}),
        covered, jpeg}};
    }
  }
  return {ok:false,error:"Could not capture a bounded screenshot. Choose a smaller rectangle."};
}

async function capture(s, command) {
  if (inBackground(s, command)) return captureTab(s, command);
  const doc = s.documentId;
  const safe = await inject(s, "prepare", command);
  if (!safe.ok || !doc || s.documentId !== doc) return {ok:false,error:"Read the intended tab again."};
  const data = await unobstructed(s, () => chrome.tabs.captureVisibleTab(s.windowId, {format:"jpeg",quality:75}));
  const after = await inject(s, "prepare", command);
  if (!after.ok || s.documentId !== doc || !live(s)) return {ok:false,error:"The tab changed during capture."};
  const bitmap = await createImageBitmap(await (await fetch(data)).blob());
  try {
    const [vw,vh]=safe.data.viewport;
    const {x=0,y=0,width=vw,height=vh}=command;
    if (x+width>vw || y+height>vh) return {ok:false,error:"Choose a rectangle inside the viewport."};
    const sx=bitmap.width/vw, sy=bitmap.height/vh;
    for (const max of [1440,1024,720,480]) {
      const scale = Math.min(sx,sy,max/width,max/height);
      const canvas = new OffscreenCanvas(Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)));
      canvas.getContext("2d").drawImage(bitmap,x*sx,y*sy,width*sx,height*sy,0,0,canvas.width,canvas.height);
      const blob = await canvas.convertToBlob({type:"image/jpeg",quality:0.72});
      if (!command.save && blob.size > 90000) continue;
      const jpeg = base64(new Uint8Array(await blob.arrayBuffer()));
      if (!live(s) || s.documentId !== doc) break;
      if (command.save) return saveFile(s,"data:image/jpeg;base64,"+jpeg,"Codex-screenshot.jpg");
      return {ok:true,data:{width:canvas.width,height:canvas.height,viewport:[vw,vh],
        scale:Math.round(canvas.width/width*10000)/10000,
        ...(command.width !== undefined ? {region:[x,y,width,height]} : {}),jpeg}};
    }
    return {ok:false,error:"Could not capture a bounded screenshot."};
  } finally { bitmap.close(); }
}

// The one frame source for recordings. It checks the page before and after the
// pixels are taken. Automatic tasks are captured in the background, with the
// same covers as a screenshot. Nothing uncovered is ever stored.
async function grab(s, pin) {
  const refused = answer => ({status:answer?.data?.signIn ||
    /^This page (contains a protected field|is unavailable for sharing)/.test(answer?.error ?? "") ? "stop" : "skip"});
  // A frame belongs to no command. If one starts or ends during the capture,
  // the page checks throw, so take the frame once more.
  for (let attempt = 0; attempt < 2; attempt++) {
    const work = s.work;
    try {
      if (!live(s) || workflows.paused || s.signInDocument ||
          !workflows.check(pin.origin) || (s.tabId && s.tabId !== pin.tabId)) return {status:"stop"};
      // A task has no tab or origin while its own navigation settles.
      if (!s.tabId) return {status:pin.doc ? "stop" : "skip"};
      if (s.origin !== pin.origin) return {status:"stop"};
      const doc = s.documentId;
      // A manual share stays on the document it started on.
      if (pin.doc && doc !== pin.doc) return {status:"stop"};
      if (!doc) return {status:"skip"};
      const same = () => live(s) && s.documentId === doc && s.tabId === pin.tabId;
      const frame = s.channel ? await coveredFrame(s, work, same, refused) : await visibleFrame(s, pin, same, refused);
      return frame.status !== "ok" || same() ? frame : {status:"skip"};
    } catch {
      if (s.work === work) break;
    }
  }
  return {status:"skip"};
}

async function coveredFrame(s, id, same, refused) {
  const command = {id, op:"screenshot"};
  const taken = await unobstructed(s, async () => {
    const before = await measure(s, command);
    if (!before.ok) return {refusal:before};
    if (!same()) return {};
    const link = await openLink(s, "input", same);
    const {data} = await link.send("Page.captureScreenshot",
      {format:"jpeg",quality:92,optimizeForSpeed:true,captureBeyondViewport:false}, 8000);
    const after = await measure(s, command);
    if (!after.ok) return {refusal:after};
    // Anything that moved or appeared could sit outside its cover.
    return before.still === after.still ? {before, after, data} : {};
  });
  if (taken.refusal) return refused(taken.refusal);
  if (!taken.data) return {status:"skip"};
  const {before, after, data} = taken;
  const bitmap = await createImageBitmap(await (await fetch("data:image/jpeg;base64," + data)).blob());
  try {
    const [vw, vh] = before.viewport;
    // Covers rely on knowing what the pixels show.
    if (Math.abs(bitmap.width - vw * before.dpr) > 2 || Math.abs(bitmap.height - vh * before.dpr) > 2)
      return {status:"skip"};
    const scale = Math.min(1, 800 / vw, 800 / vh);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(vw * scale)), Math.max(1, Math.round(vh * scale)));
    const draw = canvas.getContext("2d");
    draw.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    paintCovers(draw, [...before.boxes, ...after.boxes], [0, 0, vw, vh], canvas.width / vw, canvas.height / vh);
    const blob = await canvas.convertToBlob({type:"image/jpeg", quality:0.85});
    return {status:"ok", viewport:before.viewport,
      url:"data:image/jpeg;base64," + base64(new Uint8Array(await blob.arrayBuffer()))};
  } finally { bitmap.close(); }
}

// A one-tab share records what is in front, under the strict page gate.
async function visibleFrame(s, pin, same, refused) {
  const check = async () => {
    await verify(s);
    const [answer] = await chrome.scripting.executeScript({target:{tabId:pin.tabId,documentIds:[pin.doc]},
      world:"ISOLATED", func:operatePage, args:[pin.origin,s.key,"prepare",{op:"screenshot"}]});
    return answer?.frameId === 0 ? answer.result : null;
  };
  const before = await check();
  if (!before?.ok) return refused(before);
  if (!same()) return {status:"skip"};
  const url = await unobstructed(s, () => chrome.tabs.captureVisibleTab(s.windowId, {format:"jpeg",quality:70}));
  const after = await check();
  return after?.ok ? {status:"ok", url, viewport:before.data.viewport} : refused(after);
}

async function gif(s,command) {
  if (command.action === "export") {
    const rec=s.recording;
    if (!rec) return {ok:false,error:"There is no recording to export. Start a new one."};
    if (leftSite(s, s.origin))
      return {ok:false,error:"The site changed, so the recording was discarded. Start a new one."};
    if (rec.active) return {ok:false,error:"Stop the recording before exporting."};
    let made;
    try { made = await exportGif(rec, command, () => live(s) && s.recording === rec); }
    catch (error) { return {ok:false,error:error.message}; }
    const {bytes, ...report} = made;
    const saved = await saveFile(s,"data:image/gif;base64,"+base64(bytes),"Codex-demo.gif");
    Object.assign(saved.data, report, {bytes:bytes.length});
    return saved;
  }
  const pin = {tabId:s.tabId, origin:s.origin, doc:s.channel ? null : s.documentId};
  if (!s.documentId) return {ok:false,error:"Read the intended tab again."};
  // Recorded frames stay clean. An automatic task hides its display around each
  // frame, so Stop stays on the page. A one-tab share hides it for the whole recording.
  s.hudOff = !s.channel;
  try {
    if (s.hudOff) await hudWithin(removeHud(s)).catch(() => { throw new PageUnavailable("The page did not respond. Read it again."); });
    await recordDemo(s, () => grab(s, pin), () => {
      if (live(s) && s.tabId) badge(s.tabId,"ON");
      notify();
    });
  } finally { s.hudOff = false; syncHud(s); }
  return {ok:true,data:{recording:true,maxFrames:50}};
}

async function perform(s,command) {
  if (isExtra(command.op)) return extraTools[command.op].run(context(s,command),command);
  if (command.op === "screenshot") return capture(s,command);
  if (command.op === "gif") return gif(s,command);
  if (command.op === "shortcut_run") {
    const {tabId, origin, documentId, navigationRevision} = s;
    const canLaunch = () => live(s) && s.work === command.id && s.tabId === tabId &&
      automatic.owner(tabId) === s && s.origin === origin && workflows.check(origin) &&
      s.documentId === documentId && s.navigationRevision === navigationRevision;
    await verify(s);
    const result = await workflows.runShortcut(command.shortcut,false,command.approvedPrompt,canLaunch);
    // The new CLI conversation needs to select this tab. Retire the calling
    // conversation's references and its right to close the handed-off tab.
    if (canLaunch()) {
      s.created.delete(tabId);
      s.tabs.clear();
      automatic.release(s);
    }
    return {ok:true,data:{...result, state:"connected",tabReleased:true}};
  }
  if (command.op === "resize") {
    await verify(s);
    const win=await chrome.windows.update(s.windowId,{width:command.width,height:command.height});
    s.documentId=null;
    return {ok:true,data:{width:win.width,height:win.height}};
  }
  const result=await inject(s,"apply",command);
  if (command.op === "download" && result.ok) {
    if (originOf(result.data.url)!==s.origin) throw Error();
    return saveFile(s,result.data.url);
  }
  return result;
}

// These never change the page, so a tab that appears meanwhile is the user's.
const passiveOps = new Set(["screenshot","gif","resize","download","shortcut_run"]);
// A tab that took input may hold a draft, so tidying never closes it.
const pointing = ["hover","scroll","scroll_to"];
function noteWrite(s, {op, action}) {
  if (s.channel && ["click","fill","select_option","form","upload","script","computer","pixel","dialog"].includes(op) &&
      !pointing.includes(action)) s.keep.add(s.tabId);
}

async function apply(s, command) {
  const recorded = s.recording?.active ? await noteAction(s, command, actionKind(command)) : null;
  s.acting = !passiveOps.has(command.op);
  noteWrite(s, command);
  try {
    let result;
    try { result = await perform(s,command); }
    finally {
      if (s.acting) s.actedAt = Date.now();
      s.acting = false;
    }
    finish(s, command.id, result);
    recorded?.(result.ok);
  }
  catch (error) {
    // These describe a known state. Anything else stays an unknown outcome.
    if (error instanceof LinkError || (error instanceof PageUnavailable &&
        (isExtra(command.op) || error.message === dialogMessage))) {
      finish(s, command.id, {ok:false,error:error.message});
      return;
    }
    const captureFailed = (command.op === "screenshot" && !command.save) ||
      (command.op === "gif" && command.action === "start");
    finish(s, command.id, {ok:false,error:captureFailed
      ? "Capture unavailable. Check the selected tab and click the extension icon for temporary capture access."
      : "Outcome unknown. The action may have occurred. Read the page and verify before repeating it."});
  }
}

async function readGroup(s,command) {
  if (!s.channel || !Number.isInteger(s.group)) return {ok:false,error:"Create a Codex group with tab_open first."};
  const candidates = await chrome.tabs.query({groupId:s.group,windowType:"normal"});
  const pages=[];
  for (const tab of candidates.slice(0,8)) {
    const site=originOf(tab.url);
    const owner=automatic.owner(tab.id);
    if (!live(s) || tab.incognito || tab.discarded || tab.frozen || tab.pendingUrl ||
        !workflows.check(site) || (owner && owner!==s)) continue;
    try {
      // Background access is read-only, tied to this specific group. Never
      // change the selected tab, issue references or reuse a previous snapshot.
      const [answer]=await chrome.scripting.executeScript({
        target:{tabId:tab.id,frameIds:[0]},world:"ISOLATED",func:operatePage,
        args:[site,s.key,"read",{op:"group",query:command.query}]});
      const after=await chrome.tabs.get(tab.id);
      if (answer?.frameId===0 && answer.result?.ok && (!automatic.owner(tab.id) || automatic.owner(tab.id)===s) && after.groupId===s.group && after.url===tab.url &&
          !after.pendingUrl && live(s) && workflows.check(site)) pages.push(answer.result.data);
    } catch { /* Closed, restricted or removed during the read. */ }
  }
  return {ok:true,data:{pages,truncated:pages.length<candidates.length}};
}

async function prepare(s,command) {
  if (isExtra(command.op)) return extraTools[command.op].prepare(context(s,command),command);
  if (command.op === "shortcut_run") {
    if (!s.channel) return {ok:false,error:"Use automatic access to run saved shortcuts."};
    await verify(s);
    const item=(await workflows.shortcuts()).find(row => row.id === command.shortcut);
    if (!item) return {ok:false,error:"Unknown shortcut."};
    command.approvedPrompt=item.prompt;
    return {ok:true,data:{label:item.name,context:"Release this tab to a new panel conversation. " + item.prompt}};
  }
  if (command.op === "resize") {
    await verify(s);
    return {ok:true,data:{label:"Resize this window to "+command.width+" × "+command.height}};
  }
  if (command.op === "gif") {
    await verify(s, false, inBackground(s, command));
    const exporting=command.action==="export";
    return {ok:true,data:{label:exporting ? "Save GIF locally" : "Record this tab as a GIF, up to 50 frames",
      needsDownload:exporting,context:"Frames can contain private information."}};
  }
  // Credentials go to the pinned document only once, at dispatch.
  const proposal = command.signIn ? {op:command.op,id:command.id,origin:command.origin,
    ref:command.ref,signIn:command.signIn} : command;
  let prepared;
  if (command.op === "screenshot" && inBackground(s, command)) {
    // The capture runs every check itself. Only a review needs them twice.
    if (workflows.yolo(s)) prepared = {ok:true,data:{}};
    else {
      // No earlier read is needed. Pin the document through the guarded phase.
      const pinned = await pinCapture(s, command);
      if (!pinned.ok) return pinned;
      const found = await measure(s, command);
      prepared = found.ok ? {ok:true,data:{viewport:found.viewport, label:"Visible area of this tab",
        context:"Private fields and unchecked frames are covered. Other page content can be private."}} : found;
    }
  } else prepared = await inject(s,"prepare",proposal);
  if (command.op==="screenshot" && command.save && prepared.ok) {
    prepared.data.label="Save screenshot locally";
    prepared.data.needsDownload=true;
  }
  return prepared;
}

// Run a prepared action now, or hold it for the user's decision.
async function decide(s, command, prepared) {
  const {id, op} = command;
  beginActivity(s, actionKind(command));
  const mode = workflows.mode(s.origin);
  // File selection still requires the user's local picker. All actions
  // retain preparation, origin checks and document-pinned dispatch.
  if (workflows.yolo(s) && op !== "upload") {
    if (prepared.data.needsDownload && !await chrome.permissions.contains({permissions:["downloads"]}))
      throw new PageUnavailable("Chrome needs download permission. Use a reviewed save to grant it first.");
    if (!live(s) || s.work !== id) return;
    if (!workflows.check(s.origin)) throw new PageUnavailable("Access is paused or the site is blocked.");
    await apply(s, command);
    return;
  }
  if ((s.follow && mode !== "manual" && op === "click" && prepared.data.autoLink) ||
      // A form that submits to another site still needs a review.
      (s.channel && mode === "trusted" && !prepared.data.external &&
        (op === "fill" || (op === "form" && prepared.data.clicks === false) || op === "select_option" || prepared.data.disclosure))) {
    await apply(s, command);
    return;
  }
  const token = crypto.randomUUID();
  // A review covers the entire form, including values split across fields.
  const length = op === "form"
    ? command.fields.reduce((sum, field) => sum + (field.text ?? field.option ?? "").length, 0)
    : (command.text ?? command.code ?? "").length;
  const duration = ["fill","form","script","pixel"].includes(op) && length > 256 ? 75000 : 45000;
  s.pending = {command, preview:prepared.data, token, expiresAt:Date.now()+duration, timer:setTimeout(() => {
    finish(s, id, {ok:false,error:expiredMessage});
  }, duration)};
  badge(s.tabId, "?");
  notify();
  // A toolbar badge remains if Chrome cannot show a popup in this window.
  // A screenshot needs Chrome's activeTab grant from the toolbar gesture.
  workflows.alert(workflows.yolo(s)
    ? "Choose a file in Codex Shared Tab to attach it immediately."
    : "Select the task tab and open Codex Shared Tab to review the action.");
  if (!["screenshot","gif","upload"].includes(op)) {
    // Never display a review over an unrelated tab or another application.
    const win = await chrome.windows.getLastFocused();
    if (win.id === s.windowId && win.focused !== false && (await selected())?.id === s.tabId &&
        live(s) && s.pending?.token === token)
      chrome.action.openPopup({windowId:s.windowId}).catch(() => {});
  }
}

async function inView(s) {
  try {
    const tab = await chrome.tabs.get(s.tabId);
    return tab.active && (await chrome.windows.get(tab.windowId)).focused === true;
  } catch { return false; }
}

// The chat said its task is over. A lost connection, Stop or Cancel never gets
// here, so none of them is announced as finished. Access ends either way.
async function finishTask(s, {id, closeTabs, quiet}) {
  s.work = id;
  clearActivity(s);
  // Panel tasks announce their own end, and nobody needs telling about a page
  // that they are looking at.
  const announce = s.used && quiet !== true && !await inView(s);
  let data = {};
  try { data = await automatic.tidy(s, closeTabs === true); } catch { /* Tidying is optional. */ }
  if (!live(s)) return;
  send(s, {type:"result", id, ok:true, data});
  stop(s, "Task finished.");
  if (announce) workflows.alert("Your Chrome task has finished. The answer is in your chat.");
}

async function receive(s, message) {
  if (!live(s) || !message || typeof message !== "object") return;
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
  const {id, op, ref, text, query, direction, pixels, region, timeoutMs, option} = message;
  if (s.work) { send(s,{type:"result",id,ok:false,error:"Another shared-tab request is pending."}); return; }
  // These would hang behind a dialog. Choosing another tab leaves it open.
  if (s.link?.dialog && !["dialog","console","network","status","list","select","open","start","finish"].includes(op)) {
    send(s,{type:"result",id,ok:false,error:dialogMessage});
    return;
  }
  if (s.channel && op === "finish") { await finishTask(s, message); return; }
  if (s.channel && automatic.handles(op)) {
    s.work = id;
    if (op !== "status") clearActivity(s);
    const navigate = ["open","navigate","back","forward","reload"].includes(op);
    s.hudKind = navigate ? "navigate" : null;
    syncHud(s);
    try { finish(s, id, await automatic.manage(s, message), navigate ? "navigate" : null); }
    catch { finish(s, id, {ok:false,error:"Chrome could not confirm the result. Check tab_list before another action."}); }
    return;
  }
  if (isExtra(op)) {
    const command = parseExtra(message);
    if (!command) { send(s, {type:"result",id,ok:false,error:"Unsupported shared-tab request."}); return; }
    s.work = id;
    clearActivity(s);
    s.foregroundWork = !inBackground(s, command);
    s.hudKind = actionKind(command);
    syncHud(s);
    try {
      await Promise.all([workflows.ready, preferencesReady]);
      if (workflows.paused) throw new PageUnavailable("Access is paused.");
      // A dialog blocks page scripts, so its tool cannot read the page first.
      if (!s.documentId && op !== "dialog") throw new PageUnavailable("Use tab_read or tab_screenshot on the intended tab first.");
      if (s.documentId && s.signInDocument === s.documentId) throw new PageUnavailable("Finish signing in before using this tool.");
      const prepared = await prepare(s, command);
      if (!live(s) || s.work !== id) return;
      if (!prepared.ok) { finish(s, id, prepared); return; }
      // An observation is complete once prepared.
      if (prepared.done) { finish(s, id, {ok:true,data:prepared.data}, actionKind(command)); return; }
      await decide(s, command, prepared);
    } catch (error) {
      finish(s, id, {ok:false,error:error instanceof PageUnavailable || error instanceof LinkError
        ? error.message : "The shared page is unavailable. Select it and read again."});
    }
    return;
  }
  const targeted = ["click","fill","select_option","upload","computer","download"].includes(op);
  const scoped = ["read_region","read_messages","scroll_region","find","wait"].includes(op);
  const scrolling = op === "scroll" || op === "scroll_region";
  const allowed = new Set(["type","id","op"]);
  const extras = {debug:["action"],console:["query","pattern","errors","limit","clear"],network:["query","scope","errors","limit","clear"],
    upload:["imagesOnly"],download:[],computer:["action","key","to","x","y","shift","repeat"],page:["depth","limit"],text:["offset","limit","region","scope","query","snapshot"],
    group_read:["query"],resize:["width","height"],screenshot:["x","y","width","height","save"],locate:["query"],
    gif:["action","labels","clicks","progress","caption"],javascript:["expression"],shortcuts:[],shortcut_run:["shortcut"],scroll:["target"]};
  const extra = Object.hasOwn(extras,op) ? extras[op] : null;
  for (const key of extra ?? []) allowed.add(key);
  if (scoped) allowed.add("region");
  if (scrolling) { allowed.add("direction"); allowed.add("pixels"); }
  if (op === "wait" || (op === "read" && query !== undefined)) allowed.add("timeoutMs");
  if (op === "read" && query !== undefined && timeoutMs !== undefined && message.literalWait === true)
    allowed.add("literalWait");
  if (op === "find" || op === "read") allowed.add("query");
  if (targeted) allowed.add("ref");
  if (op === "select_option") allowed.add("option");
  const login = op === "fill" && "signIn" in message;
  if (login) { allowed.add("signIn"); allowed.add("origin"); }
  if (op === "fill" && message.signIn !== "chrome") allowed.add("text");
  const ordinary = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max &&
    value.isWellFormed() && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);
  const within = (n,min,max) => Number.isInteger(n) && n>=min && n<=max;
  const bounds=["x","y","width","height"].filter(key => key in message);
  if ((!extra && !scoped && !["read","scroll","fill","click","regions","diagnose","select_option","screenshot","tables","performance"].includes(op)) ||
      Object.keys(message).some(key => !allowed.has(key)) ||
      (op==="debug" && !["start","stop"].includes(message.action)) ||
      (op==="resize" && (!within(message.width,360,3840) || !within(message.height,320,2160))) ||
      (op==="screenshot" && bounds.length && (bounds.length!==4 || bounds.some(key => !within(message[key],["x","y"].includes(key)?0:1,10000)))) ||
      (op==="gif" && (!["start","stop","clear","export"].includes(message.action) ||
        ["labels","clicks","progress","caption"].some(key => key in message &&
          (message.action !== "export" || typeof message[key] !== "boolean")))) ||
      (op==="javascript" && !ordinary(message.expression,1024)) ||
      (op==="computer" && !["key","scroll_to","hover","drag","left_click","right_click","double_click","triple_click"].includes(message.action)) ||
      (op==="computer" && ((bounds.length && (bounds.length!==2 || bounds.some(key=>!within(message[key],0,10000)) ||
        ["key","scroll_to"].includes(message.action))) || ("shift" in message && typeof message.shift!=="boolean") ||
        (("key" in message)!==(message.action==="key")) || (("to" in message)!==(message.action==="drag")) ||
        ("repeat" in message && (!within(message.repeat,1,10) || !["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End","PageUp","PageDown"].includes(message.key))))) ||
      ("limit" in message && !within(message.limit,1,op==="page"?300:op==="text"?24000:100)) ||
      ("depth" in message && !within(message.depth,1,12)) || ("offset" in message && !within(message.offset,0,500000)) ||
      ["errors","clear","imagesOnly","save"].some(key => key in message && typeof message[key] !== "boolean") ||
      ("scope" in message && ("region" in message || !(op === "network" ? ["all"] : ["page","main"]).includes(message.scope))) ||
      ("pattern" in message && !compilePattern(message.pattern)) ||
      ("target" in message && message.target !== "page") ||
      ("snapshot" in message && (typeof message.snapshot !== "string" || !/^[0-9a-f]{64}$/.test(message.snapshot))) ||
      ((scoped || "region" in message) && (typeof region !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(region))) ||
      (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 5000)) ||
      (scrolling && (!["up","down","left","right","top","bottom"].includes(direction) ||
       (pixels !== undefined && (["top","bottom"].includes(direction) ||
        !Number.isInteger(pixels) || pixels < 1 || pixels > 10000)))) ||
      ((query !== undefined || op === "find" || op==="locate") && (!ordinary(query, 80) || !query.trim())) ||
      (op === "select_option" && !ordinary(option,140)) ||
      (targeted && (typeof ref !== "string" || !/^[\w-]{1,100}$/.test(ref))) ||
      (login && (!["chrome","username","password"].includes(message.signIn) || message.origin !== s.origin ||
        (message.signIn !== "chrome" && !ordinary(text,1024)))) ||
      (op === "fill" && message.signIn !== "chrome" && (typeof text !== "string" ||
        !ordinary(text.replace(/[\n\u200c\u200d]/g, " "), 32000) ||
        /[\p{C}\p{Z}]/u.test(text.replace(/[ \n\u200c\u200d]/g, ""))))) {
    send(s, {type:"result",id,ok:false,error:"Unsupported shared-tab request."});
    return;
  }
  s.work = id;
  clearActivity(s);
  s.foregroundWork = !inBackground(s, message);
  s.hudKind = actionKind(message);
  syncHud(s);
  const command = {id,op,...(targeted ? {ref} : {}), ...(op === "fill" && text !== undefined ? {text} : {}),
    ...(login ? {signIn:message.signIn,origin:message.origin} : {}),
    ...(op === "select_option" ? {option} : {}), ...(query !== undefined ? {query} : {})};
  for (const key of extra ?? []) if (key in message) command[key]=message[key];
  try {
    await Promise.all([workflows.ready, preferencesReady]);
    if (workflows.paused) throw new PageUnavailable("Access is paused.");
    if (op === "shortcut_run" && !s.tabId) {
      const selectedResult = await automatic.manage(s,{type:"command",id,op:"start"});
      if (!selectedResult.ok) { finish(s,id,selectedResult); return; }
    }
    if (op === "shortcuts") {
      const items=await workflows.shortcuts();
      finish(s,id,{ok:true,data:{shortcuts:items.map(({id,name,schedule})=>({id,name,scheduled:!!schedule}))}});
      return;
    }
    if (op === "group_read") { finish(s,id,await readGroup(s,command),actionKind(command)); return; }
    if (op === "gif" && ["stop","clear"].includes(command.action)) {
      finish(s,id,{ok:true,data:await recordingAction(s,command.action)});
      return;
    }
    if (["debug","console","network"].includes(op)) {
      if (op==="debug" && command.action==="stop") detach(s);
      else {
        await verify(s, false, inBackground(s, command));
        if (!s.documentId || s.signInDocument === s.documentId)
          throw new PageUnavailable("Read a non-sign-in page first.");
      }
      try {
        const doc=s.documentId;
        const data=await inspect(s,command,()=>live(s) && s.work===id && s.documentId===doc);
        finish(s,id,{ok:true,data},actionKind(command));
      } catch { finish(s,id,{ok:false,error:"Debugger unavailable. Read the tab and start tab_debug before inspecting logs."}); }
      return;
    }
    if (scoped) command.region = region;
    if (timeoutMs !== undefined) command.timeoutMs = timeoutMs;
    if (message.literalWait === true) command.literalWait = true;
    if ((scoped && !scrolling) || (op === "text" && region)) {
      const view = await inject(s, "viewport", command);
      finish(s, id, view, actionKind(command));
      return;
    }
    if (scrolling) {
      const doc = s.documentId;
      try {
        if (doc) beginActivity(s, actionKind(command));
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
        noteView(s, "scroll", view.ok);
        finish(s, id, view);
      } catch (error) { s.documentId = null; throw error; }
      return;
    }
    if (["read","regions","diagnose","tables","performance","text","page","locate"].includes(op)) {
      s.documentId = null;
      if (op === "read" && timeoutMs !== undefined) {
        finish(s,id,await controlRead(s,command),actionKind(command));
        return;
      }
      let result = await inject(s, "read", command);
      for (let tries = 0; tries < 5 && result.error === loadingMessage; tries++) {
        await new Promise(resolve => setTimeout(resolve, 250));
        result = await inject(s, "read", command);
      }
      if (op === "locate" && result.ok && result.data.controls && !result.data.controls.length && !result.data.unavailable) {
        // No control holds those exact words. Rank the ordinary read's safe
        // list against the description instead. These references are the new ones.
        s.documentId = null;
        const {query:description, ...plain} = command;
        result = await inject(s, "read", {...plain, op:"read"});
        if (result.ok) {
          const controls = rank(result.data.controls,description);
          result.data = {...result.data, text:"", rowCount:0, controls, ...(controls.length ? {} :
            {note:"No control matched. Use tab_read to list every control, or tab_screenshot to look at the page."})};
          delete result.data.unavailable;
        }
      }
      if (op === "diagnose" && result.ok) result.data.extensionVersion = extensionVersion;
      finish(s, id, result, actionKind(command));
      return;
    }
    const prepared = await prepare(s,command);
    if (!live(s)) return;
    if (!prepared.ok) { finish(s, id, prepared); return; }
    if (s.channel && !s.tabId) throw new PageUnavailable("Select a tab for review.");
    // Never place a credential in a review preview or a delayed action.
    if (login) {
      if (!workflows.yolo(s) || !prepared.data.signIn) throw new PageUnavailable("Sign-in requires YOLO.");
      await apply(s,command);
      return;
    }
    await decide(s, command, prepared);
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
    cleanup(s);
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
  if (name === "stop-all") { stopAll(); return; }
  if (name === "open-panel" && tab?.windowId) { chrome.sidePanel.open({windowId:tab.windowId}).catch(() => {}); return; }
  if (name !== "share-selected-tab" || !tab?.id || tab.incognito || !tab.active || session) return;
  const origin = originOf(tab.url);
  if (!origin) return;
  cancelQuick();
  quick = {tabId:tab.id, windowId:tab.windowId, origin, id:crypto.randomUUID(), timer:setTimeout(cancelQuick, 2500)};
  if (hostReady) requestQuick();
  else connectStandby();
});

async function popup(request) {
  if (request.ui === "access") {
    await automatic.refresh();
    return {ok:true};
  }
  if (request.ui === "offers") {
    if (hostReady) standby.postMessage({type:"offers"});
    return {ok:true};
  }
  if (request.ui === "stop") {
    stopAll();
    return {ok:true};
  }
  const tab = await selected();
  const origin = originOf(tab?.url);
  if (request.ui === "status") {
    // Before the pending review is read, so it cannot go stale while waiting.
    const tasks = await taskList();
    const s = automatic.owner(tab?.id) ?? session;
    const here = s && tab?.id === s.tabId && origin === s.origin;
    const pending = here && s.pending;
    return {ok:true, tabId:tab?.id, windowId:tab?.windowId, origin, shared:Boolean(here && s.ready), connecting:Boolean(here && !s.ready),
      elsewhere:Boolean(!here && sessions().length), reviewElsewhere:automatic.all().some(chat => chat.pending && chat.tabId !== tab?.id),
      hostReady, offers, notice:lastNotice,
      automatic:automatic.enabled, online:automatic.ready, chats:automatic.all().length,
      yolo:!!here && workflows.yolo(s), tasks,
      debugging:!!here && !!s.inspector, recording:!!here && !!s.recording?.active, paused:workflows.paused,
      pending:pending ? {token:pending.token, op:pending.command.op, text:pending.command.text, ...pending.preview,
        // What will run comes from the checked command, never from page-derived preview data.
        ...(isExtra(pending.command.op) ? {op:pending.command.op, text:pending.command.text} : {}),
        ...(pending.command.fields ? {fieldCount:pending.command.fields.length} : {}),
        ...(pending.command.action ? {action:pending.command.action} : {}),
        ...(pending.command.keys ? {keys:pending.command.keys, repeat:pending.command.repeat} : {}),
        ...(pending.command.op === "script" ? {code:pending.command.code} : {}),
        // Older Chrome serializes a Blob as {}. Probe the actual message channel
        // before the picker opens, without sending any local data.
        ...(pending.command.op === "upload" ? {fileProbe:new Blob()} : {}),
        expiresAt:pending.expiresAt} : null};
  }
  if (!tab?.id || !origin || tab.incognito || tab.id !== request.tabId || origin !== request.origin) {
    return {ok:false,error:"Select the HTTPS tab you want to share, then open this popup again."};
  }
  if (request.ui === "share") {
    await workflows.ready;
    if (!workflows.check(origin)) return {ok:false,error:"This site is blocked or access is paused."};
    if ((request.attempt && request.attempt !== quick) || tab.discarded || tab.pendingUrl)
      return {ok:false,error:"The tab changed. Share it again."};
    if (session || automatic.owner(tab.id) || typeof request.code !== "string" || !/^\d{8}$/.test(request.code)) return {ok:false,error:"Enter the eight-digit code from this Codex chat."};
    cancelQuick();
    const s = {tabId:tab.id, windowId:tab.windowId, origin, key:crypto.randomUUID(),
      resumeKey:crypto.randomUUID().replaceAll("-",""), ready:false, follow:request.follow === true,
      keepPaired:request.keepPaired === true, documentId:null, work:null, pending:null};
    session = s;
    lastNotice = "";
    attach(s, request.code);
    return {ok:true};
  }
  const s = automatic.owner(tab.id);
  if (request.ui === "detach" && s?.inspector && s.tabId === tab.id && s.origin === origin) {
    detach(s);
    badge(s.tabId, s.pending ? "?" : s.recording?.active ? "REC" : "ON");
    notify();
    return {ok:true};
  }
  if (request.ui !== "decision" || !s?.ready || s.tabId !== tab.id || s.origin !== origin || !s.pending ||
      s.pending.token !== request.token || typeof request.allow !== "boolean") return {ok:false,error:"That action is no longer pending."};
  const {command,timer,token,expiresAt} = s.pending;
  // Chrome may delay the timer while the popup is choosing a file or
  // requesting a permission. Check the deadline at the point of approval.
  if (Date.now() >= s.pending.expiresAt) {
    const expired = {ok:false,error:expiredMessage};
    finish(s, command.id, expired);
    return expired;
  }
  if (request.allow && command.op === "upload") {
    const {file} = request;
    if (file instanceof File) {
      if (file.size > maxUploadBytes) return {ok:false,error:"Choose a file up to 10 GiB."};
      // executeScript arguments are JSON. Only the isolated world in the
      // reviewed document can claim the selected File, once, during apply.
      command.uploadToken = token;
      s.upload = {file, token, expiresAt, documentId:s.documentId, id:command.id};
    } else if (typeof file?.data === "string" && file.data.length <= 4 * Math.ceil(legacyUploadBytes / 3)) {
      command.file = file;
    } else {
      return {ok:false,error:"File unavailable. Choose the file again."};
    }
  }
  clearTimeout(timer);
  s.pending = null;
  notify();
  if (request.allow) await apply(s, command);
  else finish(s, command.id, {ok:false,error:"The user declined this action."});
  return {ok:true};
}

async function takeUpload(token, sender) {
  const s = automatic.owner(sender.tab?.id);
  const upload = s?.upload;
  if (!upload || token !== upload.token || sender.tab.id !== s.tabId ||
      sender.frameId !== 0 || sender.origin !== s.origin || originOf(sender.url) !== s.origin ||
      !sender.documentId || sender.documentId !== upload.documentId) return null;
  await verify(s);
  // Recheck after the async tab and policy lookups. A navigation, stop or
  // concurrent claim must invalidate this handoff before the reply leaves.
  if (!live(s) || s.upload !== upload || s.work !== upload.id ||
      s.documentId !== upload.documentId || Date.now() >= upload.expiresAt) return null;
  s.upload = null;
  return upload.file;
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.id === chrome.runtime.id && typeof request?.hud === "string") {
    respond(hudMessage(request, sender));
    return;
  }
  if (sender.id === chrome.runtime.id && typeof request?.uploadToken === "string") {
    takeUpload(request.uploadToken, sender).then(respond, () => respond(null));
    return true;
  }
  if (sender.id === chrome.runtime.id && ["showTask","stopTask"].includes(request?.action) &&
      (sender.url === popupUrl || sender.url === chrome.runtime.getURL("panel.html"))) {
    taskAction(request).then(respond, () => respond({ok:false,error:"Chrome could not show that tab."}));
    return true;
  }
  if (sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL("panel.html") && request?.action) {
    panelRequest(request).then(async data => {
      // Snapshot before the task list waits, so a later change cannot leak into this reply.
      const state = {version:extensionVersion,automatic:automatic.enabled,online:automatic.ready,browser:automatic.browser,
        activity:panelActivity(),...preferences,
        yoloActive:automatic.all().some(s=>s.tabId && workflows.yolo(s)),
        reviewing:sessions().some(s=>!!s.pending)};
      respond({ok:true,data:{...data,...state,tasks:await taskList()}});
    },
      error => respond({ok:false,error:error.message || "Panel operation unavailable."}));
    return true;
  }
  if (sender.id !== chrome.runtime.id || sender.url !== popupUrl || typeof request?.ui !== "string") return;
  popup(request).then(respond, () => respond({ok:false,error:"Chrome could not complete this request. Reopen the tab controls."}));
  return true;
});

chrome.tabs.onCreated?.addListener(automatic.noteOpened);
watchLinks(({session:s}, method) => { if (method === "Page.windowOpen") automatic.announceOpened(s); });
chrome.tabs.onRemoved.addListener(id => {
  if (quick?.tabId === id) cancelQuick();
  if (session?.tabId === id) stop(session, "The shared tab closed.");
  automatic.forget(id);
});
chrome.tabs.onReplaced.addListener((added, removed) => {
  automatic.forget(removed);
  if (session?.tabId === removed) stop(session, "The shared tab was replaced.");
});
chrome.tabs.onDetached.addListener(id => {
  automatic.forget(id);
  if (session?.tabId === id) stop(session, "The shared tab moved to another window.");
});
function leaveTab(s) {
  // An automatic task follows its own tab, not the user's selection.
  cleanup(s, s.channel ? {hud:true, recording:true, inspector:!s.foregroundWork} : {});
  // An automatic channel owns a tab, independent of the user's selection.
  // Preserve document pins and pending reviews. Decisions still require the
  // original tab, origin and one-time token. Never carry a capture across.
  if (s.channel && !s.foregroundWork) return;
  if (s.channel && s.pending) {
    // A pending foreground review has not dispatched. Retire its token
    // without making the chat reconnect or follow the newly selected tab.
    finish(s, s.work, {ok:false,error:"Review cancelled when the task tab lost focus. No action was taken."});
    return;
  }
  if (!s.keepPaired || !s.ready || s.work) {
    stop(s, "Sharing ended when you switched away.");
    return;
  }
  // Manual grants require the foreground for every operation. Forget
  // the document so returning to it requires a fresh read before any write.
  s.documentId = null;
}
chrome.tabs.onActivated.addListener(({tabId,windowId}) => {
  if (quick && quick.windowId === windowId && quick.tabId !== tabId) cancelQuick();
  // Companion never activates a tab by itself, so the user went to this one.
  for (const s of automatic.all()) if (s.created.has(tabId)) s.keep.add(tabId);
  for (const s of sessions()) if (!s.managing && s.windowId === windowId && s.tabId !== tabId) leaveTab(s);
});
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (quick?.tabId === id && (change.url || change.status === "loading")) cancelQuick();
  const s = automatic.owner(id);
  // Includes a redirect while the task's own navigation is still settling.
  if (s && change.url) leftSite(s, originOf(change.url));
  // Even a failed tab selection must not preserve pre-navigation control refs.
  if (change.url || change.status === "loading") {
    // A loading document loses its display. The next read draws a new one.
    if (s?.tabId === id && change.status === "loading") { void removeHud(s); s.hudLoaded = null; }
    if (s?.tabId === id) {
      // Shortcuts can run before a page read has pinned a document ID.
      s.navigationRevision = (s.navigationRevision ?? 0) + 1;
      clearCursor(s);
      clearActivity(s);
      s.documentId = null;
      // Automatic recordings continue across pages of the same site.
      if (!s.channel) discardRecording(s);
      if (change.url && originOf(change.url) !== s.origin) detach(s);
    }
    for (const chat of automatic.all()) {
      for (const [ref, entry] of chat.tabs) if (entry.id === id) chat.tabs.delete(ref);
    }
  }
  if (!s || s.managing) return;
  if (s.channel && s.created.has(id) && change.groupId !== undefined && change.groupId !== s.group) {
    automatic.forget(id);
    return;
  }
  if (s.tabId !== id) return;
  // activeTab can hide the URL after cross-origin navigation. Treat missing
  // permission on commit as revocation even when change.url was omitted.
  if (change.discarded || (change.url && originOf(change.url) !== s.origin) ||
      (change.status === "complete" && originOf(tab?.url) !== s.origin)) {
    // Accepting a leave-page dialog is itself the tool that is still running.
    if (s.channel && (!s.work || s.answering === s.work)) { automatic.release(s); notify(); }
    else stop(s, "Sharing stopped when the site changed.");
  } else if (change.url || change.status === "loading") {
    s.documentId = null;
    // A dialog review is pinned to the dialog, and a held navigation loads.
    if (s.pending && s.pending.command.op !== "dialog")
      finish(s, s.work, {ok:false,error:"The document changed. Read the shared tab again."});
  }
});
chrome.windows.onFocusChanged.addListener(id => {
  if (quick && id !== quick.windowId) cancelQuick();
  for (const s of sessions()) if (!s.managing && s.windowId && id !== chrome.windows.WINDOW_ID_NONE && id !== s.windowId) leaveTab(s);
});
