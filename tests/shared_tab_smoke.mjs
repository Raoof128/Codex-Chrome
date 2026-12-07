// Real toolbar/native-MCP smoke test. Its only Chrome process is a separately
// installed Chrome for Testing with a new temporary user-data directory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '../spikes/connection/node_modules/playwright-core/index.mjs';
import { Client } from '../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = await mkdtemp(join(tmpdir(), 'codex-selected-tab-smoke-'));
const originId = 'napjlmnohemcckhlcdjamdppcpheajaa';
const popupUrl = 'chrome-extension://' + originId + '/popup.html';
const client = new Client({ name: 'selected-tab-smoke', version: '1' });
let shop, browserContext;
let basket = 0;
const signedInMarker = 'Members-only sketchbook';
const siblingMarker = 'Sibling-only calendar';
const cookie = 'fixture=' + randomUUID();

async function until(get, description) {
  const deadline = Date.now() + 10000;
  do {
    const value = await get();
    if (value) return value;
    await delay(80);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for ' + description);
}

async function call(name, args = {}) {
  return client.callTool({ name, arguments: args });
}

async function success(name, args) {
  const result = await call(name, args);
  assert.ok(!result.isError, result.content[0]?.text);
  return result.structuredContent;
}

function fixture(req, res) {
  const member = req.headers.cookie === cookie;
  if (req.url === '/fixture-login') {
    res.writeHead(303, { location: '/', 'set-cookie': cookie + '; HttpOnly; Secure; SameSite=Strict; Path=/' });
    return res.end();
  }
  if (req.url === '/basket' && req.method === 'POST' && member) {
    basket++;
    return res.end(String(basket));
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.url === '/sibling') return res.end('<h1>' + siblingMarker + '</h1>');
  if (req.url === '/guide' && member) return res.end('<title>Store guide</title><h1>Store guide</h1>');
  if (req.url !== '/' || !member) return res.end('<h1>Guest shop</h1>');
  res.end('<title>Fixture shop</title><h1>' + signedInMarker + '</h1>' +
    '<a href="/guide">Store guide</a><label>Find supplies <input type="search" name="query"></label>' +
    '<button id="add">Add sketchbook to basket</button><p>Basket quantity <span id="quantity">' + basket + '</span></p>' +
    '<script>document.querySelector("#add").onclick=async()=>{document.querySelector("#quantity").textContent=' +
    'await (await fetch("/basket",{method:"POST"})).text()};</script>');
}

// Playwright exposes web tabs through Page. Chrome toolbar popups use a
// separate target. Drive its ordinary DOM controls through Chrome's test pipe.
async function connectPopup(cdp, shopUrl, open) {
  const targets = async () => (await cdp.send('Target.getTargets', { filter: [{}] })).targetInfos;
  const popup = list => list.find(target => target.type === 'page' && target.url === popupUrl);
  if (open && !popup(await targets())) {
    const tab = (await targets()).find(target => target.type === 'tab' && target.url === shopUrl);
    assert.ok(tab, 'The synthetic shop must have a real Chrome tab');
    await cdp.send('Extensions.triggerAction', { id: originId, targetId: tab.targetId });
  }
  const target = await until(async () => popup(await targets()), 'the toolbar popup');
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
  let sequence = 0;
  async function evaluate(expression) {
    const id = ++sequence;
    let listener, timer;
    try {
      const reply = new Promise((resolve, reject) => {
        listener = event => {
          if (event.sessionId !== sessionId) return;
          const frame = JSON.parse(event.message);
          if (frame.id !== id) return;
          if (frame.error || frame.result?.exceptionDetails) reject(new Error('Toolbar control became unavailable.'));
          else resolve(frame.result.result.value);
        };
        cdp.on('Target.receivedMessageFromTarget', listener);
        timer = setTimeout(() => reject(new Error('Toolbar did not reply.')), 3000);
      });
      const message = JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } });
      const [value] = await Promise.all([reply, cdp.send('Target.sendMessageToTarget', { sessionId, message })]);
      return value;
    } finally {
      clearTimeout(timer);
      cdp.off('Target.receivedMessageFromTarget', listener);
    }
  }
  async function visible(selector) {
    return until(() => evaluate('Boolean(document.querySelector(' + JSON.stringify(selector) + ')?.getClientRects().length)'), selector);
  }
  return {
    visible, evaluate,
    click: async selector => {
      await visible(selector);
      await evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
    },
    close: () => cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {}),
  };
}

async function pairSelected(cdp, selected, { followLinks = false } = {}) {
  const offer = await success('tab_share');
  assert.match(offer.code, /^\d{8}$/);
  const controls = await connectPopup(cdp, selected.url(), true);
  try {
    await controls.visible('#code');
    await controls.evaluate('document.querySelector("#code").value = ' + JSON.stringify(offer.code));
    if (followLinks) await controls.click('#follow');
    await controls.click('#pair button[type=submit]');
    await until(async () => (await success('tab_status')).state === 'paired', 'native host pairing');
  } catch (error) {
    const status = await controls.evaluate('document.querySelector("#message").innerText').catch(() => 'Popup closed.');
    throw new Error(status || 'Missing pairing acknowledgement.', { cause: error });
  } finally {
    await controls.close();
  }
}

try {
  const profile = join(scratch, 'profile');
  const extension = execFileSync(join(root, '.venv/bin/python'), ['-B', '-E', '-s', '-c',
    'from pathlib import Path; import sys; from packages.companion.shared_tab_setup import configure, extension_path; ' +
    'directory = Path(sys.argv[1]) / "NativeMessagingHosts"; configure(Path.cwd(), directory); print(extension_path(directory))',
    profile], { cwd: root, encoding: 'utf8' }).trim();
  const key = join(scratch, 'fixture.key'), cert = join(scratch, 'fixture.crt');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=fixture', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const pem = await readFile(cert);
  const spki = createHash('sha256').update(createPublicKey(pem).export({ type: 'spki', format: 'der' })).digest('base64');
  shop = createServer({ key: await readFile(key), cert: pem }, fixture);
  shop.listen(0, '127.0.0.1');
  await once(shop, 'listening');
  const origin = 'https://127.0.0.1:' + shop.address().port;
  browserContext = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: false, chromiumSandbox: true, ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--ignore-certificate-errors-spki-list=' + spki],
  });
  const cdp = await browserContext.browser().newBrowserCDPSession();
  const version = (await cdp.send('Browser.getVersion')).product;
  const installed = await cdp.send('Extensions.loadUnpacked', { path: extension });
  assert.equal(installed.id, originId);
  const sibling = browserContext.pages()[0];
  await sibling.goto(origin + '/sibling');
  assert.equal(await sibling.locator('h1').innerText(), siblingMarker);
  const selected = await browserContext.newPage();
  await selected.goto(origin);
  assert.equal(await selected.locator('h1').innerText(), 'Guest shop');
  await selected.goto(origin + '/fixture-login');
  assert.equal(await selected.locator('h1').innerText(), signedInMarker);
  await selected.bringToFront();

  await client.connect(new StdioClientTransport({ command: join(root, 'companion'), args: ['shared-tab-mcp'] }));
  await pairSelected(cdp, selected);
  const first = await success('tab_read');
  assert.equal(first.origin, origin);
  assert.ok(first.text.includes(signedInMarker));
  assert.ok(!JSON.stringify(first).includes(siblingMarker) && !JSON.stringify(first).includes(cookie));
  const field = first.controls.find(c => c.kind === 'field' && c.label === 'Find supplies');
  assert.ok(field, 'Expected the selected shop search field');

  async function review(name, args, selector, expectedLabel, before) {
    // Settle both promises even on an assertion failure so cancellation on
    // teardown cannot turn into an unhandled pending MCP rejection.
    const request = call(name, args);
    request.catch(() => {});
    const popup = await connectPopup(cdp, selected.url(), false);
    try {
      await popup.visible('#review');
      const details = await popup.evaluate('document.querySelector("#details").innerText');
      assert.ok(details.includes(expectedLabel), 'Expected exact target in the trusted review UI');
      if (name === 'tab_fill') assert.ok(details.includes(args.text));
      await before();
      await popup.click(selector);
      return await request;
    } finally {
      await popup.close();
    }
  }

  const fill = await review('tab_fill', { ref: field.ref, text: 'pencils' }, '#allow', 'Find supplies',
    async () => assert.equal(await selected.locator('input').inputValue(), ''));
  assert.ok(!fill.isError, fill.content[0]?.text);
  assert.equal(await selected.locator('input').inputValue(), 'pencils');
  const second = await success('tab_read');
  assert.ok(!JSON.stringify(second).includes('pencils'), 'Snapshots must omit the current input value');
  const item = second.controls.find(c => c.label === 'Add sketchbook to basket');
  assert.ok(item);
  const beforeClick = async () => assert.equal(basket, 0);
  const denied = await review('tab_click', { ref: item.ref }, '#deny', item.label, beforeClick);
  assert.equal(denied.isError, true);
  assert.equal(basket, 0);
  const fresh = (await success('tab_read')).controls.find(c => c.label === item.label);
  const approved = await review('tab_click', { ref: fresh.ref }, '#allow', item.label, beforeClick);
  assert.ok(!approved.isError, approved.content[0]?.text);
  await selected.waitForFunction(() => document.querySelector('#quantity').textContent === '1');
  const final = await success('tab_read');
  assert.match(final.text, /Basket quantity 1/);
  assert.equal(basket, 1);
  assert.equal((await call('tab_click', { ref: fresh.ref })).isError, true);
  assert.equal(basket, 1);

  assert.deepEqual(await success('tab_stop'), { state: 'idle' });
  assert.equal((await call('tab_read')).isError, true);
  assert.equal(await selected.locator('h1').innerText(), signedInMarker);
  await pairSelected(cdp, selected, { followLinks: true });
  const matches = await success('tab_read', { query: 'Store guide' });
  const guide = matches.controls.find(control => control.label === 'Store guide');
  assert.ok(guide);
  assert.equal(matches.controls.length, 1);
  await success('tab_click', { ref: guide.ref });
  await selected.waitForURL(origin + '/guide');
  assert.equal((await success('tab_read')).title, 'Store guide');

  await sibling.bringToFront();
  await until(async () => (await success('tab_status')).state === 'idle', 'revocation after switching tabs');
  const afterSwitch = await call('tab_read');
  assert.equal(afterSwitch.isError, true);
  assert.ok(!JSON.stringify(afterSwitch).includes(siblingMarker));
  assert.equal((await success('tab_stop')).state, 'idle');
  let amazonRead;
  if (process.argv.includes('--amazon-read')) {
    const amazon = await browserContext.newPage();
    await amazon.goto('https://www.amazon.com.au/', { waitUntil: 'load', timeout: 45000 });
    await amazon.bringToFront();
    await amazon.waitForFunction(() => document.readyState === 'complete' &&
      Boolean(document.title) && !/^Loading https?:/.test(document.title), null, { timeout: 20000 });
    await pairSelected(cdp, amazon);
    const listing = await success('tab_read', { query: 'Search' });
    const search = listing.controls.some(c => c.kind === 'field' && /search/i.test(c.label));
    assert.equal(listing.origin, 'https://www.amazon.com.au');
    assert.ok(search, 'The signed-out Amazon page titled ' + JSON.stringify(listing.title) + ' did not expose a search field.');
    amazonRead = { title: listing.title, searchFieldFound: true };
    assert.equal((await success('tab_stop')).state, 'idle');
    assert.equal((await call('tab_read')).isError, true);
  }
  console.log(JSON.stringify({ browser: version, nativePairing: true, signedInRead: true, siblingIsolated: true,
    approvedFills: 1, deniedClicks: 1, basketCommits: basket, staleReferenceDenied: true, explicitStop: true, literalSearch: true, approvedSameSiteNavigation: true, switchRevoked: true, amazonRead }));
} finally {
  try { await client.close(); }
  finally {
    try { await browserContext?.close(); }
    finally {
      shop?.closeAllConnections();
      if (shop?.listening) await new Promise(resolve => shop.close(resolve));
      await rm(scratch, { recursive: true, force: true });
    }
  }
}
