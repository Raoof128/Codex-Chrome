import {createWorkflows} from "./workflows.mjs";
import {detach, setupInspector, inspect} from "./inspector.mjs";
import {base64, discardRecording, encodeGif, recordDemo, recordingAction} from "./gif.mjs";
import {access, createAutomatic, originOf} from "./automatic.mjs";
import {moveViewport} from "./scroll.mjs";
import {operatePage} from "./page.mjs";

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
function cleanup(s) {
  s.upload = null;
  detach(s);
  discardRecording(s);
}
const workflows = createWorkflows({hostName,notify,stopAll,browserId:()=>automatic.browser});
setupInspector(notify);
const automatic = createAutomatic({hostName, manual:() => session, notify, badge, receive, stop, workflows, cleanup});
const live = s => s && (s.channel ? automatic.live(s) : session === s);
const sessions = () => [...(session ? [session] : []), ...automatic.all()];

function notify() {
  chrome.runtime.sendMessage({event:"shared-tab-updated"}).catch(() => {});
}

function badge(tabId, text) {
  chrome.action.setBadgeText({tabId, text}).catch(() => {});
  if (text) chrome.action.setBadgeBackgroundColor({tabId, color:["?", "YOLO"].includes(text) ? "#a0460b" : "#16634b"}).catch(() => {});
}

function stop(s, message) {
  if (!live(s)) return;
  cleanup(s);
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

async function selected() {
  const [tab] = await chrome.tabs.query({active:true, lastFocusedWindow:true});
  return tab;
}

// Fail closed for new operations. In particular, captureVisibleTab targets
// the active tab of a window, so it must never use the background path.
const backgroundOps = new Set([
  "read", "text", "page", "locate", "regions", "read_region", "read_messages",
  "find", "wait", "diagnose", "tables", "performance", "scroll", "scroll_region",
  "click", "fill", "select_option", "computer", "javascript", "group_read", "shortcuts",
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

async function verify(s, reading = false, background = false) {
  if (!live(s) || !s.ready) throw Error("Sharing ended.");
  await workflows.ready;
  if (!s.tabId) throw new PageUnavailable("Choose an HTTPS tab using tab_list and tab_select.");
  if (s.channel && !(await chrome.permissions.contains(access)))
    throw new PageUnavailable("Automatic access is off.");
  const win = background ? null : await chrome.windows.getLastFocused();
  const tab = await chrome.tabs.get(s.tabId);
  if (!live(s) || tab.id !== s.tabId || automatic.owner(tab.id) !== s) throw Error("Sharing ended.");
  if (!workflows.check(s.origin)) throw new PageUnavailable("The site is blocked or access is paused.");
  if (originOf(tab.url) !== s.origin || (tab.pendingUrl && originOf(tab.pendingUrl) !== s.origin)) {
    stop(s, "Sharing stopped when the site changed.");
    throw Error("Sharing ended.");
  }
  if (tab.incognito || tab.windowId !== s.windowId || tab.discarded || tab.frozen)
    throw new PageUnavailable("The shared tab moved, was discarded or is frozen. Ask the user to restore it.");
  // The last Chrome window may still report an active tab while the user
  // works in another app. Foreground-only requests cannot use that window.
  if (!background && (!tab.active || tab.windowId !== win.id || win.state === "minimized" ||
      (s.channel && win.focused === false && !await focusedPopup(s))))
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

function finish(s, id, result) {
  if (s.work !== id) return;
  s.upload = null;
  clearTimeout(s.pending?.timer);
  s.pending = null;
  s.work = null;
  s.foregroundWork = false;
  if (live(s)) {
    if (s.tabId) badge(s.tabId, s.recording?.active ? "REC" : s.inspector ? "DEV" : workflows.yolo(s) ? "YOLO" : "ON");
    send(s, {type:"result", id, ...result});
    notify();
  }
}

async function inject(s, phase, command) {
  const background = inBackground(s, command);
  await verify(s, phase === "read" || phase === "viewport", background);
  const doc = s.documentId;
  if (phase !== "read" && !doc)
    throw new PageUnavailable(command.region ? "Use tab_regions to choose a fresh pane." : "Use tab_read to get fresh controls before this action.");
  if (!live(s) || s.work !== command.id) throw Error("Sharing ended.");
  const allowSignIn = workflows.yolo(s);
  if (command.signIn && (!allowSignIn || command.origin !== s.origin || s.signInDocument !== doc ||
      s.inspector || s.recording)) throw new PageUnavailable("Read the intended sign-in form in YOLO first.");
  const target = phase === "read" ? {tabId:s.tabId, frameIds:[0]} : {tabId:s.tabId, documentIds:[doc]};
  // Only this packaged function is injected. Untrusted arguments never become
  // executable source. Chrome pins reviewed actions to an exact document.
  const [answer] = await chrome.scripting.executeScript({
    target, world:"ISOLATED", func:phase === "scroll" ? moveViewport : operatePage, args:phase === "scroll" ?
      [{origin:s.origin, sessionKey:s.key, command, background}] : [s.origin, s.key, phase, command, allowSignIn, background]
  });
  if (!live(s) || s.work !== command.id || !answer || answer.frameId !== 0 ||
      !answer.documentId || (doc && phase !== "read" && answer.documentId !== doc)) throw Error("Read the shared tab again.");
  if (!answer.result?.ok) return {ok:false,error:answer.result?.error || "This page is unavailable for sharing."};
  if (phase === "read" || phase === "viewport") {
    await verify(s, true, background);
    if (!live(s) || s.work !== command.id || (phase === "viewport" && s.documentId !== doc))
      throw Error("The shared document changed.");
    s.documentId = answer.documentId;
    s.signInDocument = answer.result.data?.signIn ? answer.documentId : null;
    if (s.signInDocument) cleanup(s);
  }
  return answer.result;
}

async function saveFile(s,url,filename) {
  if (!chrome.downloads || !await chrome.permissions.contains({permissions:["downloads"]}))
    throw Error("Download permission required.");
  if (!live(s) || !workflows.check(s.origin)) throw Error("Session ended.");
  await chrome.downloads.download({url,filename,saveAs:!workflows.yolo(s),conflictAction:"uniquify"});
  return {ok:true,data:{saved:true,status:"save_requested"}};
}

async function capture(s, command) {
  const doc = s.documentId;
  const safe = await inject(s, "prepare", command);
  if (!safe.ok || !doc || s.documentId !== doc) return {ok:false,error:"Read the intended tab again."};
  const data = await chrome.tabs.captureVisibleTab(s.windowId, {format:"jpeg",quality:75});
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
      return {ok:true,data:{width:canvas.width,height:canvas.height,jpeg}};
    }
    return {ok:false,error:"Could not capture a bounded screenshot."};
  } finally { bitmap.close(); }
}

async function gif(s,command) {
  if (command.action === "export") {
    const rec=s.recording;
    if (!rec || rec.active) return {ok:false,error:"Stop the recording before exporting."};
    const bytes=encodeGif(rec.frames,rec.width,rec.height,60);
    return saveFile(s,"data:image/gif;base64,"+base64(bytes),"Codex-demo.gif");
  }
  const doc=s.documentId;
  const valid=async () => {
    if (!live(s) || !doc || doc!==s.documentId) return false;
    await verify(s);
    const [answer]=await chrome.scripting.executeScript({target:{tabId:s.tabId,documentIds:[doc]},world:"ISOLATED",
      func:operatePage,args:[s.origin,s.key,"prepare",{op:"screenshot"}]});
    return answer?.frameId===0 && answer.result?.ok && live(s) && s.documentId===doc;
  };
  await recordDemo(s, valid, () => { if (live(s) && s.tabId) badge(s.tabId,"ON"); notify(); });
  return {ok:true,data:{recording:true,maxFrames:24}};
}

async function perform(s,command) {
  if (command.op === "screenshot") return capture(s,command);
  if (command.op === "gif") return gif(s,command);
  if (command.op === "shortcut_run") {
    await verify(s);
    const result = await workflows.runShortcut(command.shortcut,false,command.approvedPrompt);
    // The new CLI conversation needs to select this tab. Retire the calling
    // conversation's references and its right to close the handed-off tab.
    if (live(s)) {
      s.created.delete(s.tabId);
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

async function apply(s, command) {
  try { finish(s, command.id, await perform(s,command)); }
  catch {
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
    await verify(s);
    const exporting=command.action==="export";
    return {ok:true,data:{label:exporting ? "Save GIF locally" : "Record this visible tab for up to 24 frames",
      needsDownload:exporting,context:"Frames can contain private information."}};
  }
  // Credentials go to the pinned document only once, at dispatch.
  const proposal = command.signIn ? {op:command.op,id:command.id,origin:command.origin,
    ref:command.ref,signIn:command.signIn} : command;
  const prepared = await inject(s,"prepare",proposal);
  if (command.op==="screenshot" && command.save && prepared.ok) {
    prepared.data.label="Save screenshot locally";
    prepared.data.needsDownload=true;
  }
  return prepared;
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
  if (s.channel && automatic.handles(op)) {
    s.work = id;
    try { finish(s, id, await automatic.manage(s, message)); }
    catch { finish(s, id, {ok:false,error:"Chrome could not confirm the result. Check tab_list before another action."}); }
    return;
  }
  const targeted = ["click","fill","select_option","upload","computer","download"].includes(op);
  const scoped = ["read_region","read_messages","scroll_region","find","wait"].includes(op);
  const scrolling = op === "scroll" || op === "scroll_region";
  const allowed = new Set(["type","id","op"]);
  const extras = {debug:["action"],console:["query","errors","limit","clear"],network:["query","limit","clear"],
    upload:["imagesOnly"],download:[],computer:["action","key","to","x","y","shift","repeat"],page:["depth","limit"],text:["offset","limit","region","scope","query","snapshot"],
    group_read:["query"],resize:["width","height"],screenshot:["x","y","width","height","save"],locate:["query"],
    gif:["action"],javascript:["expression"],shortcuts:[],shortcut_run:["shortcut"],scroll:["target"]};
  const extra = Object.hasOwn(extras,op) ? extras[op] : null;
  for (const key of extra ?? []) allowed.add(key);
  if (scoped) allowed.add("region");
  if (scrolling) { allowed.add("direction"); allowed.add("pixels"); }
  if (op === "wait") allowed.add("timeoutMs");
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
      (op==="gif" && !["start","stop","clear","export"].includes(message.action)) ||
      (op==="javascript" && !ordinary(message.expression,1024)) ||
      (op==="computer" && !["key","scroll_to","hover","drag","left_click","right_click","double_click","triple_click"].includes(message.action)) ||
      (op==="computer" && ((bounds.length && (bounds.length!==2 || bounds.some(key=>!within(message[key],0,10000)) ||
        ["key","scroll_to"].includes(message.action))) || ("shift" in message && typeof message.shift!=="boolean") ||
        (("key" in message)!==(message.action==="key")) || (("to" in message)!==(message.action==="drag")) ||
        ("repeat" in message && (!within(message.repeat,1,10) || !["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End","PageUp","PageDown"].includes(message.key))))) ||
      ("limit" in message && !within(message.limit,1,op==="page"?300:op==="text"?24000:100)) ||
      ("depth" in message && !within(message.depth,1,12)) || ("offset" in message && !within(message.offset,0,500000)) ||
      ["errors","clear","imagesOnly","save"].some(key => key in message && typeof message[key] !== "boolean") ||
      ("scope" in message && ("region" in message || !["page","main"].includes(message.scope))) ||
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
  s.foregroundWork = !inBackground(s, message);
  const command = {id,op,...(targeted ? {ref} : {}), ...(op === "fill" && text !== undefined ? {text} : {}),
    ...(login ? {signIn:message.signIn,origin:message.origin} : {}),
    ...(op === "select_option" ? {option} : {}), ...(query !== undefined ? {query} : {})};
  for (const key of extra ?? []) if (key in message) command[key]=message[key];
  try {
    await workflows.ready;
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
    if (op === "group_read") { finish(s,id,await readGroup(s,command)); return; }
    if (op === "gif" && ["stop","clear"].includes(command.action)) {
      finish(s,id,{ok:true,data:recordingAction(s,command.action)});
      return;
    }
    if (["debug","console","network"].includes(op)) {
      if (op==="debug" && command.action==="stop") detach(s);
      else {
        await verify(s);
        if (!s.documentId || s.signInDocument === s.documentId)
          throw new PageUnavailable("Read a non-sign-in page first.");
      }
      try {
        const doc=s.documentId;
        const data=await inspect(s,command,()=>live(s) && s.work===id && s.documentId===doc);
        finish(s,id,{ok:true,data});
      } catch { finish(s,id,{ok:false,error:"Debugger unavailable. Read the tab and start tab_debug before inspecting logs."}); }
      return;
    }
    if (scoped) command.region = region;
    if (timeoutMs !== undefined) command.timeoutMs = timeoutMs;
    if ((scoped && !scrolling) || (op === "text" && region)) {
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
    if (["read","regions","diagnose","tables","performance","text","page","locate"].includes(op)) {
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
          (op === "fill" || op === "select_option" || prepared.data.disclosure))) {
      await apply(s, command);
      return;
    }
    const token = crypto.randomUUID();
    const duration = op === "fill" && text.length > 256 ? 75000 : 45000;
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
    const s = automatic.owner(tab?.id) ?? session;
    const here = s && tab?.id === s.tabId && origin === s.origin;
    const pending = here && s.pending;
    return {ok:true, tabId:tab?.id, windowId:tab?.windowId, origin, shared:Boolean(here && s.ready), connecting:Boolean(here && !s.ready),
      elsewhere:Boolean(!here && sessions().length), reviewElsewhere:automatic.all().some(chat => chat.pending && chat.tabId !== tab?.id),
      hostReady, offers, notice:lastNotice,
      automatic:automatic.enabled, online:automatic.ready, chats:automatic.all().length,
      yolo:!!here && workflows.yolo(s),
      debugging:!!here && !!s.inspector, recording:!!here && !!s.recording?.active, paused:workflows.paused,
      pending:pending ? {token:pending.token, op:pending.command.op, text:pending.command.text, ...pending.preview,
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
  if (sender.id === chrome.runtime.id && typeof request?.uploadToken === "string") {
    takeUpload(request.uploadToken, sender).then(respond, () => respond(null));
    return true;
  }
  if (sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL("panel.html") && request?.action) {
    workflows.panel(request).then(data => respond({ok:true,data:{...data,automatic:automatic.enabled,online:automatic.ready,browser:automatic.browser,
      yoloActive:automatic.all().some(s=>s.tabId && workflows.yolo(s)),
      reviewing:sessions().some(s=>!!s.pending)}}),
      error => respond({ok:false,error:error.message || "Panel operation unavailable."}));
    return true;
  }
  if (sender.id !== chrome.runtime.id || sender.url !== popupUrl || typeof request?.ui !== "string") return;
  popup(request).then(respond, () => respond({ok:false,error:"Chrome could not complete this request. Reopen the tab controls."}));
  return true;
});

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
  cleanup(s);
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
  for (const s of sessions()) if (!s.managing && s.windowId === windowId && s.tabId !== tabId) leaveTab(s);
});
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (quick?.tabId === id && (change.url || change.status === "loading")) cancelQuick();
  const s = automatic.owner(id);
  // Even a failed tab selection must not preserve pre-navigation control refs.
  if (change.url || change.status === "loading") {
    if (s?.tabId === id) {
      s.documentId = null;
      discardRecording(s);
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
    if (s.channel && !s.work) { automatic.release(s); notify(); }
    else stop(s, "Sharing stopped when the site changed.");
  } else if (change.url || change.status === "loading") {
    s.documentId = null;
    if (s.pending) finish(s, s.work, {ok:false,error:"The document changed. Read the shared tab again."});
  }
});
chrome.windows.onFocusChanged.addListener(id => {
  if (quick && id !== quick.windowId) cancelQuick();
  for (const s of sessions()) if (!s.managing && s.windowId && id !== chrome.windows.WINDOW_ID_NONE && id !== s.windowId) leaveTab(s);
});
