// The extension accepts typed operations only. Never forward a caller-supplied
// CDP method, evaluate page-supplied code or request response bodies.
import { openLink, releaseLink, watchLinks } from "./cdp.mjs";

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

// Path segments that can identify a person or grant access.
const uuid = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i;
// What follows these words in a path is usually the credential itself.
const grants = /^(?:reset|verify|verification|confirm|confirmation|invite|invitation|token|session|activate|activation|magic|unsubscribe|password|secret|key|auth|otp|code)s?$/i;
function looksRandom(text) {
  if (text.includes("@") || (text.match(/\d/g)?.length ?? 0) > 12 || text.length >= 24) return true;
  if (/^eyJ/.test(text) || uuid.test(text) || (/^[\da-f]{12,}$/i.test(text) && /\d/.test(text))) return true;
  if (text.length < 10) return false;
  const lower = /[a-z]/.test(text), upper = /[A-Z]/.test(text), digit = /\d/.test(text);
  if (lower && upper && digit) return true;
  if (text.split(/[-_.~]/).some(piece => piece.length >= 12 && /\d/.test(piece) && /[a-z]/i.test(piece))) return true;
  // Words in camel case have few capitals. Random letters have many.
  return lower && upper && text.length >= 12 && !/[-_. ]/.test(text) && text.match(/[A-Z]/g).length / text.length >= 0.3;
}
function safePath(pathname) {
  // A base64 token can contain slashes, which would hide it between segments.
  for (const run of pathname.match(/[\w+/=]{40,}/g) ?? [])
    if (/\d/.test(run) && /[a-z]/.test(run) && /[A-Z]/.test(run) && /[+=]/.test(run)) return "/[filtered]";
  let granted = false;
  return pathname.split("/").map((part) => {
    let text = part;
    try { text = decodeURIComponent(part); } catch { return "[filtered]"; }
    if (!text) return "";
    // An encoded separator can put the word and its credential in one segment.
    const pieces = text.split(";")[0].split(/[/:=]/);
    const grant = pieces.findIndex(piece =>
      piece.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[-_. ]+/).some(word => grants.test(word)));
    const hide = granted || looksRandom(text) || pieces.some(looksRandom) ||
      (grant >= 0 && grant < pieces.length - 1);
    // Recorded before any early return, so what follows stays filtered.
    granted ||= grant >= 0;
    return hide ? "[filtered]" : part.split(";")[0];
  }).join("/")
    .slice(0, 400)
    .replace(/\b(?:bearer|cookie|authorization|password|token|secret|api.?key|session)\b.*/is, "[filtered]")
    .replace(/[\p{C}]/gu, " ")
    .toWellFormed();
}
function address(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:", "ws:", "wss:"].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

function exception(details, origin) {
  const thrown = details.exception;
  // Only the first line. The rest is a stack with full URLs.
  const message = String(thrown?.description ?? thrown?.value ?? "").split("\n")[0];
  const url = address(details.url);
  return {
    type: "error",
    text: safe([details.text, message].filter(Boolean).join(": ")),
    ...(url && Number.isInteger(details.lineNumber)
      ? { source: `${url.origin === origin ? "" : url.origin}${safePath(url.pathname)}:${details.lineNumber + 1}` }
      : {}),
  };
}

// A request can remain pending indefinitely. Keep only the same scrubbed
// origin and path fields we would report if it failed without a response.
function networkTarget(value, origin) {
  const url = address(value);
  if (!url) return null;
  return {
    ...(url.origin === origin ? {} : {origin: url.origin.slice(0, 200)}),
    path: safePath(url.pathname),
  };
}

// One entry per finished or failed request from the top frame. Same-origin and
// other origins are buffered apart so third-party noise cannot evict the site.
function answered(inspector, request, response, type) {
  const target = response?.url == null ? request?.target : networkTarget(response.url, inspector.origin);
  if (!target) return null;
  const own = !target.origin;
  const entry = {
    seq: (inspector.seq = (inspector.seq ?? 0) + 1),
    ...target,
    status: response?.status ?? 0,
    type,
    cached: !!response?.fromDiskCache,
    ...(/^[A-Z]{1,10}$/.test(request?.method) ? { method: request.method } : {}),
  };
  remember(own ? inspector.network : (inspector.external ??= []), entry);
  return entry;
}
const elapsed = (request, timestamp) => {
  const ms = Math.round((timestamp - request?.start) * 1000);
  return ms >= 0 ? { duration: ms } : {};
};

export function record(inspector, method, params) {
  const { frame, contexts, console, origin } = inspector;
  const requests = (inspector.requests ??= new Map());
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
    remember(console, exception(params.exceptionDetails, origin));
  }
  if (method === "Network.requestWillBeSent" && params.frameId === frame) {
    const earlier = requests.get(params.requestId);
    if (params.redirectResponse) answered(inspector, earlier, params.redirectResponse, params.type);
    const verb = params.request?.method;
    requests.set(params.requestId, {
      method: /^[A-Z]{1,10}$/.test(verb) ? verb : undefined,
      target: networkTarget(params.request?.url, origin),
      start: params.timestamp, type: params.type,
    });
    if (requests.size > 300) requests.delete(requests.keys().next().value);
  }
  const request = requests.get(params?.requestId);
  if (method === "Network.responseReceived" && params.frameId === frame) {
    const entry = answered(inspector, request, params.response, params.type);
    if (request) request.entry = entry;
  }
  if (method === "Network.loadingFinished" && request) {
    if (request.entry) Object.assign(request.entry, elapsed(request, params.timestamp));
    requests.delete(params.requestId);
  }
  if (method === "Network.loadingFailed" && request) {
    const entry = request.entry ?? answered(inspector, request, null, params.type ?? request.type);
    if (entry) Object.assign(entry, elapsed(request, params.timestamp), {
      failure: safe([params.errorText, params.blockedReason, params.corsErrorStatus?.corsError,
        params.canceled ? "cancelled" : ""].filter(Boolean).join(" ")).slice(0, 120),
    });
    requests.delete(params.requestId);
  }
}

// A small regular expression engine that never backtracks, so no pattern can
// stall the worker: time grows with pattern size times text length. Supports
// literals, ., [classes], \d \w \s, ^ $, groups, |, * + ? and {m,n}.
export function compilePattern(source) {
  if (typeof source !== "string" || !source || source.length > 80 || !source.isWellFormed() ||
      /[\u0000-\u001f\u007f]/.test(source)) return null;
  const states = [{}]; // State 0 is the match.
  let at = 0;
  const fail = () => { throw Error("pattern"); };
  const add = state => { if (states.length > 800) fail(); return states.push(state) - 1; };
  const sets = { d: /\d/, w: /\w/, s: /\s/ };
  function escape() {
    const c = source[at++];
    if (c === undefined) fail();
    const set = sets[c.toLowerCase()];
    if (set) return c === c.toLowerCase() ? ch => set.test(ch) : ch => !set.test(ch);
    // Other letters and digits mean backreferences or unsupported assertions.
    if (/[a-z0-9]/i.test(c)) fail();
    return ch => ch === c;
  }
  function group() {
    const negated = source[at] === "^" && !!++at;
    const tests = [];
    while (source[at] !== "]") {
      if (at >= source.length) fail();
      const c = source[at++];
      if (c === "\\") { tests.push(escape()); continue; }
      if (source[at] === "-" && source[at + 1] !== undefined && source[at + 1] !== "]") {
        const end = source[at + 1].toLowerCase(), from = c.toLowerCase();
        at += 2;
        tests.push(ch => ch >= from && ch <= end);
      } else tests.push(ch => ch === c.toLowerCase());
    }
    at++;
    return ch => tests.some(test => test(ch)) !== negated;
  }
  function alternation(depth) {
    const branches = [[]];
    while (at < source.length && source[at] !== ")") {
      const c = source[at++];
      if (c === "|") { branches.push([]); continue; }
      let node;
      if (c === "(") {
        if (source[at] === "?") { if (source[at + 1] !== ":") fail(); at += 2; }
        node = { branches: alternation(depth + 1) };
        if (source[at++] !== ")") fail();
      } else if (c === "^" || c === "$") node = { assert: c };
      else if ("*+?{".includes(c)) fail();
      else {
        const literal = c.toLowerCase();
        node = { test: c === "." ? () => true : c === "[" ? group() : c === "\\" ? escape() : ch => ch === literal };
      }
      const count = /^(?:([*+?])|\{(\d{1,2})(,(\d{0,2}))?\})\??/.exec(source.slice(at));
      if (count) {
        if (node.assert) fail();
        at += count[0].length;
        const min = count[1] ? +(count[1] === "+") : +count[2];
        const max = count[1] ? (count[1] === "?" ? 1 : Infinity)
          : count[3] === undefined ? min : count[4] === "" ? Infinity : +count[4];
        if (max < min) fail();
        node = { node, min, max };
      }
      branches.at(-1).push(node);
    }
    if (depth === 0 && at < source.length) fail();
    return branches;
  }
  // Built from the end, so each piece knows what follows it.
  function emit(node, next) {
    if (node.test) return add({ test: node.test, next });
    if (node.assert) return add({ assert: node.assert, next });
    if (node.branches) return add({ split: node.branches.map(seq => seq.reduceRight((after, item) => emit(item, after), next)) });
    let entry = next;
    if (node.max === Infinity) {
      entry = add({ split: [] });
      states[entry].split.push(emit(node.node, entry), next);
    } else for (let i = node.min; i < node.max; i++) entry = add({ split: [emit(node.node, entry), next] });
    for (let i = 0; i < node.min; i++) entry = emit(node.node, entry);
    return entry;
  }
  let start;
  try { start = emit({ branches: alternation(0) }, 0); }
  catch { return null; }
  return value => {
    const text = String(value).slice(0, 512);
    let waiting = [];
    for (let i = 0; i <= text.length; i++) {
      const stack = [...waiting, start], seen = new Set(), ready = [];
      while (stack.length) {
        const index = stack.pop();
        if (index === 0) return true;
        if (seen.has(index)) continue;
        seen.add(index);
        const state = states[index];
        if (state.split) stack.push(...state.split);
        else if (state.assert) { if (i === (state.assert === "^" ? 0 : text.length)) stack.push(state.next); }
        else ready.push(state);
      }
      const ch = text[i]?.toLowerCase();
      waiting = ch === undefined ? [] : ready.filter(state => state.test(ch)).map(state => state.next);
    }
    return false;
  };
}

export function setupInspector() {
  watchLinks(({ session }, method, params) => {
    const d = session.inspector;
    if (d && session.origin === d.origin) record(d, method, params);
  });
}

export function detach(s) {
  const d = s.inspector;
  if (!d) return;
  s.inspector = null;
  // Trusted input may still use this link. Stop collecting at once.
  if (s.link?.uses.size > 1) for (const domain of ["Runtime", "Network"])
    void s.link.send(domain + ".disable").catch(() => {});
  releaseLink(s, "inspector");
}

export async function inspect(s, command, valid) {
  if (command.op === "debug" && command.action === "stop") {
    detach(s);
    return { debugging: false };
  }
  if (command.op === "debug" && command.action === "start" && !s.inspector) {
    const link = await openLink(s, "inspector", valid);
    const d = { session: s, origin: s.origin, contexts: new Set(), console: [], network: [], external: [] };
    s.inspector = d;
    try {
      const { frameTree } = await link.send("Page.getFrameTree");
      if (!valid() || new URL(frameTree.frame.url).origin !== d.origin) throw Error();
      d.frame = frameTree.frame.id;
      await link.send("Runtime.enable");
      await link.send("Network.enable");
      if (!valid() || s.inspector !== d) throw Error();
    } catch {
      detach(s);
      throw Error();
    }
  }
  if (!s.inspector || !valid()) throw Error();
  if (command.op === "debug") return { debugging: true };
  const logs = command.op === "console";
  const all = !logs && command.scope === "all";
  const buffers = logs ? [s.inspector.console]
    : [s.inspector.network, ...(all ? [(s.inspector.external ??= [])] : [])];
  const query = command.query?.toLowerCase();
  const matches = command.pattern === undefined ? null : compilePattern(command.pattern);
  if (command.pattern !== undefined && !matches) throw Error();
  const failed = (row) => logs
    ? ["error", "warning", "assert"].includes(row.type)
    : !!row.failure || row.status >= 400;
  const entries = buffers
    .flat()
    .filter((row) => {
      const text = row.text ?? (row.origin ?? "") + row.path;
      return (!command.errors || failed(row)) && (!query || text.toLowerCase().includes(query)) &&
        (!matches || matches(text));
    })
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
    .slice(-(command.limit ?? 50))
    .map(({ seq, ...row }) => (all ? { origin: s.inspector.origin, ...row } : row));
  if (command.clear) for (const buffer of buffers) buffer.length = 0;
  return { entries, scope: `top frame · ${all ? "all origins" : "same origin"} · since attachment` };
}
