// The extension accepts typed operations only. Never forward a caller-supplied
// CDP method, evaluate page-supplied code or request response bodies.
const attached = new Map();
const safe = (value) =>
  String(value ?? "")
    .slice(0, 512)
    .replace(/https?:\/\/[^\s]+/gi, "[URL]")
    .replace(/\b(?:bearer|cookie|authorization|password|token|secret|api.?key|session)\b.*/is, "[filtered]")
    .replace(/[\w+/=-]{24,}/g, "[filtered]")
    .replace(/[\p{C}]/gu, " ")
    .toWellFormed();
const remember = (buffer, item) => {
  buffer.push(item);
  if (buffer.length > 100) buffer.shift();
};

export function record(inspector, method, params) {
  const { frame, contexts, console, network, origin } = inspector;
  if (method === "Runtime.executionContextsCleared") contexts.clear();
  if (method === "Runtime.executionContextDestroyed") contexts.delete(params.executionContextId);
  if (method === "Runtime.executionContextCreated") {
    const ctx = params.context;
    if (ctx?.origin === origin && ctx.auxData?.frameId === frame && ctx.auxData.isDefault)
      contexts.add(ctx.id);
  }
  if (method === "Runtime.consoleAPICalled" && contexts.has(params.executionContextId)) {
    const text = (params.args || [])
      .slice(0, 6)
      .map((a) => (["string", "number", "boolean"].includes(a.type) ? String(a.value).slice(0, 512) : "[object]"))
      .join(" ");
    remember(console, { type: params.type, text: safe(text) });
  }
  if (method === "Runtime.exceptionThrown" && contexts.has(params.exceptionDetails?.executionContextId)) {
    remember(console, { type: "error", text: safe(params.exceptionDetails.text) });
  }
  if (method === "Network.responseReceived" && params.frameId === frame) {
    let url;
    try {
      url = new URL(params.response.url);
    } catch {
      return;
    }
    if (url.origin !== origin) return;
    remember(network, {
      path: safe(url.pathname),
      status: params.response.status,
      type: params.type,
      cached: !!params.response.fromDiskCache,
    });
  }
}

export function setupInspector(notify) {
  if (!chrome.debugger) return;
  chrome.debugger.onEvent.addListener(({ tabId, sessionId }, method, params) => {
    const d = attached.get(tabId);
    if (d && !sessionId && d.session.origin === d.origin) record(d, method, params);
  });
  chrome.debugger.onDetach.addListener(({ tabId }) => {
    const d = attached.get(tabId);
    if (d) {
      d.session.inspector = null;
      attached.delete(tabId);
      notify();
    }
  });
}

export function detach(s) {
  const d = s.inspector;
  if (!d) return;
  s.inspector = null;
  attached.delete(d.target.tabId);
  chrome.debugger.detach(d.target).catch(() => {});
}

export async function inspect(s, command, valid) {
  if (command.op === "debug" && command.action === "stop") {
    detach(s);
    return { debugging: false };
  }
  if (command.op === "debug" && command.action === "start" && !s.inspector) {
    const target = { tabId: s.tabId };
    await chrome.debugger.attach(target, "1.3");
    if (!valid()) {
      await chrome.debugger.detach(target);
      throw Error();
    }
    const d = { session: s, target, origin: s.origin, contexts: new Set(), console: [], network: [] };
    s.inspector = d;
    attached.set(target.tabId, d);
    try {
      const { frameTree } = await chrome.debugger.sendCommand(target, "Page.getFrameTree");
      if (!valid() || new URL(frameTree.frame.url).origin !== d.origin) throw Error();
      d.frame = frameTree.frame.id;
      await chrome.debugger.sendCommand(target, "Runtime.enable");
      await chrome.debugger.sendCommand(target, "Network.enable");
      if (!valid() || s.inspector !== d) throw Error();
    } catch {
      detach(s);
      throw Error();
    }
  }
  if (!s.inspector || !valid()) throw Error();
  if (command.op === "debug") return { debugging: true };
  const buffer = command.op === "console" ? s.inspector.console : s.inspector.network;
  const query = command.query?.toLowerCase();
  const entries = buffer
    .filter(
      (row) =>
        (!command.errors || ["error", "warning", "assert"].includes(row.type)) &&
        (!query || (row.text ?? row.path).toLowerCase().includes(query)),
    )
    .slice(-(command.limit ?? 50));
  if (command.clear) buffer.length = 0;
  return { entries, scope: "top frame · same origin · since attachment" };
}
