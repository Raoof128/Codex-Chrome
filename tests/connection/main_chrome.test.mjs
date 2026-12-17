import { Client } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { InMemoryTransport } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js';
import { createBrowserServer } from '../../spikes/connection/automatic_browser.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { createServer } from 'node:https';
import { lstat, mkdtemp, readFile, readlink, rm, symlink, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from '../../spikes/connection/node_modules/playwright-core/index.mjs';
import { mainChromeLauncher, readMainBinding } from '../../spikes/connection/main_chrome.mjs';

function simulated({ chromeYolo = false, confirmMain = async request => request.id, binding = null, outcome = 'unconfirmed', next = binding } = {}) {
  const launches = [], inspections = [], userDataDirectory = '/controlled/fixture-directory';
  const bindings = [binding, next];
  const open = mainChromeLauncher({
    chromeYolo, confirmMain, platform: 'darwin', directory: () => userDataDirectory,
    binding: async directory => { assert.equal(directory, userDataDirectory); return bindings.shift(); },
    appKit: async (mode, value) => { inspections.push([mode, value]); return outcome; },
    launch: async (...args) => { launches.push(args); },
  });
  return { open, launches, inspections, userDataDirectory };
}

const bound = { identity: 'test-owned-lock' };

test('discovery routes main Chrome work to the background without launching a browser', async t => {
  const {server} = createBrowserServer(async () => assert.fail('Unexpected foreground launch'));
  const client = new Client({name:'background-routing',version:'1'});
  const [local,remote] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(remote);
  await client.connect(local);
  const catalog = await client.listTools();
  const launcher = catalog.tools.find(tool => tool.name === 'browser_open_main');
  // A host can expose the launcher description without the server preamble.
  for (const guidance of [client.getInstructions(),launcher.description]) {
    assert.ok(guidance.includes('shared_chrome_tab'));
    assert.match(guidance,/background/i);
    assert.match(guidance,/explicit request/i);
  }
  assert.equal(launcher.inputSchema.required?.includes('url') ?? false,false);
});

test('focus requires matching singleton before and after positive AppKit focus', async () => {
  const main = simulated({ binding: bound, outcome: 'focused' });
  assert.deepEqual(await main.open(), { browser: 'main', action: 'focused' });
  assert.deepEqual(main.inspections, [['focus', bound]]);
  assert.deepEqual(main.launches, []);
  for (const fixture of [simulated({ binding: bound, outcome: 'unconfirmed' }),
    simulated({ binding: bound, outcome: 'focused', next: { identity: 'changed' } })]) {
    await assert.rejects(fixture.open(), /Could not identify/);
    assert.deepEqual(fixture.launches, []);
  }
});

test('cold, existing no-window and URL requests use only the designated default directory', async () => {
  const cold = simulated();
  assert.deepEqual(await cold.open(), { browser: 'main', action: 'launch_requested' });
  assert.deepEqual(cold.launches, [[cold.userDataDirectory, undefined, false]]);
  const emptyWindow = simulated({ binding: bound, outcome: 'no_window' });
  assert.deepEqual(await emptyWindow.open(), { browser: 'main', action: 'window_requested' });
  assert.deepEqual(emptyWindow.launches, [[emptyWindow.userDataDirectory, undefined, true]]);
  const url = 'https://example.com/path?q=public';
  for (const fixture of [simulated(), simulated({ binding: bound, outcome: 'matched' })]) {
    assert.deepEqual(await fixture.open({ url }), { browser: 'main', action: 'url_requested' });
    assert.deepEqual(fixture.launches, [[fixture.userDataDirectory, url, false]]);
  }
});

test('rejects invalid URL, unknown args and unsafe host selection before process actions', async () => {
  const main = simulated({ binding: bound, outcome: 'matched' });
  for (const args of [{ url: 'https://u:p@example.com' }, { url: 'http://example.com' }, { url: 'https://localhost/' },
    { url: 'https://127.0.0.1/' }, { url: 'file:///tmp/foo' }, { url: 'https://example.com/' + 'a'.repeat(2049) },
    { url: '--user-data-dir=/tmp' }, { pid: 42 }, { profile: 'Default' }, { url: undefined }, null, []]) {
    await assert.rejects(main.open(args));
  }
  assert.deepEqual(main.inspections, []);
  assert.deepEqual(main.launches, []);
});

const mac = { skip: process.platform !== 'darwin' };

test('browser_open_main focuses and routes to one of two real disposable Chrome instances through MCP', mac, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'companion-main-test-'));
  const first = path.join(directory, 'first'), second = path.join(directory, 'second');
  const contexts = [];
  t.after(async () => {
    await Promise.allSettled(contexts.map(context => context.close()));
    await rm(directory, { recursive: true, force: true });
  });
  const run = promisify(execFile);
  const keyFile = path.join(directory, 'fixture.key');
  const certFile = path.join(directory, 'fixture.crt');
  await run('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=example.com', '-keyout', keyFile, '-out', certFile], { timeout: 4000 });
  const key = await readFile(keyFile);
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'der' });
  const fixturePin = createHash('sha256').update(publicKey).digest('base64');
  const requested = 'https://example.com/companion-main-delivery-fixture';
  let deliveries = 0;
  const fixture = createServer({ key, cert: await readFile(certFile) }, (req, res) => {
    if (req.headers.host === 'example.com' && req.url === new URL(requested).pathname) {
      deliveries++;
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<title>Delivered to disposable Chrome</title><p>Request received</p>');
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  t.after(() => { fixture.closeAllConnections(); return new Promise(resolve => fixture.close(resolve)); });
  const options = { channel: 'chrome', headless: false, chromiumSandbox: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--no-proxy-server', `--ignore-certificate-errors-spki-list=${fixturePin}`,
      `--host-resolver-rules=MAP example.com:443 127.0.0.1:${fixture.address().port}, MAP * ~NOTFOUND`] };
  for (const dir of [first, second]) contexts.push(await chromium.launchPersistentContext(dir, options));
  const a = await readMainBinding(first), b = await readMainBinding(second);
  assert.notEqual(a.pid, b.pid);
  const bundle = '/Applications/Google Chrome.app';
  const chrome = path.join(bundle, 'Contents/MacOS/Google Chrome');
  const script = fileURLToPath(new URL('../../spikes/connection/main_chrome_focus.js', import.meta.url));
  async function check(mode, pid, expected, selectedBundle = bundle) {
    const result = await run('/usr/bin/osascript', ['-l', 'JavaScript', script, mode, String(pid), expected.lock,
      expected.target, expected.inode, selectedBundle, chrome], { timeout: 4500 });
    return result.stdout.trim();
  }
  assert.equal(await check('inspect', a.pid, a), 'matched');
  assert.equal(await check('inspect', b.pid, a), 'unconfirmed');
  assert.equal(await check('inspect', a.pid, a, '/Applications/Other.app'), 'unconfirmed');
  assert.equal(await check('focus', a.pid, a), 'focused');
  // Run the real installed binary with the explicit first test directory. Its
  // production singleton handoff must reach the intended browser when the same
  // executable owns two other possible application identities.
  const otherPages = contexts[1].pages().map(page => page.url());
  const openFirst = mainChromeLauncher({ directory: () => first,
    confirmMain: async () => { throw Error("Unexpected dialog in YOLO"); } });
  const {server} = createBrowserServer(openFirst);
  const client = new Client({name:'fixture-main-chrome',version:'1'});
  const [local,remote] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(remote);
  await client.connect(local);
  const focus = await client.callTool({name:'browser_open_main',arguments:{userIntent:'use_main_chrome'}});
  assert.deepEqual(focus.structuredContent,{browser:'main',action:'focused'});
  const delivered = await client.callTool({name:'browser_open_main',arguments:{url:requested,userIntent:'chrome_yolo'}});
  assert.ok(!delivered.isError);
  const receipt = delivered.structuredContent;
  assert.deepEqual(receipt, { browser: 'main', action: 'url_requested' });
  const deadline = Date.now() + 8000;
  let destination;
  while (!destination && Date.now() < deadline) {
    destination = contexts[0].pages().find(page => page.url() === requested);
    if (!destination) await wait(40);
  }
  assert.ok(destination);
  await destination.waitForLoadState('domcontentloaded', { timeout: 3000 });
  assert.equal(await destination.title(), 'Delivered to disposable Chrome');
  assert.equal(deliveries, 1);
  assert.deepEqual(contexts[1].pages().map(page => page.url()), otherPages);
  // Copy only the target strings into an isolated third directory. Its lock
  // names process A but its socket belongs exclusively to process B.
  const fake = await mkdtemp(path.join(directory, 'mismatched-'));
  await symlink(a.target, path.join(fake, 'SingletonLock'));
  await symlink(await readlink(path.join(second, 'SingletonSocket')), path.join(fake, 'SingletonSocket'));
  await assert.rejects(readMainBinding(fake));
  assert.ok((await lstat(path.join(fake, 'SingletonLock'))).isSymbolicLink());
  await unlink(path.join(fake, 'SingletonLock'));
  await symlink('other-host-42', path.join(fake, 'SingletonLock'));
  await assert.rejects(readMainBinding(fake));
  assert.equal(await readMainBinding(path.join(directory, 'absent')), null);
});

test('personal launch requires a fresh matching native decision for the normalised destination', async () => {
  const requests = [];
  const main = simulated({ confirmMain: async req => {
    requests.push(req);
    return requests[0].id;
  } });
  await main.open({ url:'https://EXAMPLE.com:443/guide' });
  assert.equal(requests[0].destination, 'https://example.com/guide');
  await assert.rejects(main.open({ url:'https://example.com/other' }), /Allow once/);
  await assert.rejects(main.open(), /Allow once/);
  assert.equal(main.launches.length, 1);
  assert.equal(main.launches[0][1], requests[0].destination);
  for (const confirmMain of [async () => undefined, async () => 'denied', async () => { throw Error(); }]) {
    const denied = simulated({ binding:bound, outcome:'focused', confirmMain });
    await assert.rejects(denied.open(), /Allow once/);
    assert.deepEqual(denied.inspections, []);
    assert.deepEqual(denied.launches, []);
  }
});

test('host YOLO skips the dialog while preserving URL, cancellation and process checks', async () => {
  let dialogs = 0;
  const main = simulated({ chromeYolo:true, confirmMain:async () => { dialogs++; } });
  await assert.rejects(main.open({ chromeYolo:true }), /optional public/);
  await assert.rejects(main.open({ url:'file:///private' }), /public hostname/);
  await assert.rejects(main.open({}, AbortSignal.abort()), /abort/i);
  assert.deepEqual(await main.open({ url:'https://example.org' }), { browser:'main', action:'url_requested' });
  assert.equal(main.launches.length, 1);
  assert.equal(dialogs, 0);
  const changed = simulated({ chromeYolo:true, binding:bound, outcome:'focused', next:{ identity:'other' } });
  await assert.rejects(changed.open(), /Could not identify/);
});

test('a main Chrome instruction covers one launch and never changes the next launch', async () => {
  let dialogs = 0;
  const main = simulated({ confirmMain:async () => { dialogs++; return null; } });
  await assert.rejects(main.open({userIntent:'website'}), /Invalid/);
  await assert.rejects(main.open({userIntent:'use_main_chrome',url:'file:///private'}), /public hostname/);
  assert.equal((await main.open({userIntent:'use_main_chrome'})).action, 'launch_requested');
  assert.equal(dialogs, 0);
  await assert.rejects(main.open(), /Allow once/);
  assert.equal(dialogs, 1);
  assert.equal(main.launches.length, 1);
});
