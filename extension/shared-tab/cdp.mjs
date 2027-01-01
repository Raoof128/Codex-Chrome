// One Chrome debugger attachment per task, shared by trusted input, capture,
// dialogs and the inspector. Callers use typed helpers. No tool argument can
// ever name a protocol method, and only the methods below can be sent.
const methods = new Set([
  "Emulation.setFocusEmulationEnabled",
  "Input.dispatchKeyEvent", "Input.dispatchMouseEvent", "Input.insertText",
  "Network.disable", "Network.enable",
  "Page.captureScreenshot", "Page.enable", "Page.getFrameTree", "Page.handleJavaScriptDialog",
  "Runtime.callFunctionOn", "Runtime.disable", "Runtime.enable", "Runtime.evaluate",
  "Runtime.releaseObjectGroup",
]);
// By tab, from the moment an attach starts, so a cancel during it is seen.
const links = new Map();
const watchers = new Set();
let cancelled = () => {};
const attachMs = 10000;

export const dialogMessage = "A page dialog is open. Use tab_dialog.";
const changed = "The shared tab changed.";
const refused = "Chrome could not start browser control on this tab. Close other debuggers and try again.";

export class LinkError extends Error {}

export function setupLinks(onCancel) {
  cancelled = onCancel;
  if (!chrome.debugger) return;
  chrome.debugger.onEvent.addListener(({tabId, sessionId}, method, params) => {
    const link = links.get(tabId);
    if (!link || sessionId) return;
    if (method === "Page.javascriptDialogOpening") opened(link, params);
    else if (method === "Page.javascriptDialogClosed") closed(link);
    for (const watch of watchers) watch(link, method, params);
  });
  chrome.debugger.onDetach.addListener(({tabId}, reason) => {
    const link = links.get(tabId);
    if (!link) return;
    forget(link);
    // Cancel on Chrome's own banner is the user's instruction to stop.
    cancelled(link.session, reason === "canceled_by_user");
  });
}

// Observers receive (link, method, params) for attached task tabs only.
export function watchLinks(watch) {
  watchers.add(watch);
}

function opened(link, {type, message, url, defaultPrompt}) {
  // The id lets a reviewed answer reach only the dialog that was reviewed.
  link.dialog = {id:crypto.randomUUID(), type, message, url, defaultPrompt};
  for (const waiter of [...link.waiters]) waiter.dialog?.();
}

function closed(link) {
  link.dialog = null;
  settle(link);
}

// Apply releases that had to wait, for example while a dialog was open.
function settle(link) {
  if (link.closed || link.dialog || link.session.link !== link) return;
  if (!link.uses.size) drop(link);
  else if (link.focused && !link.uses.has("input")) {
    // Other uses remain, so stop telling the page that it has focus.
    link.focused = false;
    void link.send("Emulation.setFocusEmulationEnabled", {enabled:false}).catch(() => {});
  }
}

// Resolves when a dialog is, or becomes, open on this link.
export function dialogOpened(link) {
  let waiter;
  const promise = new Promise(resolve => {
    if (!link) return;
    if (link.dialog) { resolve(link.dialog); return; }
    waiter = {dialog:() => resolve(link.dialog)};
    link.waiters.add(waiter);
  });
  return {promise, cancel:() => { link?.waiters.delete(waiter); }};
}

function forget(link) {
  if (links.get(link.tabId) === link) links.delete(link.tabId);
  if (link.session.link === link) link.session.link = null;
  link.closed = true;
  for (const waiter of [...link.waiters]) waiter.closed?.();
}

function drop(link) {
  if (link.closed) return;
  forget(link);
  chrome.debugger.detach(link.target).catch(() => {});
}

// An open dialog is left for the user. It is never answered on the way out.
export function unlink(s) {
  if (s?.attaching) drop(s.attaching);
  if (s?.link) drop(s.link);
}

// Drop one use. Chrome's banner stays until the last use ends, so a page does
// not resize between a screenshot and the click that relies on it. A detach
// would leave an open dialog unanswerable, so it waits for the dialog to close.
export function releaseLink(s, use) {
  const link = s?.link;
  if (!link) return;
  link.uses.delete(use);
  settle(link);
}

async function start(target) {
  try { await chrome.debugger.attach(target, "1.3"); }
  catch (error) {
    if (!/already attached/i.test(error?.message)) throw error;
    // A restarted worker can leave its own attachment behind. Detach only
    // succeeds for ours, so another debugger is never disturbed.
    await chrome.debugger.detach(target);
    await chrome.debugger.attach(target, "1.3");
  }
}

async function attach(s, valid) {
  const tabId = s.tabId;
  const stale = links.get(tabId);
  if (stale) drop(stale);
  const link = {session:s, tabId, target:{tabId}, uses:new Set(), waiters:new Set(),
    closed:false, focused:false, paged:false, dialog:null};
  link.send = (method, params = {}, ms = 5000) => send(link, method, params, ms);
  links.set(tabId, link);
  s.attaching = link;
  let timer;
  const attached = start(link.target);
  try {
    await Promise.race([attached, new Promise((_, reject) => { timer = setTimeout(() => reject(Error()), attachMs); })]);
  } catch {
    forget(link);
    // A late success must not leave the banner and an ownerless attachment.
    attached.then(() => chrome.debugger.detach(link.target)).catch(() => {});
    throw new LinkError(refused);
  } finally {
    clearTimeout(timer);
    if (s.attaching === link) s.attaching = null;
  }
  if (link.closed || !valid() || s.tabId !== tabId) {
    forget(link);
    await chrome.debugger.detach(link.target).catch(() => {});
    throw new LinkError(changed);
  }
  s.link = link;
  return link;
}

// use: "input", "inspector" or another name. valid() must confirm the task
// still owns this tab and document. It is checked after every asynchronous step.
export async function openLink(s, use, valid) {
  if (!chrome.debugger) throw new LinkError("Browser control is unavailable in this Chrome.");
  // Share setup as well as attachment so concurrent uses enable Page once.
  while (s.opening) await s.opening.catch(() => {});
  if (!valid()) throw new LinkError(changed);
  if (s.link && s.link.tabId !== s.tabId) unlink(s);
  const opening = s.opening = acquire(s, use, valid);
  try { return await opening; }
  finally { if (s.opening === opening) s.opening = null; }
}

async function acquire(s, use, valid) {
  const link = s.link ?? await attach(s, valid);
  const held = link.uses.has(use);
  function check() {
    if (link.closed || s.link !== link || s.tabId !== link.tabId || !valid()) throw new LinkError(changed);
  }
  link.uses.add(use);
  try {
    check();
    if (use === "input" && !link.focused) {
      // A hidden or minimised tab otherwise queues input and can deliver it long
      // after the caller has given up. Enable this before the first event.
      await link.send("Emulation.setFocusEmulationEnabled", {enabled:true});
      link.focused = true;
      check();
    }
    if (!link.paged) {
      // Every use watches for dialogs. Only an enabled Page domain sees them.
      await link.send("Page.enable");
      link.paged = true;
      check();
    }
  } catch (error) {
    if (!held && s.link === link) releaseLink(s, use);
    throw error instanceof LinkError ? error : new LinkError(refused);
  }
  return link;
}

// Input that opens a dialog resolves with {dialog:true}. Chrome holds its own
// reply until the dialog closes, and every other command would hang as well.
async function send(link, method, params, ms) {
  if (!methods.has(method)) throw new LinkError("Unsupported browser command.");
  if (link.closed) throw new LinkError("Browser control ended.");
  const answering = method === "Page.handleJavaScriptDialog";
  if (link.dialog && !answering) throw new LinkError(dialogMessage);
  let timer, waiter;
  const other = new Promise((resolve, reject) => {
    // The reply to an answer is real even if the tab closes because of it.
    waiter = answering ? {} : {
      dialog() {
        clearTimeout(timer);
        if (method.startsWith("Input.")) resolve({dialog:true});
        else reject(new LinkError(dialogMessage));
      },
      closed: () => reject(new LinkError("Browser control ended.")),
    };
    timer = setTimeout(() => {
      const error = new LinkError("Chrome did not confirm the action. Check the page before repeating it.");
      error.late = true;
      reject(error);
      // Detach at once, so a stalled event cannot arrive after this failure.
      drop(link);
    }, ms);
  });
  link.waiters.add(waiter);
  try { return await Promise.race([chrome.debugger.sendCommand(link.target, method, params), other]); }
  finally { clearTimeout(timer); link.waiters.delete(waiter); }
}
