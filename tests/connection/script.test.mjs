import assert from 'node:assert/strict';
import http from 'node:http';
import { setImmediate as turn } from 'node:timers/promises';
import test from 'node:test';
import { chromium } from '../../spikes/connection/node_modules/playwright/index.mjs';
import { openLink, setupLinks, unlink } from '../../extension/shared-tab/cdp.mjs';
import { prepare, redact, run } from '../../extension/shared-tab/script.mjs';

const offMessage = 'Page scripts are off. The user can turn them on in Codex Shared Tab, Access.';

function unit(overrides = {}) {
  const calls = [];
  return { calls, scripts: true, s: {}, async verify() {}, async link() { calls.push('link'); throw Error('no link'); },
    async page(phase, request) { calls.push(phase + ':' + request.op); return { ok: true, data: {} }; }, ...overrides };
}

test('page scripts are refused when off, with no hint about the page', async () => {
  const ctx = unit({ scripts: false });
  for (const step of [prepare, run]) assert.deepEqual(await step(ctx, { code: '1' }), { ok: false, error: offMessage });
  assert.deepEqual(ctx.calls, []);
});

test('the static check refuses credential and storage reads before the page is touched', async () => {
  for (const code of ['document.cookie', 'document["cook\\u0069e"]', 'document.\\u0063ookie', 'localStorage.getItem("a")',
    'window.sessionStorage', 'indexedDB.databases()', 'navigator.credentials.get({})', 'cookieStore.getAll()',
    'document.querySelector("input[type=password]").value', 'x /*\u202e*/']) {
    const ctx = unit();
    for (const step of [prepare, run]) {
      const result = await step(ctx, { code });
      assert.equal(result.ok, false, code);
      assert.ok(result.error.length <= 240);
    }
    assert.deepEqual(ctx.calls, [], code);
  }
});

test('review shows the whole script and a protected page stops both phases', async () => {
  const code = 'const a = 1;\n' + '//x\n'.repeat(3000) + 'a';
  const prepared = await prepare(unit(), { code });
  assert.equal(prepared.ok, true);
  assert.ok(prepared.data.context.endsWith(code));
  assert.match(prepared.data.label, /Run a script/);
  // Nothing that lets worker.decide() skip the review in trusted mode.
  assert.equal(prepared.data.disclosure, undefined);
  assert.equal(prepared.data.autoLink, undefined);
  const refusal = { ok: false, error: 'This page contains a protected field.' };
  const ctx = unit({ async page() { return refusal; } });
  assert.deepEqual(await prepare(ctx, { code: '1' }), refusal);
  assert.deepEqual(await run(ctx, { code: '1' }), refusal);
  assert.deepEqual(ctx.calls, []);
});

test('late document and protection changes withhold evaluation and serialization exceptions', async () => {
  for (const phase of ['Runtime.evaluate', 'Runtime.callFunctionOn']) {
    for (const change of ['navigation', 'protection']) {
      let executed = false;
      const link = { async send(method) {
        if (method === phase) {
          executed = true;
          return { exceptionDetails: { text: 'local detail' } };
        }
        if (method === 'Runtime.evaluate') return { result: { objectId: 'test' } };
        return {};
      } };
      const ctx = unit({
        s: { inspector: { contexts: new Set([1]) } },
        async link() { return link; },
        async verify() { if (executed && change === 'navigation') throw Error('moved'); },
        async page() { return { ok: !(executed && change === 'protection') }; },
      });
      const result = await run(ctx, { code: '1' });
      assert.equal(executed, true);
      assert.equal(result.ok, false);
      assert.match(result.error, /script ran, but/);
      assert.doesNotMatch(result.error, /local detail/);
    }
  }
});

test('secret-looking values are replaced and counted', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl';
  const input = [jwt, 'Authorization: Bearer abc123def456ghi789', 'sid=abc123; theme=dark', 'password=hunter2',
    '{"api_key": "k-123"}', '-----BEGIN RSA PRIVATE KEY-----\nMIIB\n-----END RSA PRIVATE KEY-----',
    'card 4111 1111 1111 1111', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    { accessToken: 'x1', nested: { clientSecret: 9, password: 'p' } }];
  const { value, count } = redact(input);
  const text = JSON.stringify(value);
  for (const secret of ['eyJ', 'abc123def456', 'sid=abc', 'hunter2', 'k-123', 'MIIB', '4111', 'ghp_', '"x1"', '"p"'])
    assert.ok(!text.includes(secret), secret + ' in ' + text);
  assert.ok(count >= 10);
  const plain = ['Blue pens, pack of 12', 'https://shop.example/products/blue-pens-pack-of-twelve-refills',
    'Order 1234 5678 9012 3456', { tokenCount: 4, spinner: 'x' }];
  assert.deepEqual(redact(plain), { value: plain, count: 0 });
});

// Real Runtime semantics: the extension's own link code over a DevTools session.
test('scripts evaluate in the page main world', { timeout: 120000 }, async t => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.setHeader('content-security-policy', "script-src 'none'");
    response.end('<title>Shop</title><h1 id="top" class="big">Pens</h1><input id="q" value="typed by user">' +
      '<p>' + request.url + '</p>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chromium' });
  t.after(async () => { if (s) unlink(s); await browser.close(); server.close(); delete globalThis.chrome; });
  const page = await browser.newPage();
  await page.goto(origin);
  const listeners = [], sent = [], s = { tabId: 1 };
  let cdp;
  globalThis.chrome = { debugger: {
    onEvent: { addListener: fn => listeners.push(fn) }, onDetach: { addListener() {} },
    async attach() {
      cdp = await page.context().newCDPSession(page);
      cdp.on('Runtime.executionContextCreated', params => listeners.forEach(fn => fn({ tabId: 1 }, 'Runtime.executionContextCreated', params)));
    },
    async detach() { await cdp.detach().catch(() => {}); },
    async sendCommand(target, method, params) { sent.push([method, params]); return cdp.send(method, params); },
  } };
  setupLinks(() => {});
  let beforeVerify = null;
  const ctx = { scripts: true, s, async page() { return { ok: true, data: {} }; },
    link: () => openLink(s, 'input', () => true),
    async verify() { const step = beforeVerify; beforeVerify = null; await step?.(); } };
  const evaluate = code => run(ctx, { code });
  const value = async code => {
    const reply = await evaluate(code);
    assert.equal(reply.ok, true, code + ': ' + reply.error);
    return reply.data.undefined ? undefined : reply.data.result;
  };

  await t.test('values', async () => {
    assert.equal(await value('1 + 1'), 2);
    assert.equal(await value('const n = await Promise.resolve(5); n'), 5);
    assert.equal(await value('const n = 6; n'), 6, 'declarations can repeat across runs');
    assert.equal(await value('new Promise(done => setTimeout(done, 20, 7))'), 7);
    assert.equal(await value('document.title'), 'Shop');
    assert.equal(await value('undefined'), undefined);
    assert.equal(await value('null'), null);
    assert.equal(await value('0/0'), 'NaN');
    assert.equal(await value('10n'), '10n');
    assert.equal(await value('(function named() {})'), '[function named]');
    assert.equal(await value('window'), '[window]');
    assert.deepEqual(await value('document.querySelector("h1")'), { node: 'h1', id: 'top', class: 'big', text: 'Pens' });
    assert.deepEqual(await value('document.querySelectorAll("input")'), [{ node: 'input', id: 'q' }]);
    assert.deepEqual(await value('const o = {a:1n, m:new Map([[1,2]]), s:new Set([3])}; o.self = o; o'),
      { a: '1n', m: [[1, 2]], s: [3], self: '[circular]' });
    assert.deepEqual(await value('({get a() { throw 1 }, b: 2})'), { a: '[unreadable]', b: 2 });
  });

  await t.test('results are bounded and redacted', async () => {
    const long = await evaluate('Array.from({length: 40}, (_, i) => "word ".repeat(200) + i)');
    assert.equal(long.data.truncated, true);
    assert.equal(long.data.preview.length, 20000);
    const secret = await evaluate('({token: "abc", note: "secret=hunter2"})');
    assert.equal(secret.data.redacted, 2);
    assert.ok(!JSON.stringify(secret).includes('hunter2'));
  });

  await t.test('errors give message and line only', async () => {
    for (const [code, pattern] of [['const a = 1;\nthrow new Error("boom")', /^The script threw on line 2: Error: boom$/],
      ['await Promise.reject(new TypeError("no"))', /TypeError: no$/], ['Promise.reject(3)', /: 3$/],
      ['return 1', /SyntaxError: Illegal return/], ['eval("1")', /EvalError/]]) {
      const reply = await evaluate(code);
      assert.equal(reply.ok, false);
      assert.match(reply.error, pattern);
    }
  });

  await t.test('uses no user gesture and keeps the page policy', () => {
    const [, params] = sent.findLast(([method]) => method === 'Runtime.evaluate');
    assert.equal(params.userGesture, false);
    assert.equal(params.allowUnsafeEvalBlockedByCSP, false);
    assert.ok(params.uniqueContextId);
  });

  await t.test('a navigation before dispatch runs nothing on the new page', async () => {
    beforeVerify = () => page.goto(origin + '/next');
    const reply = await evaluate('document.title = "changed"');
    assert.deepEqual(reply, { ok: false, error: 'The page changed. Nothing was run. Read the shared tab again.' });
    assert.equal(await page.title(), 'Shop');
  });

  await t.test('a change after the run withholds the result', async () => {
    let checks = 0;
    const reply = await run({ ...ctx, async verify() { if (++checks === 2) throw Error('moved'); } }, { code: '"kept"' });
    assert.equal(reply.ok, false);
    assert.match(reply.error, /script ran, but/);
    assert.ok(!reply.error.includes('kept'));
  });

  await t.test('while console debugging it uses the inspector context and leaves it enabled', async () => {
    const link = await openLink(s, 'inspector', () => true);
    const contexts = new Set();
    listeners.push((source, method, params) => {
      if (method === 'Runtime.executionContextCreated' && params.context.auxData.isDefault) contexts.add(params.context.id);
    });
    s.inspector = { contexts };
    await link.send('Runtime.enable');
    sent.length = 0;
    assert.equal(await value('document.title'), 'Shop');
    assert.ok(sent.find(([method]) => method === 'Runtime.evaluate')[1].contextId);
    assert.ok(!sent.some(([method]) => method === 'Runtime.disable'));
    s.inspector = null;
  });

  await t.test('time limits leave the outcome unknown', async () => {
    for (const code of ['while (true) {}', 'await new Promise(() => {})', 'new Promise(() => {})']) {
      const started = Date.now();
      const reply = await evaluate(code);
      assert.match(reply.error, /^Outcome unknown/, code);
      assert.ok(Date.now() - started < 11000);
      assert.equal(await value('1'), 1, 'the next run attaches again');
    }
  });
});

// The worker decides whether a prepared script waits for the user.
function event() {
  const listeners = [];
  return { addListener: fn => listeners.push(fn), emit: (...args) => listeners.map(fn => fn(...args)) };
}

test('outside YOLO the worker holds a script for review and runs nothing until then', async t => {
  const origin = 'https://shop.example';
  const tab = { id: 1, windowId: 5, active: true, url: origin + '/', status: 'complete' };
  const port = () => ({ onMessage: event(), onDisconnect: event(), sent: [], postMessage(m) { this.sent.push(m); }, disconnect() {} });
  const background = port(), channel = port();
  const onMessage = event(), prefix = 'chrome-extension://napjlmnohemcckhlcdjamdppcpheajaa/';
  const debugged = [], stored = {};
  let opened = 0;
  const previous = globalThis.chrome;
  globalThis.chrome = {
    commands: { onCommand: event() }, alarms: { onAlarm: event(), clear: async () => {}, create: async () => {} },
    runtime: { id: 'napjlmnohemcckhlcdjamdppcpheajaa', getURL: f => prefix + f, onMessage, sendMessage: async () => {},
      onStartup: event(), onInstalled: event(), connectNative: () => opened++ ? channel : background },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, openPopup: async () => {} },
    tabs: { query: async () => [tab], get: async () => tab, onUpdated: event(), onActivated: event(),
      onReplaced: event(), onRemoved: event(), onDetached: event() },
    windows: { getLastFocused: async () => ({ id: 5, state: 'normal' }), onFocusChanged: event(), WINDOW_ID_NONE: -1 },
    scripting: { executeScript: async () => [{ documentId: 'doc1', frameId: 0, result: { ok: true, data: {} } }] },
    storage: { local: { get: async key => ({ [key]: stored[key] }), set: async value => Object.assign(stored, value) },
      managed: { get: async () => ({}) }, onChanged: event() },
    debugger: { onEvent: event(), onDetach: event(), attach: async () => debugged.push('attach'), detach: async () => {},
      sendCommand: async (target, method) => { debugged.push(method); return {}; } },
  };
  await import('../../extension/shared-tab/worker.mjs?script=' + crypto.randomUUID());
  background.onMessage.emit({ type: 'ready' });
  const sender = { id: 'napjlmnohemcckhlcdjamdppcpheajaa', url: prefix + 'popup.html' };
  const ui = request => new Promise(resolve => onMessage.emit({ tabId: 1, origin, ...request }, sender, resolve));
  const panel = request => new Promise(resolve => onMessage.emit(request, { ...sender, url: prefix + 'panel.html' }, resolve));
  t.after(async () => { await ui({ ui: 'stop' }); if (previous) globalThis.chrome = previous; else delete globalThis.chrome; });
  assert.ok((await ui({ ui: 'share', code: '01234567' })).ok);
  channel.onMessage.emit({ type: 'paired' });
  const command = async (id, op, extra) => {
    channel.onMessage.emit({ type: 'command', id, op, ...extra });
    for (let i = 0; i < 20; i++) await turn();
  };
  await command('read', 'read');
  await command('off', 'script', { code: 'document.title' });
  assert.equal(channel.sent.at(-1).error, offMessage);
  assert.ok((await panel({ action: 'scripts', enabled: true })).ok);
  await command('on', 'script', { code: 'document.title' });
  const { pending } = await ui({ ui: 'status' });
  assert.equal(pending.op, 'script');
  assert.match(pending.context, /document\.title/);
  assert.deepEqual(debugged, []);
  await ui({ ui: 'decision', token: pending.token, allow: false });
  assert.equal(channel.sent.at(-1).ok, false);
  assert.deepEqual(debugged, []);
});
