// User-enabled page scripts.
// ctx is described in worker.mjs (context). Both functions return
// {ok:true,data} or {ok:false,error}. prepare() never changes the page.
//
// Page scripts run with the page's own authority. The static check and the
// redaction below are speed bumps against mistakes and lazy injection. They are
// NOT a security boundary: any script can rebuild a blocked name at run time or
// encode what it reads. That is why this tool is off until the user turns it on,
// and why every mode except YOLO shows the code before it runs.
import { watchLinks } from "./cdp.mjs";

const budget = 8000;
const maxResult = 20000;
const off = "Page scripts are off. The user can turn them on in Codex Shared Tab, Access.";
const moved = "The page changed. Nothing was run. Read the shared tab again.";
const unknown = "Outcome unknown. The script did not finish cleanly within 8 seconds. Check the page before running it again.";
const fail = error => ({ok:false, error});

const forbidden = [
  /\b(?:cookie|cookieStore|localStorage|sessionStorage|indexedDB|openDatabase)\b/i,
  /\b(?:PasswordCredential|PublicKeyCredential|FederatedCredential|CredentialsContainer)\b/,
  /\bnavigator\b[\s\S]{0,20}\bcredentials\b/,
  /\bpassword\b|one-time-code|\bcc-(?:number|csc|exp|name)\b/i,
];

function refusal(code) {
  // Bidirectional controls can make the reviewed text read differently from
  // what runs, so they never reach the review.
  if (/[\u202a-\u202e\u2066-\u2069]/.test(code))
    return "The script contains hidden text direction characters. Remove them.";
  const plain = code.replace(/\\u([0-9a-f]{4})|\\u\{([0-9a-f]{1,6})\}|\\x([0-9a-f]{2})/gi,
    (all, four, braced, two) => {
      const n = parseInt(four ?? braced ?? two, 16);
      return n <= 0x10ffff ? String.fromCodePoint(n) : all;
    });
  return forbidden.some(pattern => pattern.test(plain))
    ? "Page scripts cannot read cookies, site storage, saved credentials or protected fields." : "";
}

async function guard(ctx) {
  if (!ctx.scripts) return fail(off);
  const safe = await ctx.page("probe", {op:"guard"});
  return safe.ok ? null : safe;
}

export async function prepare(ctx, command) {
  if (!ctx.scripts) return fail(off);
  const refused = refusal(command.code);
  if (refused) return fail(refused);
  const blocked = await guard(ctx);
  if (blocked) return blocked;
  // The whole script is shown. A shortened preview would let the unseen end run.
  return {ok:true, data:{kind:"script", label:"Run a script on this page (" + command.code.length + " characters)",
    context:"This code runs in the page with your signed-in access:\n\n" + command.code}};
}

// Runs in the page on the value the script produced. Fixed, packaged code: it
// bounds the data before it leaves the page and names what JSON cannot carry.
async function serialise() {
  let room = 60000, cut = false;
  const open = new Set();
  const text = (value, max) => {
    const out = String(value).slice(0, Math.max(0, Math.min(max, room)));
    if (out.length < String(value).length) cut = true;
    room -= out.length;
    return out;
  };
  const walk = (value, depth) => {
    room -= 4;
    if (room <= 0) { cut = true; return "[cut]"; }
    try {
      if (value === null || typeof value === "boolean") return value;
      if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
      if (typeof value === "string") return text(value, 4000);
      if (typeof value === "undefined") return "[undefined]";
      if (typeof value === "bigint") return text(value + "n", 200);
      if (typeof value === "symbol") return text(String(value), 200);
      if (typeof value === "function") return "[function " + text(value.name || "anonymous", 80) + "]";
      if (value === value.window) return "[window]";
      if (typeof value.nodeType === "number" && typeof value.nodeName === "string") {
        const node = {node:value.nodeName.toLowerCase()};
        if (value.id) node.id = text(value.id, 100);
        if (typeof value.className === "string" && value.className) node.class = text(value.className, 200);
        // Form controls and editors can hold what the user typed.
        if (!/^(input|textarea|select)$/.test(node.node) && !value.isContentEditable)
          node.text = text((value.textContent || "").replace(/\s+/g, " ").trim(), 200);
        return node;
      }
      if (open.has(value)) return "[circular]";
      if (depth > 8) { cut = true; return "[deeper]"; }
      if (value instanceof Error) return {error:text(value.message, 500)};
      if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return "[binary " + value.byteLength + " bytes]";
      if (value instanceof RegExp) return text(String(value), 200);
      open.add(value);
      try {
        if (typeof value.toJSON === "function") return walk(value.toJSON(), depth + 1);
        if (value instanceof Map || value instanceof Set || Array.isArray(value) ||
            (typeof value.length === "number" && typeof value.item === "function")) {
          const out = [];
          for (const item of value) {
            if (out.length >= 500 || room <= 0) { cut = true; break; }
            out.push(walk(item, depth + 1));
          }
          return out;
        }
        const out = {};
        let count = 0;
        for (const key in value) {
          if (++count > 200 || room <= 0) { cut = true; break; }
          let item;
          try { item = value[key]; } catch { item = "[unreadable]"; }
          Object.defineProperty(out, text(key, 100), {value:walk(item, depth + 1), enumerable:true, configurable:true});
        }
        return out;
      } finally { open.delete(value); }
    } catch { return "[unreadable]"; }
  };
  const result = await this;
  if (result === undefined) return JSON.stringify({undefined:true});
  const value = walk(result, 0);
  return JSON.stringify({value, cut});
}

const luhn = digits => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 && (n *= 2) > 9) n -= 9;
    sum += n;
  }
  return sum % 10 === 0;
};

const secretKey = /(?:^|[ _-])(?:password|passwd|pwd|passcode|secret|token|cookie|authorization|credentials?|otp|cvv|cvc|pin|api ?key|private ?key|card ?number|session ?(?:id|token|key))(?:[ _-](?:value|hash))?$/;

// Returns the value with anything secret-looking replaced, and a count.
export function redact(value) {
  let count = 0;
  const hide = () => { count++; return "[redacted]"; };
  const scrub = string => string
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, hide)
    .replace(/eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g, hide)
    .replace(/\bbearer\s+[\w.~+/=-]{8,}|\bbasic\s+[A-Za-z0-9+/]{16,}={0,2}/gi, hide)
    .replace(/(?<![\w.-])[\w.-]{1,64}=[^;\s=]{0,4096}(?:;\s*[\w.-]{1,64}(?:=[^;\s]{0,4096})?)+/g, hide)
    .replace(/([\w-]{0,40}(?:password|passwd|passcode|secret|token|api[_-]?key|authorization|session[_-]?id|\bpwd|\bsid|\botp|\bcvv|\bcvc)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s;&,"'<>[]+)/gi,
      (all, name) => name + hide())
    .replace(/\b(?:sk|rk|pk)[-_][\w-]{16,}|\bgh[pousr]_\w{20,}|\bxox[abprs]-[\w-]{10,}|\bAKIA[0-9A-Z]{16}|\bAIza[\w-]{30,}/g, hide)
    .replace(/\b\d(?:[ -]?\d){12,18}\b/g, run => luhn(run.replace(/\D/g, "")) ? hide() : run)
    .replace(/[\w+/=-]{32,}/g, run =>
      run.split(/[-_/]/).some(part => part.length >= 20 && /[a-z]/i.test(part) && /\d/.test(part)) ||
      (/[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run) && !run.includes("-") && !run.startsWith("/")) ? hide() : run)
    .toWellFormed();
  const walk = (item, key) => {
    const named = secretKey.test(key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase());
    if (named && ((typeof item === "string" && item) || typeof item === "number")) return hide();
    if (typeof item === "string") return scrub(item);
    if (Array.isArray(item)) return item.map(child => walk(child, key));
    if (item === null || typeof item !== "object") return item;
    return Object.fromEntries(Object.entries(item).map(([name, child]) => [scrub(name), walk(child, name)]));
  };
  return {value:walk(value, ""), count};
}

function bounded(raw, cut) {
  const {value, count} = redact(raw);
  const json = JSON.stringify(value) ?? "null";
  const long = json.length > maxResult;
  return {ok:true, data:{
    ...(long ? {preview:json.slice(0, maxResult).toWellFormed()} : {result:value}),
    ...(long || cut ? {truncated:true} : {}), ...(count ? {redacted:count} : {}),
  }};
}

function thrown(details) {
  const error = details.exception ?? {};
  const message = String(error.description ?? error.value ?? error.unserializableValue ?? details.text ?? "Error")
    .split("\n")[0].slice(0, 300);
  const line = (details.stackTrace?.callFrames?.[0]?.lineNumber ?? details.lineNumber ?? 0) + 1;
  // The bridge accepts at most 240 printable characters.
  const safe = redact(message).value.replace(/[\p{C}\p{Z}]+/gu, " ");
  return fail(("The script threw on line " + line + ": " + safe).slice(0, 238).toWellFormed());
}

// Execution contexts announced while a run is pinning its document.
const listening = new WeakMap();
watchLinks((link, method, params) => {
  if (method === "Runtime.executionContextCreated") listening.get(link)?.push(params.context);
});

// Name the current top document's main world, so a navigation between the last
// check and the run cannot move the code to another page.
async function pin(ctx, link) {
  const {frameTree} = await link.send("Page.getFrameTree");
  if (ctx.s.inspector) {
    const id = [...ctx.s.inspector.contexts].at(-1);
    return id === undefined ? null : {contextId:id};
  }
  const seen = [];
  listening.set(link, seen);
  try {
    // Contexts are only announced on enabling, so start from disabled.
    await link.send("Runtime.disable");
    await link.send("Runtime.enable");
    const found = seen.findLast(c => c.auxData?.isDefault && c.auxData.frameId === frameTree.frame.id);
    return found?.uniqueId ? {uniqueContextId:found.uniqueId} : null;
  } finally { listening.delete(link); }
}

// Both exceptions and successful results can carry page data. Recheck after
// evaluation or serialization, as either can change the current document.
async function report(ctx, result) {
  try {
    await ctx.verify();
    if (await guard(ctx)) throw Error();
  } catch {
    return fail("The script ran, but the page then changed or became protected. Check it before repeating the script.");
  }
  return result();
}

export async function run(ctx, command) {
  const refused = refusal(command.code);
  if (refused) return fail(refused);
  let blocked = await guard(ctx);
  if (blocked) return blocked;
  const link = await ctx.link();
  const group = "codex-script";
  try {
    // Nothing has run yet, so a failure here is a known state.
    const context = await pin(ctx, link).catch(() => null);
    if (!context) return fail(moved);
    await ctx.verify();
    blocked = await guard(ctx);
    if (blocked) return blocked;
    const deadline = Date.now() + budget;
    const left = () => Math.max(1, deadline - Date.now());
    let answer;
    try {
      answer = await link.send("Runtime.evaluate", {
        ...context, expression:command.code, objectGroup:group,
        replMode:true, awaitPromise:true, returnByValue:false,
        userGesture:false, timeout:budget,
        // The page's own policy still governs eval inside the script.
        allowUnsafeEvalBlockedByCSP:false,
      }, budget);
    } catch (error) {
      return fail(/cannot find (?:default )?(?:execution )?context|uniqueContextId not found/i.test(error.message) ? moved : unknown);
    }
    if (answer.exceptionDetails) return await report(ctx, () => thrown(answer.exceptionDetails));
    const {result} = answer;
    let raw = result.unserializableValue ?? result.value, cut = false, none = result.type === "undefined";
    if (result.objectId) {
      let reply;
      try {
        reply = await link.send("Runtime.callFunctionOn", {objectId:result.objectId,
          functionDeclaration:serialise.toString(), awaitPromise:true, returnByValue:true, userGesture:false}, left());
      } catch { return fail(unknown); }
      if (reply.exceptionDetails) return await report(ctx, () => thrown(reply.exceptionDetails));
      let parsed;
      try { parsed = JSON.parse(reply.result.value); }
      catch { return fail("The script ran but its result could not be read. Check the page before running it again."); }
      none = !!parsed.undefined;
      raw = parsed.value;
      cut = !!parsed.cut;
    } else if (typeof raw === "string") {
      cut = raw.length > 60000;
      raw = raw.slice(0, 60000);
    }
    return await report(ctx, () => none ? {ok:true, data:{undefined:true}} : bounded(raw, cut));
  } finally {
    // Best effort. A link that timed out is already detached.
    if (!link.closed) {
      link.send("Runtime.releaseObjectGroup", {objectGroup:group}).catch(() => {});
      if (!ctx.s.inspector) link.send("Runtime.disable").catch(() => {});
    }
  }
}
