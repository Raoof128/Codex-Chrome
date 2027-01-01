// Real toolbar/native-MCP smoke test. Its only Chrome process is a separately
// installed Chrome for Testing with a new temporary user-data directory.
import { exerciseExtractor, exerciseExtractorModel } from './extractor_e2e.mjs';
import { measureControls } from './control_latency.mjs';
import { checkCursor } from './cursor_smoke.mjs';
import { extendedChecks, checkYoloFiles, checkUploadLimit, prepareDownloads, checkExports, advancedPage } from './shared_tab_extended.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '../spikes/connection/node_modules/playwright-core/index.mjs';
import { Client } from '../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const workflowModel = process.argv.includes('--workflow-model');
const modelTest = workflowModel || process.argv.includes('--extractor-model');
const uploadsOnly = process.argv.includes('--uploads');
const cursorOnly = process.argv.includes('--cursor');
const optionsOnly = process.argv.includes('--options');
const settingsLatency = process.argv.includes('--settings-latency');
if (settingsLatency && !optionsOnly) throw Error('Use --options --settings-latency together.');
const auto = optionsOnly || uploadsOnly || cursorOnly || process.argv.includes('--automatic');
const full = process.argv.includes('--full');
const minimized = process.argv.includes('--minimized');
const windowsOnly = !full && (minimized || process.argv.includes('--two-windows'));
const exercised = new Set();
const scratch = await mkdtemp(join(tmpdir(), 'codex-selected-tab-smoke-'));
const originId = 'napjlmnohemcckhlcdjamdppcpheajaa';
const popupUrl = 'chrome-extension://' + originId + '/popup.html';
const client = new Client({ name: 'selected-tab-smoke', version: '1' });
let shop, browserContext;
let basket = 0;
const timing = {};
const signedInMarker = 'Members-only sketchbook';
const siblingMarker = 'Sibling-only calendar';
const cookie = 'fixture=' + randomUUID();

async function until(get, description, timeout = 10000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await get();
    if (value) return value;
    await delay(80);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for ' + description);
}

let toolCalls = 0;
async function call(name, args = {}) {
  toolCalls++;
  const response = await client.callTool({ name, arguments: args });
  if (!response.isError) exercised.add(name);
  return response;
}

async function success(name, args) {
  const result = await call(name, args);
  assert.ok(!result.isError, result.content[0]?.text);
  return result.structuredContent;
}

// Fields that were once dropped without a reason, beside ones that stay locked.
const fieldPage = `<!doctype html><title>Enquiry</title><h1>Enquiry</h1>
<label>Email <input id="email" type="email" autocomplete="email"></label>
<div><span>Suburb</span><input id="suburb"></div>
<label>Visit date <input id="visit" type="date"></label>
<label>Tax file number <input id="tfn" value="PRIVATE-TFN"></label>
<x-phone></x-phone>
<div id="editor" contenteditable aria-label="Your message" style="min-height:40px"></div>
<div id="draft" contenteditable aria-label="Saved reply" style="min-height:40px">PRIVATE-DRAFT</div>
<script>document.querySelector("x-phone").attachShadow({mode:"open"}).innerHTML =
  '<label for="phone">Phone</label><input id="phone" type="tel">';</script>`;

async function exerciseFields(origin) {
  assert.equal((await success('tab_navigate', {url:origin + '/fields'})).origin, origin);
  const page = await until(() => browserContext.pages().find(p => p.url() === origin + '/fields'), 'field page');
  const first = await success('tab_read');
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE/);
  assert.deepEqual(first.unavailable.map(row => row.reason).sort(), ['has_content', 'protected']);
  assert.equal(first.controls.find(c => c.label === 'Suburb').inferredLabel, true);
  const entries = {Email:'guest@example.org', Suburb:'Ryde', 'Visit date':'2027-01-09', Phone:'0255501234',
    'Your message':'First line\nSecond line'};
  for (const [label, text] of Object.entries(entries)) {
    const field = (await success('tab_read')).controls.find(c => c.label === label);
    assert.ok(field, label + ' is missing');
    await success('tab_fill', {ref:field.ref, text});
  }
  assert.deepEqual(await page.evaluate(() => {
    const value = id => document.querySelector(id).value;
    return [value('#email'), value('#suburb'), value('#visit'), document.querySelector('x-phone').shadowRoot.querySelector('input').value,
      document.querySelector('#editor').innerText.replace(/\n+/g, '|'), value('#tfn'), document.querySelector('#draft').innerText];
  }), [entries.Email, entries.Suburb, entries['Visit date'], entries.Phone, 'First line|Second line', 'PRIVATE-TFN', 'PRIVATE-DRAFT']);
  assert.doesNotMatch(JSON.stringify(await success('tab_read')), /guest@example|0255501234|Second line|PRIVATE/);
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
  if (uploadsOnly && member && req.url === '/upload' && req.method === 'POST') {
    // Drain the real request on loopback only. Never buffer or save the body.
    const expected = 10 * 1024 ** 3;
    if (Number(req.headers['content-length']) !== expected) return res.writeHead(400).end();
    let received = 0;
    req.on('data', chunk => { received += chunk.length; });
    req.on('error', () => res.destroy());
    req.on('end', () => res.end(String(received)));
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.url === '/controls' && member) return res.end(advancedPage);
  if (req.url === '/sample.txt' && member) {
    res.setHeader('Content-Type','text/plain');
    return res.end('Companion fixture text');
  }
  if (req.url === '/sibling') return res.end('<h1>' + siblingMarker + '</h1>');
  if (req.url === '/fields' && member) return res.end(fieldPage);
  if (req.url === '/typing') return res.end('<label>Unrelated work <textarea id="draft"></textarea></label>');
  if (req.url === '/catalogue' && member)
    return res.end('<title>Catalogue</title><table><tr><th>Colour</th></tr><tr><td>Red</td></tr></table>');
  if (req.url === '/guide' && member) return res.end('<title>Store guide</title><h1>Store guide</h1>');
  if (req.url !== '/' || !member) return res.end('<h1>Guest shop</h1>');
  res.end('<title>Fixture shop</title><h1>' + signedInMarker + '</h1>' +
    '<a href="/guide">Store guide</a><label>Find supplies <input type="search" name="query"></label>' +
    '<textarea aria-label="Message"></textarea>' +
    '<button id="add">Add sketchbook to basket</button><p>Basket quantity <span id="quantity">' + basket + '</span></p>' +
    '<main role="log" style="height:130px;overflow:auto"><article><span data-sender>Sam</span> <time>12:10</time> Hello <b>from</b> Sydney</article>' +
    '<div style="height:400px"></div><p>Older fixture row</p></main>' +
    '<div style="height:300vh"></div><p>End of catalogue</p>' +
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
  async function send(method, params = {}) {
    const id = ++sequence;
    let listener, timer;
    try {
      const reply = new Promise((resolve, reject) => {
        listener = event => {
          if (event.sessionId !== sessionId) return;
          const frame = JSON.parse(event.message);
          if (frame.id !== id) return;
          if (frame.error || frame.result?.exceptionDetails) reject(new Error('Toolbar control became unavailable: ' + method));
          else resolve(frame.result);
        };
        cdp.on('Target.receivedMessageFromTarget', listener);
        timer = setTimeout(() => reject(new Error('Toolbar did not reply.')), 3000);
      });
      const message = JSON.stringify({ id, method, params });
      const [value] = await Promise.all([reply, cdp.send('Target.sendMessageToTarget', { sessionId, message })]);
      return value;
    } finally {
      clearTimeout(timer);
      cdp.off('Target.receivedMessageFromTarget', listener);
    }
  }
  async function evaluate(expression) {
    return (await send('Runtime.evaluate', { expression, returnByValue:true, userGesture:true })).result.value;
  }
  async function visible(selector) {
    return until(() => evaluate('Boolean(document.querySelector(' + JSON.stringify(selector) + ')?.getClientRects().length)'), selector);
  }
  return {
    visible, evaluate,
    chooseFile: async path => {
      await visible('#attachment');
      const { root } = await send('DOM.getDocument');
      const { nodeId } = await send('DOM.querySelector', { nodeId:root.nodeId, selector:'#attachment' });
      assert.ok(nodeId, 'Toolbar picker missing');
      await send('DOM.setFileInputFiles', { nodeId, files:[path] });
    },
    click: async selector => {
      await visible(selector);
      await evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
    },
    close: () => cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {}),
  };
}

function fixtureHost(profile, exclude) {
  // Match only the host packaged under this run's unique, private test profile.
  const suffix = ' -I -S -B ' + join(profile, 'NativeMessagingHosts', 'Codex Shared Tab', 'host.pyz') +
    ' chrome-extension://' + originId + '/';
  const processes = execFileSync('ps', ['-axo', 'pid=,command='], {encoding:'utf8'}).split('\n');
  const matching = processes.filter(line => line.trimEnd().endsWith(suffix));
  const ids = matching.map(line => Number(line.trim().split(/\s+/, 1)[0])).filter(pid => pid !== exclude);
  assert.ok(ids.length <= 1, 'Expected exactly one host per fixture channel');
  return ids[0] ?? null;
}

async function pairSelected(cdp, selected, { followLinks = false } = {}) {
  const offer = await success('tab_share',{manual:true});
  assert.match(offer.code, /^\d{8}$/);
  const controls = await connectPopup(cdp, selected.url(), true);
  try {
    const match = '#offers button[data-code="' + offer.code + '"]';
    await controls.visible(match);
    await controls.visible('#access #toggle');
    if (followLinks) await controls.click('#follow');
    await controls.click(match);
    await until(async () => (await success('tab_status')).state === 'paired', 'native host pairing');
  } catch (error) {
    const status = await controls.evaluate('document.querySelector("#message").innerText').catch(() => 'Popup closed.');
    throw new Error(status || 'Missing pairing acknowledgement.', { cause: error });
  } finally {
    await controls.close();
  }
}

try {
  const profile = join(scratch, 'Library/Application Support/Google/Chrome');
  const extension = full && auto ? execFileSync(join(root, '.venv/bin/python'), ['-B', '-E', '-s', '-c',
    'from pathlib import Path; import sys; from tests.panel_fixture_host import install; install(Path(sys.argv[1]))', scratch],
    {cwd:root,encoding:'utf8'}).trim() : execFileSync(join(root, '.venv/bin/python'), ['-B', '-E', '-s', '-c',
    'from pathlib import Path; import sys; from packages.companion.shared_tab_setup import configure, extension_path; ' +
    'directory = Path(sys.argv[1]) / "NativeMessagingHosts"; configure(Path.cwd(), directory); print(extension_path(directory))',
    profile], { cwd: root, encoding: 'utf8' }).trim();
  if (auto) {
    // Provision the same permissions in this disposable test profile only.
    // Native permission prompts in the real profile belong to the user.
    const manifestPath = join(extension, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath));
    manifest.permissions.push(...manifest.optional_permissions);
    manifest.host_permissions = manifest.optional_host_permissions;
    delete manifest.optional_host_permissions;
    delete manifest.optional_permissions;
    await writeFile(manifestPath, JSON.stringify(manifest));
  }
  const key = join(scratch, 'fixture.key'), cert = join(scratch, 'fixture.crt');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=fixture', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const pem = await readFile(cert);
  const spki = createHash('sha256').update(createPublicKey(pem).export({ type: 'spki', format: 'der' })).digest('base64');
  shop = createServer({ key: await readFile(key), cert: pem }, fixture);
  shop.listen(0, '127.0.0.1');
  await once(shop, 'listening');
  const origin = 'https://127.0.0.1:' + shop.address().port;
  const launchBrowser = (folder=profile) => chromium.launchPersistentContext(folder, {
    env: {...process.env, HOME:scratch},
    // A fixed Playwright viewport resets window bounds when a tab opens.
    // Leave Chrome's native bounds alone during the minimized-window test.
    ...(minimized ? {viewport:null} : {}),
    channel: 'chromium', headless: optionsOnly || uploadsOnly || cursorOnly, chromiumSandbox: true, ignoreDefaultArgs: ['--disable-extensions'],
    // CDP's loadUnpacked is session-scoped. Configure the fixture extension on
    // each browser launch so the restart test exercises its startup hooks.
    // Playwright tells pages that the pixel ratio is 1. Render at that ratio on
    // Retina too, or Companion correctly refuses a capture that disagrees.
    args: ['--force-device-scale-factor=1', '--load-extension=' + extension, '--enable-unsafe-extension-debugging', '--ignore-certificate-errors-spki-list=' + spki],
  });
  browserContext = await launchBrowser();
  let cdp = await browserContext.browser().newBrowserCDPSession();
  const version = (await cdp.send('Browser.getVersion')).product;
  const installed = await cdp.send('Extensions.getExtensions');
  assert.ok(installed.extensions.some(item => item.id === originId && item.enabled));
  const checkReconnect = process.argv.includes('--reconnect');
  if (checkReconnect && !auto) {
    await until(() => fixtureHost(profile), 'standby at initial launch');
    await browserContext.close();
    browserContext = await launchBrowser();
    cdp = await browserContext.browser().newBrowserCDPSession();
    const {extensions} = await cdp.send('Extensions.getExtensions');
    assert.ok(extensions.some(item => item.id === originId && item.enabled), 'Chrome for Testing must retain the installed extension across restart');
    const initial = await until(() => fixtureHost(profile), 'standby after Chrome restart');
    const started = performance.now();
    process.kill(initial, 'SIGTERM');
    await until(() => {
      const recovered = fixtureHost(profile);
      return recovered && recovered !== initial;
    }, 'automatic standby recovery', 10000);
    timing.standbyRecoveryMs = Math.round(performance.now() - started);
  }
  const sibling = browserContext.pages()[0];
  await sibling.goto(origin + '/sibling');
  assert.equal(await sibling.locator('h1').innerText(), siblingMarker);
  const selected = await browserContext.newPage();
  await selected.goto(origin);
  assert.equal(await selected.locator('h1').innerText(), 'Guest shop');
  await selected.goto(origin + '/fixture-login');
  assert.equal(await selected.locator('h1').innerText(), signedInMarker);
  await selected.bringToFront();

  const transport = (env={}) => new StdioClientTransport({command:join(root,'companion'), args:['shared-tab-mcp'],
    env:{HOME:scratch,PATH:process.env.PATH,...env}});
  await client.connect(transport());
  if (auto) {
    await exerciseAutomatic({origin, selected, sibling, cdp, transport, profile, launchBrowser, version});
    if (cursorOnly) {
      console.log(JSON.stringify({browser:version, automatic:true, cursor:true, hide:true, stop:true, siblingIsolated:true}));
    } else if (optionsOnly) {
      console.log(JSON.stringify({browser:version, automatic:true, groupedOptions:true,separateLookupCalls:3,lookupAndFormCalls:2,ambiguousSkipped:true,delayedRead:true}));
    } else if (uploadsOnly) {
      console.log(JSON.stringify({browser:version, automatic:true, uploadLimit:true}));
    } else if (modelTest) {
      console.log('Verified Codex model turn in the temporary profile.');
    } else if (windowsOnly) {
      console.log(JSON.stringify({browser:version, automatic:true, twoWindows:true}));
    } else {
      await browserContext.close();
      browserContext = await launchBrowser();
      const fresh = browserContext.pages()[0];
      await fresh.goto(origin + '/sibling');
      await fresh.bringToFront();
      await until(async () => !(await call('tab_list',{origin})).isError, 'automatic access after Chrome restart');
      assert.equal((await success('tab_share')).mode,'automatic');
      assert.ok((await success('tab_read')).text.includes(siblingMarker));
      await success('tab_stop');
      console.log(JSON.stringify({browser:version,automatic:true,existing:true,newGroup:true,history:true,restart:true,
        shortcuts:true,siteBlock:true,gifFrames:true,backgroundActions:true,foregroundSelectionPreserved:true,backgroundGroup:true,console:true,network:true,batch:true,
        isolation:true,staleDenied:true,protectedTabCloseDenied:true,stop:true,reviewedScreenshot:true}));
    }
  } else {
    await manualSmoke();
  }
  async function manualSmoke() {
  const standbyPid = await until(() => fixtureHost(profile), 'standby host');
  const worker = browserContext.serviceWorkers().find(worker => worker.url().includes(originId));
  const shortcut = await worker.evaluate(async () => (await chrome.commands.getAll())
    .find(c => c.name === 'share-selected-tab')?.shortcut);
  assert.ok(shortcut, 'A shortcut must be registered in the isolated profile');
  await pairSelected(cdp, selected);
  assert.equal((await call('tab_scroll', { direction:'down' })).isError, true);
  await exerciseExtractor({selected,call,success,mode:'manual'});
  const first = await success('tab_read');
  assert.equal(first.origin, origin);
  assert.ok(first.text.includes(signedInMarker));
  assert.ok(!JSON.stringify(first).includes(siblingMarker) && !JSON.stringify(first).includes(cookie));
  const capabilities = await success('tab_capabilities');
  assert.equal(capabilities.tools.length, 51);
  const diagnostic = await success('tab_diagnose');
  assert.equal(diagnostic.extensionVersion, capabilities.serverVersion);
  assert.ok(!JSON.stringify(diagnostic).includes(signedInMarker));
  const {region} = (await success('tab_regions')).panes.find(p => p.role === 'log');
  const pane = await success('tab_read_region', {region});
  assert.match(pane.text, /Hello from Sydney/);
  assert.ok(!pane.text.includes(signedInMarker));
  const rows = (await success('tab_read_messages', {region})).messages;
  assert.equal(rows[0].sender, 'Sam');
  assert.equal(rows[0].time, '12:10');
  assert.equal((await success('tab_find', {region,query:'Hello from Sydney'})).messages.length, 1);
  assert.equal((await success('tab_wait', {region})).pending, false);
  const movedPane = await success('tab_scroll_region', {region,direction:'bottom'});
  assert.ok(movedPane.scroll.moved && movedPane.messages.some(row => row.text.includes('Older fixture row')));
  await selected.locator('main').evaluate(el => el.remove());
  assert.ok((await call('tab_read_messages', {region})).isError);
  await success('tab_read');
  const scrollStart = performance.now();
  const bottom = await success('tab_scroll', { direction:'bottom' });
  timing.scrollAndViewMs = Math.round(performance.now() - scrollStart);
  assert.ok(bottom.scroll.moved && bottom.scroll.atBottom);
  assert.match(bottom.text, /End of catalogue/);
  assert.ok(!bottom.text.includes(signedInMarker));
  assert.equal((await call('tab_click', {ref:first.controls[0].ref})).isError, true);
  const top = await success('tab_scroll', {direction:'top'});
  assert.ok(top.scroll.atTop && top.text.includes(signedInMarker));
  if (checkReconnect) {
    const actionPid = await until(() => fixtureHost(profile, standbyPid), 'idle paired host');
    const started = performance.now();
    process.kill(actionPid, 'SIGKILL');
    await until(async () => {
      const current = fixtureHost(profile, standbyPid);
      return current && current !== actionPid && (await success('tab_status')).state === 'paired';
    }, 'automatic recovery of the same share', 8000);
    timing.idleShareRecoveryMs = Math.round(performance.now() - started);
    assert.equal((await call('tab_scroll', {direction:'down'})).isError, true);
  }
  const field = (await success('tab_read')).controls.find(c => c.kind === 'field' && c.label === 'Find supplies');
  assert.ok(field, 'Expected the selected shop search field');

  async function review(name, args, selector, expectedLabel, before) {
    // Settle both promises even on an assertion failure so cancellation on
    // teardown cannot turn into an unhandled pending MCP rejection.
    const request = call(name, args);
    request.catch(() => {});
    const popup = await connectPopup(cdp, selected.url(), false);
    try {
      await popup.visible('#review');
      const layout = await popup.evaluate(`(()=>{
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
        return {width:innerWidth, height:innerHeight, overflow:document.documentElement.scrollWidth-innerWidth,
          timer:rect('#remaining').height, bottom:Math.max(rect('#allow').bottom,rect('#deny').bottom,rect('#stop').bottom)};
      })()`);
      assert.ok(layout.timer && layout.width>=300 && !layout.overflow && layout.bottom <= layout.height + 1, JSON.stringify(layout));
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
  const draft = ('Long draft\n' + 'سلام، امروز می‌نویسم 👋 English paragraph.\n'.repeat(120)).padEnd(32000, '界');
  const note = (await success('tab_read')).controls.find(c => c.label === 'Message');
  assert.ok(note);
  const longFill = await review('tab_fill', { ref:note.ref, text:draft }, '#allow', 'Message',
    async () => assert.equal(await selected.locator('textarea').inputValue(), ''));
  assert.ok(!longFill.isError, longFill.content[0]?.text);
  assert.equal(await selected.locator('textarea').inputValue(), draft);
  const second = await success('tab_read');
  assert.ok(!JSON.stringify(second).includes('Long draft'));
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
  assert.equal((await success('tab_status')).state, 'paired');
  const afterSwitch = await call('tab_read');
  assert.equal(afterSwitch.isError, true);
  assert.ok(!JSON.stringify(afterSwitch).includes(siblingMarker));
  await selected.bringToFront();
  assert.equal((await success('tab_read')).title, 'Store guide');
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
  console.log(JSON.stringify({ browser: version, shortcut, timing, nativePairing: true, signedInRead: true, siblingIsolated: true,
    approvedFills: 2, deniedClicks: 1, basketCommits: basket, staleReferenceDenied: true, explicitStop: true, literalSearch: true, approvedSameSiteNavigation: true, backgroundReadDenied: true, sameTabResumed: true, standbyRecoveryAndBrowserRestart: checkReconnect, amazonRead }));
  }
  const catalog = (await client.listTools()).tools.map(t => t.name).sort();
  assert.ok([...exercised].every(name=>catalog.includes(name)));
  console.log(JSON.stringify({catalog,passed:[...exercised].sort(),mode:auto?'automatic':'manual'}));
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

// Sampling only at the end would miss a tab that briefly stole focus.
// Listen in the disposable extension, without recording user input or URLs.
async function watchSelection(worker) {
  await worker.evaluate(async () => {
    const [front] = await chrome.tabs.query({active:true, lastFocusedWindow:true});
    const watch = {id:front.id, windowId:front.windowId, changes:0};
    watch.listener = event => {
      if (event.windowId === watch.windowId && event.tabId !== watch.id) watch.changes++;
    };
    chrome.tabs.onActivated.addListener(watch.listener);
    watch.focus = id => {
      if (id !== chrome.windows.WINDOW_ID_NONE && id !== watch.windowId) watch.changes++;
    };
    chrome.windows.onFocusChanged.addListener(watch.focus);
    self.selectionWatch = watch;
  });
}

async function assertSelectionKept(worker) {
  const result = await worker.evaluate(async () => {
    const watch = self.selectionWatch;
    const [front] = await chrome.tabs.query({active:true, lastFocusedWindow:true});
    chrome.tabs.onActivated.removeListener(watch.listener);
    chrome.windows.onFocusChanged.removeListener(watch.focus);
    delete self.selectionWatch;
    return {sameTab:front?.id === watch.id, changes:watch.changes};
  });
  assert.deepEqual(result, {sameTab:true, changes:0});
}

// The first group must open where the task started, even if the user has
// switched windows since selection. Check both the active window and the
// inactive task window, including transient changes and ongoing editing.
async function exerciseTwoWindows(origin, worker) {
  const list = await success('tab_list', {origin, userIntent:'use_main_chrome'});
  assert.equal(list.reviewMode, 'yolo');
  const shop = list.tabs.filter(row => row.title === 'Fixture shop');
  assert.equal(shop.length, 1);
  assert.equal((await success('tab_select', {tab:shop[0].tab})).origin, origin);
  const task = await worker.evaluate(async () => {
    const [active] = await chrome.tabs.query({lastFocusedWindow:true, active:true});
    return {id:active.id, windowId:active.windowId};
  });
  const writing = origin + '/typing';
  const win = await worker.evaluate(async url =>
    (await chrome.windows.create({url, focused:true})).id, writing);
  const stillMinimized = () => worker.evaluate(async id => {
    const task = await chrome.windows.get(id);
    return task.state === 'minimized' && !task.focused;
  }, task.windowId);
  try {
    const editor = await until(() => browserContext.pages().find(p => p.url() === writing), 'test writer');
    await editor.locator('#draft').fill('writing in another window');
    await until(() => editor.evaluate(() => document.hasFocus()), 'focused test writer');
    await editor.locator('#draft').evaluate(field => {
      field.setSelectionRange(3, 11);
      field.onblur = () => { field.dataset.blurred = 'yes'; };
    });
    if (minimized) {
      await worker.evaluate(id => chrome.windows.update(id, {state:'minimized'}), task.windowId);
      await until(stillMinimized, 'minimized task window');
    }
    await watchSelection(worker);
    await worker.evaluate(id => {
      const watch = self.selectionWatch;
      watch.activation = event => { if (event.windowId === id) watch.changes++; };
      chrome.tabs.onActivated.addListener(watch.activation);
    }, task.windowId);
    assert.match((await success('tab_text')).text, /Members-only sketchbook/);
    assert.equal((await success('tab_open', {url:origin + '/'})).origin, origin);
    const windows = await worker.evaluate(async () =>
      (await chrome.tabs.query({groupId: (await chrome.tabGroups.query({title:'Codex'})).at(-1).id}))
        .map(tab => ({windowId:tab.windowId, active:tab.active})));
    assert.deepEqual(windows, [{windowId:task.windowId, active:false}]);
    if (minimized) assert.ok(await stillMinimized(), 'opening a tab restored the task window');
    assert.match((await success('tab_text')).text, /End of catalogue/);
    const panel = await success('tab_scroll', {direction:'bottom'});
    assert.equal(panel.scroll.target, 'panel');
    assert.ok(panel.scroll.atBottom);
    const bottom = await success('tab_scroll', {direction:'bottom', target:'page'});
    assert.equal(bottom.scroll.target, 'page');
    assert.ok(bottom.scroll.moved && bottom.scroll.atBottom);
    assert.match(bottom.text, /End of catalogue/);
    assert.ok((await success('tab_scroll', {direction:'top', target:'page'})).scroll.atTop);
    assert.ok((await success('tab_scroll', {direction:'top'})).scroll.atTop);
    const pane = (await success('tab_regions')).panes.find(p => p.role === 'log');
    assert.match((await success('tab_text', {region:pane.region})).text, /Older fixture row/);
    const field = (await success('tab_read')).controls.find(c => c.label === 'Message');
    await success('tab_fill', {ref:field.ref, text:'task draft'});
    const target = await until(async () => {
      for (const page of browserContext.pages()) {
        if (page.url() === origin + '/' && await page.evaluate(() =>
          document.querySelector('textarea')?.value === 'task draft')) return page;
      }
    }, 'background draft');
    // Playwright can emulate page visibility. Use Chrome's tab selection
    // and window focus, independently of document.hidden.
    const focus = await worker.evaluate(async () => {
      const [group] = await chrome.tabGroups.query({title:'Codex'});
      const [tab] = await chrome.tabs.query({groupId:group.id});
      return {active:tab.active, focused:(await chrome.windows.get(tab.windowId)).focused};
    });
    assert.deepEqual(focus, {active:false, focused:false});
    if (minimized) assert.ok(await stillMinimized(), 'reading or editing restored the task window');
    // Captures and diagnostics work in the background without showing the tab.
    const background = await call('tab_screenshot');
    assert.ok(!background.isError, background.content[0].text);
    assert.equal(background.content[0].mimeType, 'image/jpeg');
    assert.ok((await success('tab_debug', {action:'start'})).debugging);
    assert.equal((await success('tab_debug', {action:'stop'})).debugging, false);
    const link = (await success('tab_read')).controls.find(c => c.label === 'Store guide');
    await success('tab_click', {ref:link.ref});
    await target.waitForURL(origin + '/guide', {timeout:5000});
    assert.equal((await success('tab_read')).title, 'Store guide');
    await exerciseFields(origin);
    assert.ok((await success('tab_close')).closed);
    assert.deepEqual(await success('tab_stop'), {state:'idle',closedTabs:0,openTabs:0});
    await worker.evaluate(() => chrome.tabs.onActivated.removeListener(self.selectionWatch.activation));
    await assertSelectionKept(worker);
    if (minimized) assert.ok(await stillMinimized(), 'clicking or closing restored the task window');
    const active = await worker.evaluate(async windowId =>
      (await chrome.tabs.query({windowId, active:true}))[0].id, task.windowId);
    assert.equal(active, task.id);
    assert.deepEqual(await editor.locator('#draft').evaluate(el =>
      [document.hasFocus(), document.activeElement === el, el.dataset.blurred || '', el.value,
        el.selectionStart, el.selectionEnd]), [true, true, '', 'writing in another window', 3, 11]);
    console.log(JSON.stringify({backgroundWindows:2, minimized, taskWindowPreserved:true,
      editorPreserved:true, nestedScroll:true, fields:true}));
  } finally {
    if (minimized)
      await worker.evaluate(id => chrome.windows.update(id, {state:'normal'}), task.windowId);
    await worker.evaluate(id => chrome.windows.remove(id), win);
  }
}

async function exerciseAutomatic({origin, selected, sibling, cdp, transport, profile, launchBrowser, version}) {
  const other = new Client({name:'isolated-chat',version:'1'});
  await other.connect(transport());
  try {
    const initial = await until(async () => {
      const result = await call('tab_list', {origin});
      if (!result.isError) return result.structuredContent;
      if (!result.content[0].text.includes('enable automatic')) throw Error(result.content[0].text);
    }, 'automatic native listener');
    assert.equal(initial.tabs.length, 2);
    assert.equal(initial.mode,'automatic');
    const profiles=await success('tab_browsers');
    assert.equal(profiles.browsers.length,1);
    assert.ok(profiles.current);
    if (cursorOnly) {
      await success('tab_stop');
      await checkCursor({origin,selected,sibling,success,until});
      return;
    }
    if (optionsOnly) {
      await success('tab_stop');
      await selected.goto(origin + '/controls');
      await selected.evaluate(() => {
        document.body.innerHTML = `<input role="spinbutton" aria-label="Hours" value="00" aria-valuemax="23">
          <input role="spinbutton" aria-label="Minutes" value="12" aria-valuemax="59">
          <label><input type=checkbox checked>Also share</label>`;
        for (const el of document.querySelectorAll('[role=spinbutton]')) {
          el.onkeydown = e => {
            const step = e.key === 'ArrowUp' ? 1 : -1;
            el.value = String(Number(el.value) + step).padStart(2,'0');
          };
        }
      });
      await sibling.bringToFront();
      const multiple = await success('tab_list',{origin,ifSingle:'read',userIntent:'chrome_yolo'});
      assert.equal(multiple.tabs.length,2);
      assert.ok(!multiple.view);
      await sibling.goto('about:blank');
      const separateStart = toolCalls;
      const separate = await success('tab_list',{origin});
      assert.equal(separate.tabs.length,1);
      assert.equal((await success('tab_select',{tab:separate.tabs[0].tab})).origin,origin);
      const previous = await success('tab_read');
      assert.equal(toolCalls - separateStart,3);
      await success('tab_stop');
      const start = toolCalls;
      const quick = await success('tab_list',{origin,ifSingle:'read',userIntent:'chrome_yolo'});
      assert.equal(quick.origin,origin);
      assert.ok(quick.view,quick.viewError);
      const controls = quick.view.controls;
      assert.deepEqual(controls.map(c=>c.label),previous.controls.map(c=>c.label));
      assert.equal(toolCalls - start,1);
      const ref = label => controls.find(row => row.label === label).ref;
      const reply = await call('tab_form', {fields:[
        {ref:ref('Hours'),spin:14},{ref:ref('Minutes'),spin:0},{ref:ref('Also share'),checked:false}
      ],after:'both'});
      assert.ok(!reply.isError,reply.content[0].text);
      const steps = reply.content.filter(item=>item.type==='text').map(item=>JSON.parse(item.text));
      assert.equal(steps[0].result.status,'filled',JSON.stringify(steps[0]));
      assert.equal(steps[0].result.done,3);
      assert.equal(toolCalls - start,2);
      const refreshed = steps[1].result.controls;
      for (const label of ['Hours','Minutes','Also share'])
        assert.ok(refreshed.some(c=>c.label===label),'Missing field after form: ' + label);
      assert.ok(refreshed.every(c=>!controls.some(old=>old.ref===c.ref)));
      assert.equal(refreshed.find(c=>c.label==='Also share').checked,false);
      assert.equal(reply.content.filter(item=>item.type==='image').length,1);
      assert.deepEqual(await selected.locator('input').evaluateAll(inputs=>inputs.map(el=>
        el.type==='checkbox'?el.checked:el.value)),['14','00',false]);
      await selected.evaluate(()=>{setTimeout(()=>document.body.append('Delayed preview'),350);});
      const arrived = await success('tab_read',{query:'Delayed preview',timeoutMs:4000});
      assert.equal(arrived.timedOut,false);
      assert.match(arrived.text,/Delayed preview/);
      const absent = await success('tab_read',{query:'Never rendered',timeoutMs:250});
      assert.equal(absent.timedOut,true);
      // A status line and a disabled button are decoys. An observer may
      // wake on either, but neither authorizes input or makes a label ready.
      for (const [count,expected] of [[0,'timeout'],[1,'ready'],[2,'ambiguous']]) {
        await selected.evaluate(count=>{
          document.body.innerHTML='<button type="button">Reveal</button>';
          const trigger=document.querySelector('button');
          trigger.dataset.clicks='0';
          trigger.onclick=()=>{
            trigger.dataset.clicks=String(Number(trigger.dataset.clicks)+1);
            document.body.insertAdjacentHTML('beforeend',
              '<p>Review settings</p><button disabled>Review settings</button>' +
              '<button type="button">Review settings</button>'.repeat(count));
          };
        },count);
        const trigger=(await success('tab_read')).controls.find(c=>c.label==='Reveal');
        const before=toolCalls;
        const reply=await success('tab_click',{ref:trigger.ref,waitFor:'Review settings',timeoutMs:300});
        assert.equal(toolCalls-before,1);
        assert.equal(reply.results[0].status,'dispatched');
        assert.equal(reply.results[1].controlState,expected);
        assert.equal(await selected.locator('button').first().getAttribute('data-clicks'),'1');
        assert.ok(await sibling.evaluate(()=>!document.hidden));
      }
      if (process.argv.includes('--latency'))
        await measureControls({selected,sibling,call,success,version});
      if (settingsLatency) {
        const {measureSettings} = await import('./settings_latency.mjs');
        const watcher = browserContext.serviceWorkers().find(w => w.url().includes(originId));
        await watchSelection(watcher);
        let result;
        try {
          result = await measureSettings({selected,sibling,call,success,version});
        } finally {
          await assertSelectionKept(watcher);
        }
        console.log(JSON.stringify({settingsLatency:{...result,foregroundPreserved:true}}));
      }
      assert.ok(await sibling.evaluate(()=>!document.hidden));
      await success('tab_stop');
      return;
    }
    if (uploadsOnly) {
      await success('tab_stop');
      await selected.goto(origin + '/controls');
      assert.equal((await success('tab_share', {userIntent:'chrome_yolo'})).reviewMode, 'yolo');
      await checkUploadLimit({selected,success,call,cdp,connectPopup,scratch,until});
      await success('tab_stop');
      const received = await selected.locator('input[type=file]').evaluate(async input => {
        const response = await fetch('/upload', {
          method:'POST', body:input.files[0], mode:'same-origin', redirect:'error',
          signal:AbortSignal.timeout(120000),
        });
        return Number(await response.text());
      });
      assert.equal(received, 10 * 1024 ** 3);
      console.log('Local HTTPS fixture received', received, 'bytes after sharing stopped');
      return;
    }
    if (modelTest) {
      await success('tab_stop');
      if (workflowModel) {
        const {exerciseWorkflowModel} = await import('./extractor_e2e.mjs');
        await sibling.bringToFront();
        const watcher = browserContext.serviceWorkers().find(w => w.url().includes(originId));
        await watchSelection(watcher);
        const receipt = await exerciseWorkflowModel({root, scratch, selected, profile:profiles.current});
        await assertSelectionKept(watcher);
        console.log(JSON.stringify({...receipt,foregroundPreserved:true}));
      } else {
        await exerciseExtractorModel({root, scratch, selected, profile:profiles.current});
      }
      return;
    }
    if (full || windowsOnly) {
      await success('tab_stop');
      const worker = browserContext.serviceWorkers().find(w => w.url().includes(originId));
      await sibling.bringToFront();
      await exerciseTwoWindows(origin, worker);
      if (windowsOnly) return;
      await selected.bringToFront();
      const reset = await success('tab_list', {origin});
      assert.equal(reset.tabs.length, 2);
      initial.tabs = reset.tabs;
    }
    const paired = await success('tab_share');
    assert.equal(paired.state,'paired');
    assert.equal(paired.origin,origin);
    assert.equal(paired.code,undefined);
    assert.ok((await success('tab_read')).text.includes(signedInMarker));
    assert.equal((await call('tab_close')).isError,true);
    const otherList = await other.callTool({name:'tab_list',arguments:{origin}});
    assert.equal(otherList.structuredContent.tabs.length,1);
    const ref = initial.tabs.find(row => !row.active).tab;
    assert.equal((await other.callTool({name:'tab_select',arguments:{tab:ref}})).isError,true);
    await success('tab_select',{tab:ref});
    assert.ok((await success('tab_read')).text.includes(siblingMarker));
    const listing = await success('tab_list');
    assert.ok(listing.tabs.some(row => row.selected && !row.active));
    assert.ok(listing.tabs.some(row => !row.selected && row.active));
    assert.match((await success('tab_text')).text,/Sibling-only calendar/);
    // This session reviews actions, so a capture would wait for the user. The
    // reviewed crop below and the YOLO background run cover screenshots.
    assert.ok((await success('tab_debug',{action:'start'})).debugging);
    assert.equal((await success('tab_debug',{action:'stop'})).debugging,false);
    // Each listing renews the tab references, so select from the latest one.
    const after = await success('tab_list');
    assert.equal(after.tabs.find(row => row.selected).active,false,'diagnostics must not show the tab');
    assert.ok(after.tabs.every(row => !row.title && !row.url));
    assert.equal((await call('tab_select',{tab:ref})).isError,true);
    assert.equal((await call('tab_read')).isError,true,'failed selection must detach the older tab');
    await success('tab_select',{tab:after.tabs.find(row => row.active).tab});
    await success('tab_read');
    await exerciseExtractor({selected,call,success,mode:'automatic'});
    const page = await success('tab_page',{limit:100});
    assert.ok(page.structure.length);
    assert.ok(page.controls.find(item => item.label==='Store guide').box.length===4);
    assert.equal((await success('tab_locate',{query:'guide store'})).controls.length,1);
    const first = await success('tab_text',{limit:10});
    const rest = await success('tab_text',{offset:first.nextOffset,snapshot:first.snapshot});
    assert.equal(first.text.length + rest.text.length,first.totalUnits);
    assert.match(rest.text,/End of catalogue/);
    const article = await success('tab_text',{scope:'main',query:'hello from sydney'});
    assert.equal(article.matches,1);
    assert.doesNotMatch(article.text,/Store guide/);
    const region = (await success('tab_regions')).panes.find(p => p.role === 'log').region;
    const thread = await success('tab_text',{region});
    assert.match(thread.text,/Older fixture row/);
    assert.doesNotMatch(thread.text,/Store guide|End of catalogue/);
    assert.equal(await selected.locator('main').evaluate(el => el.scrollTop),0);
    await success('tab_read');
    const batch=await success('tab_batch',{actions:[{op:'status'},{op:'wait',durationMs:50},{op:'read'}]});
    assert.equal(batch.results.length,3);
    const worker = browserContext.serviceWorkers().find(w => w.url().includes(originId));
    if (full) await prepareDownloads({cdp,worker,scratch});
    const image = call('tab_screenshot',{x:10,y:10,width:280,height:160});
    image.catch(() => {});
    const controls = await connectPopup(cdp,selected.url(),true);
    try {
      await controls.visible('#review');
      await controls.click('#allow');
      const result = await image;
      assert.ok(!result.isError, result.content[0].text);
      assert.equal(result.content[0].mimeType,'image/jpeg');
      assert.ok(result.content[0].data.startsWith('/9j/'));
    } finally { await controls.close(); }
    await delay(600);
    const recording=call('tab_gif',{action:'start'});
    recording.catch(()=>{});
    const toolbar=await connectPopup(cdp,selected.url(),true);
    try {
      await toolbar.visible('#review');
      await toolbar.click('#allow');
      const result=await recording;
      assert.ok(result.structuredContent?.recording,result.content[0].text);
    } finally {await toolbar.close();}
    // A still page keeps one frame for longer, so change what it shows.
    await selected.evaluate(() => { document.documentElement.style.filter = 'invert(1)'; });
    await delay(1800);
    const recorded = await success('tab_gif',{action:'stop'});
    assert.ok(recorded.frames>=2,JSON.stringify(recorded));
    await selected.evaluate(() => { document.documentElement.style.filter = ''; });
    if (full) await checkExports({call,selected,cdp,connectPopup,until,worker,scratch,success});
    await success('tab_gif',{action:'clear'});
    await success('tab_read');
    assert.ok((await success('tab_debug',{action:'start'})).debugging);
    await selected.evaluate(async () => {
      console.error('fixture error with token=DO_NOT_RETURN');
      await fetch('/network?token=DO_NOT_RETURN');
    });
    const logs=await until(async () => {
      const log=await success('tab_console',{query:'fixture error',errors:true});
      return log.entries.length && log;
    },'sanitized console record');
    assert.ok(!JSON.stringify(logs).includes('DO_NOT_RETURN'));
    const network=await until(async () => {
      const log=await success('tab_network',{query:'network',limit:5});
      return log.entries.length && log;
    },'network response');
    assert.ok(!JSON.stringify(network).includes('DO_NOT_RETURN'));
    if (full) {
      const batchLogs = await success("tab_batch",{actions:[{op:"console"},{op:"network"}]});
      assert.ok(batchLogs.results.every(result=>result.entries.length>0));
      for (const tool of ["tab_console","tab_network"]) {
        assert.ok((await success(tool,{clear:true})).entries.length);
        assert.equal((await success(tool)).entries.length,0);
      }
    }
    const debugPopup = await connectPopup(cdp,selected.url(),true);
    try {
      await debugPopup.visible('#detach');
      await debugPopup.click('#detach');
      await until(async () => (await call('tab_console')).isError, 'debugger disconnected via toolbar');
    } finally { await debugPopup.close(); }
    assert.equal((await success('tab_debug',{action:'stop'})).debugging,false);
    await watchSelection(worker);
    const created = await success('tab_open',{url:origin+'/catalogue'});
    assert.equal(created.created,true);
    assert.ok((await success('tab_list',{origin})).tabs.some(row => row.created && row.selected && !row.active));
    const groups = await worker.evaluate(async () => (await chrome.tabGroups.query({})).map(g => g.title));
    assert.ok(groups.includes('Codex'));
    const group = await success('tab_group_read');
    assert.equal(group.pages.length,1);
    assert.match(group.pages[0].text,/Red/);
    await assertSelectionKept(worker);
    await sibling.bringToFront();
    const background=await success('tab_group_read');
    assert.equal(background.pages[0].title,'Catalogue');
    assert.ok(!JSON.stringify(background).includes(siblingMarker));
    const own=(await success('tab_list',{origin})).tabs.find(t => t.created);
    await watchSelection(worker);
    await success('tab_select',{tab:own.tab});
    const table = await success('tab_tables');
    assert.deepEqual(table.tables,[[['Colour'],['Red']]]);
    assert.ok((await success('tab_performance')).resourceCounts);
    await success('tab_navigate',{url:origin+'/guide'});
    assert.equal((await success('tab_read')).title,'Store guide');
    await success('tab_back');
    assert.equal((await success('tab_read')).title,'Catalogue');
    await success('tab_forward');
    assert.equal((await success('tab_read')).title,'Store guide');
    await success('tab_reload');
    assert.equal((await success('tab_read')).title,'Store guide');
    assert.ok((await success('tab_list',{origin})).tabs.some(row => row.selected && row.created && !row.active));
    assert.ok((await success('tab_close')).closed);
    await assertSelectionKept(worker);
    assert.equal((await call('tab_read')).isError,true);
    // The task already closed its only tab.
    assert.deepEqual(await success('tab_stop'),{state:'idle',closedTabs:0,openTabs:0});
    assert.equal((await call('tab_read')).isError,true);
    assert.ok(!selected.isClosed() && !sibling.isClosed());
    const panel=await browserContext.newPage();
    await panel.goto(popupUrl.replace('popup.html','panel.html'));
    await panel.locator('[data-view=library]').click();
    await panel.locator('#name').fill('Catalogue review');
    await panel.locator('#instructions').fill('Read the catalogue. Do not change anything.');
    await panel.locator('#editor button.primary').click();
    await panel.locator('#items strong').waitFor({timeout:5000});
    const saved = await success('tab_shortcuts');
    assert.equal(saved.shortcuts[0].name,'Catalogue review');
    assert.ok(!JSON.stringify(saved).includes('Do not change'));
    await panel.locator('[data-view=access]').click();
    await panel.locator('#block').fill('unfinished rule');
    await panel.locator('#pause').click();
    await until(async () => (await panel.locator('#status').innerText())==='Paused', 'pause with unfinished rule');
    assert.equal(await panel.locator('#block').inputValue(), 'unfinished rule');
    const savedPolicy=await worker.evaluate(async () => (await chrome.storage.local.get('policy')).policy);
    assert.equal(savedPolicy.paused,true);
    assert.ok(!savedPolicy.block?.length);
    await panel.locator('#pause').click();
    await until(async () => (await panel.locator('#status').innerText())==='Connected', 'resume with unfinished rule');
    assert.equal(await panel.locator('#block').inputValue(), 'unfinished rule');
    await panel.locator('#mode').selectOption('yolo');
    assert.match(await panel.locator('#modeHelp').innerText(), /without review/);
    await panel.locator('#block').fill(origin);
    // Each policy save revokes current channels. Wait for this save's
    // acknowledgement, since a previous success notice can still be visible.
    const saveAccess = async () => {
      await panel.locator('#unsaved').waitFor({state:'visible',timeout:5000});
      await panel.locator('#settings button.primary').click();
      await panel.locator('#unsaved').waitFor({state:'hidden',timeout:5000});
      await until(async () => (await panel.locator('#notice').innerText())==='Access settings updated.','access setting saved');
    };
    await saveAccess();
    assert.equal((await success('tab_list',{origin})).tabs.length,0,'site block');
    await success('tab_stop');
    await panel.locator('#block').fill('');
    await saveAccess();
    assert.ok((await success('tab_list',{origin})).tabs.length>0,'removing site block');
    await selected.bringToFront();
    assert.equal((await success('tab_share')).reviewMode, 'yolo');
    const before = basket;
    const button = (await success('tab_read')).controls.find(c=>c.label==='Add sketchbook to basket');
    await sibling.bringToFront();
    await success('tab_click',{ref:button.ref});
    await until(()=>basket===before+1, 'one YOLO click without popup');
    assert.equal((await call('tab_click',{ref:button.ref})).isError,true);
    await success('tab_stop');
    assert.equal(basket,before+1);
    await selected.bringToFront();
    if (full) await checkYoloFiles({worker,selected,origin,success,call,cdp,connectPopup,scratch,until});

    await panel.bringToFront();
    await panel.locator('#mode').selectOption('auto');
    await saveAccess();
    await until(()=>worker.evaluate(async ()=>(await chrome.storage.local.get('policy')).policy.mode==='auto'),
      'return to automatic navigation');
    await selected.bringToFront();
    assert.equal((await success('tab_share')).reviewMode,undefined);
    await success('tab_stop');
    // A normal server receives a direct user request without any profile
    // setting, launcher flag, toolbar click or environment override.
    assert.equal((await success('tab_share',{userIntent:'use_main_chrome'})).reviewMode,'yolo');
    const requested = (await success('tab_read')).controls.find(c=>c.label==='Find supplies');
    await sibling.bringToFront();
    await sibling.evaluate(() => {
      const field = document.body.appendChild(document.createElement('input'));
      field.id = 'user-draft';
      field.focus();
      field.value = 'still typing';
      field.setSelectionRange(6,12);
    });
    await watchSelection(worker);
    await success('tab_fill',{ref:requested.ref,text:'direct request'});
    assert.equal(await selected.locator('[name=query]').inputValue(),'direct request');
    assert.ok((await success('tab_read')).text.includes(signedInMarker));
    // Exercise custom menu controls through every layer while the sibling has focus.
    await selected.evaluate(() => {
      const menu = document.createElement('section');
      menu.id = 'menu-check';
      menu.innerHTML = '<div role="button" data-tooltip="More actions" aria-expanded="false" style="height:24px"></div>' +
        '<div role="menuitem" hidden>Expand notes</div>';
      menu.firstChild.onmousedown = () => {
        menu.firstChild.setAttribute('aria-expanded','true');
        menu.lastChild.hidden = false;
      };
      menu.firstChild.onclick = () => { menu.dataset.duplicate = 'yes'; };
      menu.lastChild.onclick = () => { menu.dataset.opened = 'yes'; };
      document.body.prepend(menu);
    });
    const more = (await success('tab_locate',{query:'More actions'})).controls[0];
    assert.equal(more.expanded,false);
    await success('tab_computer',{ref:more.ref,action:'left_click'});
    const menu = await success('tab_read');
    assert.equal(menu.controls.find(c=>c.label==='More actions')?.expanded,true);
    const notes = menu.controls.find(c=>c.role==='menuitem' && c.label==='Expand notes');
    await success('tab_click',{ref:notes.ref});
    assert.deepEqual(await selected.locator('#menu-check').evaluate(el=>({...el.dataset})),{opened:'yes'});
    await selected.locator('#menu-check').evaluate(el=>el.remove());
    await success('tab_read');
    await success('tab_scroll',{direction:'down',pixels:50});
    assert.ok((await success('tab_list',{origin})).tabs.some(row => row.selected && !row.active));
    await assertSelectionKept(worker);
    assert.deepEqual(await sibling.evaluate(() => {
      const field = document.activeElement;
      return [field.id, field.value, field.selectionStart, field.selectionEnd];
    }), ['user-draft','still typing',6,12]);
    await sibling.locator('#user-draft').evaluate(element => element.remove());
    await selected.bringToFront();
    // Keep the real extension, native host, bridge and MCP in the loop. Use
    // only ephemeral inputs on the local HTTPS fixture with no form dispatch.
    await selected.evaluate(() => {
      const form=document.createElement('form');
      form.id='login-check';
      form.method='post';
      form.action='/session';
      form.style='position:fixed;inset:0;z-index:2147483647;background:white';
      form.innerHTML='<input autocomplete=username><input type=password autocomplete=current-password>';
      form.onsubmit=event=>{event.preventDefault();form.dataset.submitted='true';};
      document.body.append(form);
    });
    const secret = randomUUID();
    const loginView = await success('tab_read');
    assert.equal(loginView.signIn.step,'password');
    const passwordField = async () => (await success('tab_read')).controls.find(c=>c.kind==='password').ref;
    const focus = {ref:await passwordField(),signIn:'chrome',origin};
    assert.equal((await success('tab_fill',focus)).focused,true);
    assert.equal((await call('tab_fill',focus)).isError,true);
    const fill = {ref:await passwordField(),signIn:'password',origin,text:secret};
    assert.equal((await call('tab_fill',{...fill,origin:'https://wrong.example'})).isError,true);
    assert.deepEqual(await success('tab_fill',fill),{entered:true});
    assert.ok(await selected.locator('#login-check input[type=password]').evaluate((el,marker)=>el.value===marker,secret));
    assert.equal(await selected.locator('#login-check').getAttribute('data-submitted'),null);
    assert.ok(!JSON.stringify(await success('tab_text')).includes(secret));
    assert.equal((await call('tab_debug',{action:'start'})).isError,true);
    await success('tab_stop');
    assert.equal((await success('tab_share')).reviewMode,undefined);
    assert.equal((await call('tab_read')).isError,true);
    await selected.locator('#login-check').evaluate(el=>el.remove());
    await success('tab_stop');
    assert.equal((await success('tab_share')).reviewMode,undefined);
    await success('tab_stop');
    assert.equal((await success('tab_list',{origin,userIntent:'chrome_yolo'})).reviewMode,'yolo');
    await success('tab_stop');
    const scoped = new Client({name:'chrome-yolo',version:'1'});
    try {
      await scoped.connect(transport({CODEX_CHROME_YOLO:'1'}));
      const invoke = async (name,args={})=>{
        const result=await scoped.callTool({name,arguments:args});
        assert.ok(!result.isError,result.content[0]?.text);
        return result.structuredContent;
      };
      assert.equal((await invoke('tab_share')).reviewMode,'yolo');
      const field=(await invoke('tab_read')).controls.find(c=>c.label==='Find supplies');
      await invoke('tab_fill',{ref:field.ref,text:'markers'});
      assert.equal(await selected.locator('[name=query]').inputValue(),'markers');
      await invoke('tab_stop');
    } finally { await scoped.close(); }
    await panel.bringToFront();
    if (full) await extendedChecks({call,success,origin,cdp,worker,panel,selected,until,
      connectPopup,profile,scratch,launchBrowser,shortcut:saved.shortcuts[0].id});
    await panel.close();
    await sibling.bringToFront();
    assert.equal((await success('tab_share')).mode,'automatic');
    assert.ok((await success('tab_read')).text.includes(siblingMarker));
    await success('tab_stop');
  } finally { await other.close(); }
}
