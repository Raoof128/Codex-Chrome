import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import test from "node:test";
import {setImmediate as turn} from "node:timers/promises";
import {fileURLToPath} from "node:url";
import {LinkError, dialogMessage} from "../../extension/shared-tab/cdp.mjs";
import {parseExtra} from "../../extension/shared-tab/commands.mjs";
import * as dialogs from "../../extension/shared-tab/dialogs.mjs";
import {compilePattern, record} from "../../extension/shared-tab/inspector.mjs";
import {createSharedTabServer} from "../../spikes/connection/shared_tab_mcp.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const origin = "https://shop.example";
const page = origin + "/list";

function context({dialog, late, link = dialog ? {dialog, paged:true} : null, allowed = () => true, url = page} = {}) {
  const sent = [];
  const ctx = {origin, allowed, verified:0, sent,
    async url() { return url; },
    s:{link},
    async verify() { this.verified++; },
    async watch() {
      if (late) throw Object.assign(new LinkError("Chrome did not confirm."), {late:true});
      return this.s.link = {dialog:null, paged:true};
    }};
  if (link) link.send = async (method, params) => { sent.push([method, params]); return {}; };
  return ctx;
}
const make = (type, message = "Delete it?", extra = {}) => ({id:crypto.randomUUID(), type, message, url:origin + "/list", ...extra});
const answer = async (ctx, command) => {
  const ready = await dialogs.prepare(ctx, command);
  return ready.ok ? dialogs.run(ctx, command) : ready;
};

test("status watches, then reports a dialog as bounded website text without its default", async () => {
  const ctx = context();
  const first = await dialogs.prepare(ctx, {action:"status"});
  assert.deepEqual([first.done, first.data.open], [true, false]);
  assert.match(first.data.note, /earlier one/);
  assert.equal((await dialogs.prepare(ctx, {action:"status"})).data.note, undefined);
  ctx.s.link.dialog = make("prompt", "Name\u202e\n" + "x".repeat(3000), {defaultPrompt:"PREFILLED"});
  const {data} = await dialogs.prepare(ctx, {action:"status"});
  assert.equal(data.message.length, 1000);
  assert.ok(!/[\u202e\n]/.test(data.message));
  assert.equal(data.hasDefault, true);
  assert.equal(data.default, "PREFILLED");
  assert.match(data.messageSource, /Website text/);
});

test("status says plainly when an earlier dialog cannot be answered", async () => {
  const result = await dialogs.prepare(context({late:true}), {action:"status"});
  assert.equal(result.ok, false);
  assert.match(result.error, /cannot be answered from here/);
});

test("a private message or default is withheld whole, in status and in review", async () => {
  for (const dialog of [make("alert", "Your verification code is 482 913 for HOLDER"),
    make("confirm", "x".repeat(2000) + " HOLDER your pass\u200bword"),
    make("prompt", "HOLDER name?", {defaultPrompt:"card number 4111"})]) {
    const ctx = context({dialog});
    const {data} = await dialogs.prepare(ctx, {action:"status"});
    assert.match(data.message, /Ask the user to read it in Chrome/);
    assert.ok(!/482|HOLDER|4111|xxx/.test(JSON.stringify(data)));
    const review = await dialogs.prepare(ctx, {action:"dismiss"});
    assert.ok(!/482|HOLDER|4111|xxx/.test(JSON.stringify(review)));
    if (dialog.type !== "alert") assert.equal((await dialogs.prepare(ctx, {action:"accept"})).ok, false);
  }
});

test("dialogs on sign-in and payment pages stay with the user, and no watch starts there", async () => {
  for (const [url, dialogUrl] of [[origin + "/checkout/step", page], [page, origin + "/payment"], [undefined, page]]) {
    const ctx = context({dialog:make("confirm", "HOLDER", {url:dialogUrl}), url:url ?? "not a url"});
    for (const action of ["status", "accept", "dismiss"]) {
      const result = await dialogs.prepare(ctx, {action});
      assert.equal(result.ok, false, action);
      assert.match(result.error, /in Chrome/);
      assert.ok(!JSON.stringify(result).includes("HOLDER"));
    }
  }
  const unwatched = context({url:origin + "/account/password"});
  unwatched.watch = async () => assert.fail("watched a restricted page");
  assert.equal((await dialogs.prepare(unwatched, {action:"status"})).ok, false);
  const moved = context({dialog:make("confirm")});
  const command = {action:"accept"};
  await dialogs.prepare(moved, command);
  moved.url = async () => origin + "/wallet";
  assert.equal((await dialogs.run(moved, command)).ok, false);
  assert.deepEqual(moved.sent, []);
});

test("checks read the whole message, and a long one cannot be accepted", async () => {
  const hiddenSpend = context({dialog:make("confirm", "a ".repeat(3000) + "Confirm purchase")});
  assert.match((await dialogs.prepare(hiddenSpend, {action:"accept"})).error, /payment/);
  for (const type of ["alert", "confirm", "prompt"]) {
    const ctx = context({dialog:make(type, "Terms ".repeat(400))});
    const {data} = await dialogs.prepare(ctx, {action:"status"});
    assert.equal(data.truncated, true);
    assert.equal(data.message.length, 1000);
    assert.match((await answer(ctx, {action:"accept"})).error, /too long/);
    assert.deepEqual(ctx.sent, []);
    assert.ok((await answer(ctx, {action:"dismiss"})).ok);
  }
});

test("a prompt's default is only sent after status and review show it exactly", async () => {
  const ctx = context({dialog:make("prompt", "Name the list", {defaultPrompt:"  Untitled\u200clist "})});
  const unseen = await dialogs.prepare(ctx, {action:"accept"});
  assert.match(unseen.error, /status/);
  assert.equal((await dialogs.prepare(ctx, {action:"status"})).data.default, "  Untitled\u200clist ");
  const command = {action:"accept"};
  assert.ok((await dialogs.prepare(ctx, command)).data.context.endsWith("will be sent:   Untitled\u200clist "));
  await dialogs.run(ctx, command);
  assert.equal(ctx.sent[0][1].promptText, "  Untitled\u200clist ");
  for (const defaultPrompt of ["a\nb", "safe\u202etxt", "zero\u200bwidth", "x".repeat(1001)]) {
    const hidden = context({dialog:make("prompt", "Name?", {defaultPrompt})});
    assert.equal((await dialogs.prepare(hidden, {action:"status"})).data.default, undefined);
    assert.match((await answer(hidden, {action:"accept"})).error, /cannot be shown exactly/);
    assert.deepEqual(hidden.sent, []);
    assert.ok((await answer(hidden, {action:"accept", text:"Pens"})).ok);
  }
});

test("the review shows everything the gate allows and marks what it cuts", async () => {
  const long = context({dialog:make("confirm", "y".repeat(990))});
  assert.ok((await dialogs.prepare(long, {action:"accept"})).data.context.includes("y".repeat(990)));
  const cut = context({dialog:make("confirm", "y".repeat(1500))});
  const review = (await dialogs.prepare(cut, {action:"dismiss"})).data.context;
  assert.ok(review.includes("y".repeat(1000)) && !review.includes("y".repeat(1001)));
  assert.match(review, /\[Truncated/);
});

test("invisible characters cannot hide a word, whether they split it or join two", async () => {
  for (const mark of ["\u200c", "\u200b", "\u00ad", "\u034f", "\u2062", "\ufe0f", "\u{e0041}"]) {
    for (const message of [`Enter your pass${mark}word`, `Your security${mark}code`, `کد${mark}ملی`]) {
      const ctx = context({dialog:make("prompt", message)});
      assert.equal((await dialogs.prepare(ctx, {action:"accept", text:"1"})).ok, false, JSON.stringify(message));
    }
    for (const message of [`Confirm pur${mark}chase?`, `Confirm${mark}purchase?`])
      assert.equal((await dialogs.prepare(context({dialog:make("confirm", message)}), {action:"accept"})).ok, false, JSON.stringify(message));
  }
});

test("a blocked frame's dialog stays closed", async () => {
  const blocked = context({dialog:make("confirm", "PRIVATE", {url:"https://bad.example/x"}), allowed:site => site === origin});
  for (const action of ["status", "accept", "dismiss"]) {
    const result = await dialogs.prepare(blocked, {action});
    assert.equal(result.ok, false);
    assert.ok(!JSON.stringify(result).includes("PRIVATE"));
  }
});

test("accept and dismiss are labelled, then answer exactly the reviewed dialog", async () => {
  const ctx = context({dialog:make("confirm")});
  const command = {action:"accept"};
  const ready = await dialogs.prepare(ctx, command);
  assert.equal(ready.data.label, "Accept the confirm dialog");
  assert.match(ready.data.context, /Delete it\?/);
  assert.deepEqual(ctx.sent, [], "prepare answers nothing");
  assert.equal((await dialogs.run(ctx, command)).data.answered, "accept");
  assert.deepEqual(ctx.sent, [["Page.handleJavaScriptDialog", {accept:true}]]);

  const swapped = context({dialog:make("confirm", "Save draft?")});
  const stale = {action:"accept"};
  await dialogs.prepare(swapped, stale);
  swapped.s.link.dialog = make("confirm", "Delete everything?");
  const refused = await dialogs.run(swapped, stale);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Nothing was answered/);
  swapped.s.link.dialog = null;
  assert.equal((await dialogs.run(swapped, stale)).ok, false);
  assert.deepEqual(swapped.sent, []);
});

test("a dialog that closes while the tab is rechecked is not answered", async () => {
  const ctx = context({dialog:make("confirm")});
  const command = {action:"dismiss"};
  await dialogs.prepare(ctx, command);
  ctx.verify = async () => { ctx.s.link.dialog = null; };
  assert.equal((await dialogs.run(ctx, command)).ok, false);
  assert.deepEqual(ctx.sent, []);
});

test("prompts take text, private and payment dialogs are left to the user", async () => {
  const name = context({dialog:make("prompt", "Name the list", {defaultPrompt:"Untitled"})});
  assert.ok((await answer(name, {action:"accept", text:"Pens"})).ok);
  assert.deepEqual(name.sent[0][1], {accept:true, promptText:"Pens"});
  for (const message of ["Enter your password", "Verification code", "Card number?", "Your PIN", "رمز عبور", "Security code"]) {
    const ctx = context({dialog:make("prompt", message)});
    const result = await answer(ctx, {action:"accept", text:"123456"});
    assert.equal(result.ok, false, message);
    assert.ok((await answer(ctx, {action:"dismiss"})).ok);
    assert.deepEqual(ctx.sent, [["Page.handleJavaScriptDialog", {accept:false}]]);
  }
  for (const message of ["Confirm purchase?", "Pay $40 now?", "Place your order?"]) {
    const ctx = context({dialog:make("confirm", message)});
    assert.equal((await answer(ctx, {action:"accept"})).ok, false, message);
    assert.deepEqual(ctx.sent, []);
  }
  assert.equal((await answer(context({dialog:make("confirm")}), {action:"accept", text:"x"})).ok, false);
  assert.equal((await answer(context(), {action:"accept"})).ok, false);
});

test("Chrome saying no dialog is showing is a known result, other failures are not", async () => {
  for (const [message, known] of [["No dialog is showing", true], ["socket closed", false]]) {
    const ctx = context({dialog:make("confirm")});
    const command = {action:"accept"};
    await dialogs.prepare(ctx, command);
    ctx.s.link.send = async () => { throw Error(message); };
    if (known) assert.match((await dialogs.run(ctx, command)).error, /Nothing was answered/);
    else await assert.rejects(dialogs.run(ctx, command));
  }
});

test("the private and purchase vocabulary matches the page guard", () => {
  const page = readFileSync(root + "extension/shared-tab/page.mjs", "utf8");
  for (const name of ["sensitive", "purchase"])
    assert.ok(page.includes(`const ${name} = ${dialogs[name]};`), name);
});

test("all three layers accept and refuse the same arguments", async () => {
  const cases = [
    ["console", {pattern:"^(GET|POST) .*x$"}, true], ["console", {pattern:"a{2,4}"}, true],
    ["console", {pattern:"\\d+\\.\\\\"}, true],
    ["console", {pattern:"(a)\\1"}, false], ["console", {pattern:"a(?=b)"}, false], ["console", {pattern:"x".repeat(81)}, false],
    ["console", {pattern:""}, false], ["console", {scope:"all"}, false],
    ["network", {scope:"all", errors:true, query:"api"}, true], ["network", {scope:"page"}, false],
    ["network", {pattern:"a"}, false], ["network", {errors:"yes"}, false], ["network", {headers:true}, false],
    ["dialog", {action:"status"}, true], ["dialog", {action:"accept", text:"Pens"}, true],
    ["dialog", {action:"dismiss", text:"x"}, false], ["dialog", {action:"auto"}, false], ["dialog", {action:"accept", dialogId:"x"}, false],
  ];
  const python = spawnSync("python3", ["-B", "-c",
    "import json,sys\nfrom packages.shared_tab import commands\nout=[]\n" +
    "for op,args,_ in json.load(sys.stdin):\n  try: commands.validate({'id':'1','op':op,**args}); out.append(True)\n" +
    "  except Exception: out.append(False)\nprint(json.dumps(out))"],
    {cwd:root, input:JSON.stringify(cases), encoding:"utf8"});
  assert.equal(python.status, 0, python.stderr);
  const server = createSharedTabServer({request:async () => ({}), close() {}});
  const schema = op => server._registeredTools["tab_" + op].inputSchema;
  const expected = cases.map(([, , ok]) => ok);
  assert.deepEqual(JSON.parse(python.stdout), expected, "python");
  assert.deepEqual(cases.map(([op, args]) => schema(op).safeParse(args).success), expected, "mcp");
  const worker = await workerHarness();
  try {
    const results = [];
    for (const [i, [op, args]] of cases.entries()) {
      await worker.command("v" + i, op, args);
      results.push(worker.port.sent.at(-1).error !== "Unsupported shared-tab request.");
    }
    assert.deepEqual(results, expected, "worker");
    assert.equal(parseExtra({type:"command", id:"1", op:"dialog", action:"status"}).action, "status");
  } finally { await worker.close(); }
});

test("patterns match like the simple expressions they look like, without backtracking", () => {
  const match = (pattern, text) => compilePattern(pattern)(text);
  assert.ok(match("error", "A TypeError: x"));
  assert.ok(match("^get|post$", "GET /x"));
  assert.ok(match("status [45]\\d\\d", "status 503"));
  assert.ok(!match("status [^45]", "status 503"));
  assert.ok(match("a(bc){2}d", "abcbcd") && !match("a(bc){2}d", "abcd"));
  assert.ok(match("(?:ab)*c?$", "xx"));
  for (const bad of ["\\b", "(?<n>a)", "a++x*{", "*a", "(a", "a)", "[a", "a{3,2}", "^*"])
    assert.equal(compilePattern(bad), null, bad);
  const started = performance.now();
  assert.ok(!match("(a+)+(a|a)*(.*.*)*$b", "a".repeat(512)));
  assert.ok(performance.now() - started < 2000);
});

const inspector = () => ({origin, frame:"top", contexts:new Set([1]), console:[], network:[], external:[]});
const request = (d, id, url, {frameId = "top", status = 200, failure} = {}) => {
  record(d, "Network.requestWillBeSent", {requestId:id, frameId, timestamp:1, type:"Fetch",
    request:{url, method:"POST", headers:{cookie:"PRIVATE"}, postData:"PRIVATE"}});
  if (failure) record(d, "Network.loadingFailed", {requestId:id, timestamp:1.25, type:"Fetch", errorText:failure});
  else {
    record(d, "Network.responseReceived", {requestId:id, frameId, type:"Fetch", response:{url, status, headers:{x:"PRIVATE"}}});
    record(d, "Network.loadingFinished", {requestId:id, timestamp:1.5});
  }
};

test("path segments that look like credentials are filtered, ordinary ones stay", () => {
  const path = value => {
    const d = inspector();
    request(d, "1", origin + value);
    return d.network[0].path;
  };
  for (const [value, expected] of [
    ["/a/" + "x".repeat(24), "/a/[filtered]"],
    ["/a/x7Kq9mZp2Lab", "/a/[filtered]"],
    ["/a/QwErTyUiOpAsDf", "/a/[filtered]"],
    ["/a/k3j9-2hd8f7q6w5e4r3", "/a/[filtered]"],
    ["/a/9f86d081884c", "/a/[filtered]"],
    ["/u/123e4567-e89b-12d3-a456-426614174000/x", "/u/[filtered]/x"],
    ["/u/eyJhbGci.eyJzdWIi.c2ln", "/u/[filtered]"],
    ["/u/a%40b.test", "/u/[filtered]"],
    ["/reset/MQ/abc-12", "/reset/[filtered]/[filtered]"],
    ["/verify/482913", "/verify/[filtered]"],
    ["/invite/sunny", "/invite/[filtered]"],
    ["/accounts/verify-email/zz9", "/accounts/verify-email/[filtered]"],
    ["/s/session/abc", "/s/[filtered]"],
    ["/password-reset-confirmation-link-flow/sunny", "/[filtered]/[filtered]"],
    ["/reset%2F482913", "/[filtered]"],
    ["/a/token%3Asunny/next", "/a/[filtered]/[filtered]"],
    ["/a/invite%3Dsunny", "/a/[filtered]"],
    ["/api/v1/products/search", "/api/v1/products/search"],
    ["/docs/getting-started/internationalization", "/docs/getting-started/internationalization"],
    ["/keyboard/getUserSettings/item-42", "/keyboard/getUserSettings/item-42"],
  ]) assert.equal(path(value), expected, value);
});

test("network records timing and failures, keeps other origins apart and redacts tokens", () => {
  const d = inspector();
  request(d, "1", origin + "/api/v1/products/search?q=PRIVATE#PRIVATE");
  request(d, "2", "https://cdn.example/u/someone%40mail.test/1234567890123/aB3dE5fG7hJ9kL1mN3pQ?sig=PRIVATE", {status:404});
  request(d, "3", "https://api.example/v1", {failure:"net::ERR_BLOCKED_BY_CLIENT"});
  request(d, "4", "https://frame.example/x", {frameId:"child"});
  request(d, "5", "data:text/plain,PRIVATE");
  assert.deepEqual(d.network.map(({seq, ...row}) => row),
    [{path:"/api/v1/products/search", status:200, type:"Fetch", cached:false, method:"POST", duration:500}]);
  assert.equal(d.external.length, 2);
  assert.equal(d.external[0].origin, "https://cdn.example");
  assert.equal(d.external[0].path, "/u/[filtered]/[filtered]/[filtered]");
  assert.deepEqual([d.external[1].status, d.external[1].duration], [0, 250]);
  assert.match(d.external[1].failure, /ERR_BLOCKED_BY_CLIENT/);
  assert.ok(!/PRIVATE|someone|1234567890123/.test(JSON.stringify([d.network, d.external])));
});

test("uncaught errors carry a short message and a source line without the query", () => {
  const d = inspector();
  record(d, "Runtime.exceptionThrown", {exceptionDetails:{executionContextId:1, text:"Uncaught", lineNumber:11,
    url:origin + "/app.js?key=PRIVATE", exception:{description:"TypeError: boom\n    at f (https://shop.example/app.js?key=PRIVATE:12:1)"}}});
  record(d, "Runtime.exceptionThrown", {exceptionDetails:{executionContextId:9, text:"other frame"}});
  assert.deepEqual(d.console, [{type:"error", text:"Uncaught: TypeError: boom", source:"/app.js:12"}]);
});

// The real worker with a fake Chrome: one automatic YOLO task on one tab.
async function workerHarness() {
  const event = () => {
    const all = [];
    return {addListener:fn => all.push(fn), emit:(...args) => all.map(fn => fn(...args))};
  };
  const tab = {id:1, windowId:5, active:true, url:origin + "/list", status:"complete"};
  const port = {onMessage:event(), onDisconnect:event(), sent:[], postMessage(m) { this.sent.push(m); }, disconnect() {}};
  const scripts = [], sent = [], attached = [];
  const state = {hang:null, dialog:params => chrome.debugger.onEvent.emit({tabId:1}, "Page.javascriptDialogOpening",
    {type:"confirm", message:"Remove it?", url:tab.url, ...params}), reload:async () => {}, remove:async () => {}};
  const prefix = "chrome-extension://x/";
  const onMessage = event(), onActivated = event(), onUpdated = event(), onRemoved = event();
  let opens = 0;
  const standby = {onMessage:event(), onDisconnect:event(), postMessage() {}, disconnect() {}};
  const chrome = {
    commands:{onCommand:event()}, alarms:{onAlarm:event(), clear:async () => {}, create:async () => {}},
    runtime:{id:"x", getURL:f => prefix + f, getManifest:() => ({version:"0.15.0"}), onMessage, sendMessage:async () => {},
      onStartup:event(), onInstalled:event(), connectNative:() => opens++ === 0 ? standby : port},
    action:{setBadgeText:async () => {}, setBadgeBackgroundColor:async () => {}, openPopup:async () => {}},
    tabs:{query:async () => [tab], get:async () => tab, onUpdated, onActivated, onRemoved, onReplaced:event(), onDetached:event(),
      reload:(...a) => state.reload(...a), update:async () => {}, remove:(...a) => state.remove(...a),
      create:async () => tab, group:async () => 4},
    tabGroups:{update:async () => {}},
    windows:{getLastFocused:async () => ({id:5, state:"normal"}), onFocusChanged:event(), WINDOW_ID_NONE:-1},
    permissions:{onAdded:event(), onRemoved:event(), contains:async () => true},
    debugger:{onEvent:event(), onDetach:event(),
      attach:async () => { attached.push(1); }, detach:async () => { attached.pop(); },
      sendCommand:async (target, method, params) => {
        sent.push([method, params]);
        if (method === "Page.getFrameTree") return {frameTree:{frame:{id:"top", url:tab.url}}};
        return {};
      }},
    scripting:{executeScript:async ({args, files}) => {
      if (files || args.length === 1) return [{documentId:"doc1", frameId:0}];
      const phase = args[2] ?? "scroll";
      scripts.push(phase);
      if (state.hang === phase) return new Promise(() => {});
      return [{documentId:"doc1", frameId:0, result:{ok:true, data:phase === "prepare" ? {kind:"button", label:"Remove"} : {}}}];
    }},
  };
  const previous = globalThis.chrome;
  globalThis.chrome = chrome;
  await import("../../extension/shared-tab/worker.mjs?dialogs=" + crypto.randomUUID());
  standby.onMessage.emit({type:"ready"});
  await turn();
  port.onMessage.emit({type:"ready"});
  const channel = "a".repeat(32);
  const command = async (id, op, extra = {}) => {
    port.onMessage.emit({type:"command", id, op, channel, ...extra});
    for (let i = 0; i < 100 && !port.sent.some(m => m.id === id); i++) await new Promise(r => setTimeout(r, 5));
    return port.sent.findLast(m => m.id === id);
  };
  await command("start", "start", {chromeYolo:true});
  return {chrome, tab, port, command, scripts, sent, attached, state, onActivated, onUpdated, onRemoved,
    async close() {
      await new Promise(resolve => onMessage.emit({ui:"stop"}, {id:"x", url:prefix + "popup.html"}, resolve));
      if (previous) globalThis.chrome = previous; else delete globalThis.chrome;
    }};
}
const run = fn => async () => {
  const worker = await workerHarness();
  try { await fn(worker); } finally { await worker.close(); }
};

test("an open dialog fails page operations at once and can still be answered", run(async w => {
  await w.command("read", "read");
  assert.equal((await w.command("s", "dialog", {action:"status"})).data.open, false);
  w.state.dialog();
  const before = w.scripts.length;
  for (const [id, op, extra] of [["r","read"], ["c","click",{ref:"a"}], ["n","reload"], ["p","pixel",{action:"left_click",x:1,y:1}]])
    assert.equal((await w.command(id, op, extra)).error, dialogMessage, op);
  assert.equal(w.scripts.length, before, "no page script ran");
  assert.equal((await w.command("s2", "dialog", {action:"status"})).data.message, "Remove it?");
  assert.equal((await w.command("a", "dialog", {action:"accept"})).data.answered, "accept");
  assert.deepEqual(w.sent.at(-1), ["Page.handleJavaScriptDialog", {accept:true}]);
  assert.ok((await w.command("r2", "read")).ok);
}));

test("a click that raises a dialog returns instead of hanging", run(async w => {
  await w.command("read", "read");
  await w.command("s", "dialog", {action:"status"});
  w.state.hang = "apply";
  const click = w.command("c", "click", {ref:"a"});
  for (let i = 0; i < 100 && !w.scripts.includes("apply"); i++) await turn();
  w.state.dialog();
  const result = await click;
  assert.equal(result.ok, true);
  assert.equal(result.data.dialog, true);
  assert.match(result.data.note, /Do not repeat/);
}));

test("reload and close report a leave-page dialog instead of waiting", run(async w => {
  await w.command("read", "read");
  await w.command("s", "dialog", {action:"status"});
  w.state.reload = async () => {
    w.tab.status = "loading";
    w.onUpdated.emit(1, {status:"loading"}, w.tab);
    w.state.dialog({type:"beforeunload", message:""});
  };
  const held = await w.command("n", "reload");
  assert.deepEqual([held.ok, held.data.navigated, held.data.dialog], [true, false, "beforeunload"]);
  const status = await w.command("s2", "dialog", {action:"status"});
  assert.equal(status.data.type, "beforeunload", "no document is needed to see it");
  assert.equal((await w.command("d", "dialog", {action:"dismiss"})).data.answered, "dismiss");
  assert.deepEqual(w.sent.at(-1), ["Page.handleJavaScriptDialog", {accept:false}]);
  assert.equal(w.attached.length, 1);
}));

test("accepting a leave-page dialog that closes the tab still returns a result", run(async w => {
  // close needs a tab that this chat opened.
  await w.command("o", "open", {url:origin + "/list"});
  w.tab.groupId = 4;
  await w.command("read", "read");
  await w.command("s", "dialog", {action:"status"});
  let closeTab;
  w.state.remove = () => new Promise(resolve => {
    closeTab = () => { w.onRemoved.emit(1); resolve(); };
    w.state.dialog({type:"beforeunload", message:""});
  });
  const held = await w.command("x", "close");
  assert.deepEqual([held.ok, held.data.closed], [true, false]);
  w.chrome.debugger.sendCommand = async (target, method) => { if (method === "Page.handleJavaScriptDialog") closeTab(); return {}; };
  assert.equal((await w.command("a", "dialog", {action:"accept"})).data.answered, "accept");
}));

test("console and network work on a background automatic tab and survive a tab switch", run(async w => {
  await w.command("read", "read");
  w.tab.active = false;
  assert.equal((await w.command("d", "debug", {action:"start"})).data.debugging, true);
  w.onActivated.emit({tabId:9, windowId:5});
  w.chrome.debugger.onEvent.emit({tabId:1}, "Network.requestWillBeSent",
    {requestId:"1", frameId:"top", timestamp:1, request:{url:"https://cdn.example/a.js", method:"GET"}});
  w.chrome.debugger.onEvent.emit({tabId:1}, "Network.loadingFailed",
    {requestId:"1", timestamp:2, type:"Script", errorText:"net::ERR_FAILED"});
  assert.deepEqual((await w.command("n", "network")).data.entries, []);
  const all = await w.command("n2", "network", {scope:"all", errors:true});
  assert.equal(all.data.entries[0].origin, "https://cdn.example");
  assert.match(all.data.scope, /all origins/);
  assert.ok((await w.command("c", "console", {pattern:"^x"})).ok);
}));

test("pending requests retain only a scrubbed fallback for failures and redirects", () => {
  const d = inspector();
  const pending = (requestId,url,redirectResponse) =>
    record(d,"Network.requestWillBeSent",{requestId,frameId:"top",timestamp:1,type:"Fetch",
      request:{url,method:"GET"},redirectResponse});
  pending("first",origin + "/invite/PRIVATE?key=PRIVATE#PRIVATE");
  pending("other","https://other.example/items?key=PRIVATE");
  assert.doesNotMatch(JSON.stringify([...d.requests.values()]),/PRIVATE/);
  record(d,"Network.loadingFailed",{requestId:"first",timestamp:1.25,errorText:"cancelled"});
  assert.equal(d.network[0].path,"/invite/[filtered]");
  assert.equal(d.network[0].duration,250);
  pending("other",origin + "/new?key=PRIVATE",{status:302});
  assert.equal(d.external[0].origin,"https://other.example");
  assert.equal(d.external[0].path,"/items");
  assert.equal(d.external[0].status,302);
  record(d,"Network.loadingFailed",{requestId:"other",timestamp:2,errorText:"cancelled"});
  assert.equal(d.network.at(-1).path,"/new");
  assert.equal(d.requests.size,0);
  assert.doesNotMatch(JSON.stringify(d),/PRIVATE/);
});
