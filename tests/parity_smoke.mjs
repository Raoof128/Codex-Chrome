// End-to-end check of browser control in real, unemulated Chrome tabs.
//   node tests/parity_smoke.mjs [--minimized] [--only name,name] [--shots dir]
// Playwright marks every page visible and focused, so it cannot prove that a
// hidden tab works. This starts Chrome for Testing directly with a disposable
// profile, runs the packaged extension, native host and MCP server, and reads
// the fixture through a second DevTools connection that changes nothing.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '../spikes/connection/node_modules/playwright-core/index.mjs';
import { Client } from '../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const option = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null;
const minimized = process.argv.includes('--minimized');
const only = option('--only')?.split(',');
const shots = option('--shots');
const extensionId = 'napjlmnohemcckhlcdjamdppcpheajaa';
const scratch = await mkdtemp(join(tmpdir(), 'codex-parity-smoke-'));
const client = new Client({ name:'parity-smoke', version:'1' });
let chrome, server, devtools, frameClicks = 0;

const board = `<!doctype html><title>Board</title><style>body{margin:0;height:2600px;font:16px sans-serif}
#c{position:absolute;left:40px;top:60px;background:#1746a2}#t{position:absolute;left:40px;top:300px;width:220px;height:28px}
#h{position:absolute;left:300px;top:300px;width:90px;height:30px;background:#ddd}#h:hover{background:#0a0}
#s{position:absolute;left:420px;top:60px;width:200px;height:150px;overflow:auto}#s div{height:900px}
#n{position:absolute;left:300px;top:350px}#g{position:absolute;left:420px;top:230px;width:40px;height:40px;background:#a60}</style>
<canvas id=c width=300 height=200></canvas><input id=t aria-label="Move note"><div id=h>Hover</div>
<div id=s><div>Scroll area</div></div><button id=n onclick="count++">Next turn</button><div id=g></div><script>
var count=0,hits=[],drags=[],keys=[],hovered=false;
c.addEventListener('mousedown',e=>hits.push([e.offsetX,e.offsetY,e.isTrusted,e.detail,e.button]));
h.addEventListener('mouseenter',e=>{hovered=e.isTrusted&&getComputedStyle(h).backgroundColor});
let held=null;g.onmousedown=e=>{held=[e.clientX,e.clientY]};addEventListener('mousemove',e=>{if(held)drags.push([e.clientX,e.clientY])});
addEventListener('mouseup',e=>{if(held){drags.push(['up',e.clientX,e.clientY]);held=null}});
addEventListener('keydown',e=>keys.push([e.key,e.metaKey,e.isTrusted]));
</script>`;
const form = `<!doctype html><title>Booking</title><h1>Booking</h1><form onsubmit="sent=true;return false">
<label>Full name <input id=a></label><br><label>Suburb <input id=b></label><br>
<label>Room <select id=r><option>Any</option><option>Garden</option></select></label><br>
<label><input type=checkbox id=k> Need parking</label><br><label>Notes <textarea id=o></textarea></label><br><button>Send booking</button></form>
<script>var sent=false</script>`;
const frames = other => `<!doctype html><title>Contact</title><style>body{margin:0}iframe{position:absolute;border:4px solid #999;width:320px;height:160px}</style>
<h1>Contact us</h1><iframe title="Store map" src="${other}/map" style="left:30px;top:120px"></iframe>
<iframe title="Members" src="${other}/members" style="left:400px;top:120px"></iframe>`;
const map = `<!doctype html><title>Map</title><body style="margin:0"><p>12 Example Street, Ryde</p><button style="position:absolute;left:20px;top:80px;width:160px;height:40px" onclick="fetch('/clicked')">Show opening hours</button>`;
const dialog = `<!doctype html><title>Tidy up</title><style>body{margin:0}button{position:absolute;left:40px;top:60px;width:160px;height:40px}</style>
<button onclick="answer=String(confirm('Remove the draft list?'))">Remove draft</button><script>var answer='none'</script>`;
const opener = `<!doctype html><title>Links</title><style>body{margin:0}button{position:absolute;left:40px;top:60px;width:200px;height:40px}</style>
<p style="margin-top:140px">Links page</p><button onclick="window.open('/map?ticket=PRIVATE-TICKET')">Show the map</button>`;
const mixed = `<!doctype html><title>Profile</title><style>body{margin:0;background:#fff}input{position:absolute;left:40px;width:240px;height:40px;border:0;background:#0c0;color:#0c0}</style>
<label style="position:absolute;left:40px;top:20px">City</label><input aria-label="City" style="top:50px" value="Sydney">
<input aria-label="Tax file number" style="top:150px" value="123456782">`;
const secret = '<!doctype html><title>Account</title><label>Card number <input name=cardnumber value="4111"></label><canvas id=c style="position:absolute;left:0;top:80px" width=300 height=200></canvas>';
const typing = '<!doctype html><title>My work</title><label>Unrelated work <textarea id=draft></textarea></label><script>var stray=[];for(const t of ["mousedown","keydown","input","blur"])addEventListener(t,e=>stray.push([t,e.isTrusted,e.screenX,e.screenY,Math.round(performance.now())]),true)</script>';

// A minimal DevTools client. It never enables emulation or the Page domain.
async function openDevtools(profile) {
  const file = join(profile, 'DevToolsActivePort');
  const [port, path] = (await until(() => readFile(file, 'utf8').catch(() => ''), 'Chrome start', 20000)).trim().split('\n');
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await once(socket, 'open');
  const waiting = new Map();
  let sequence = 0;
  socket.onmessage = ({ data }) => {
    const reply = JSON.parse(data);
    waiting.get(reply.id)?.(reply);
    waiting.delete(reply.id);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { waiting.delete(id); reject(Error('DevTools timeout: ' + method)); }, 8000);
    waiting.set(id, reply => {
      clearTimeout(timer);
      if (reply.error) reject(Error(method + ': ' + reply.error.message)); else resolve(reply.result);
    });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  async function page(match) {
    const target = await until(async () => (await send('Target.getTargets')).targetInfos
      .find(info => info.type !== 'browser' && info.url.includes(match)), 'target ' + match);
    const { sessionId } = await send('Target.attachToTarget', { targetId:target.targetId, flatten:true });
    return {
      targetId:target.targetId,
      send:(method, params) => send(method, params, sessionId),
      async read(expression) {
        const { result, exceptionDetails } = await send('Runtime.evaluate',
          { expression, returnByValue:true, awaitPromise:true }, sessionId);
        if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      },
    };
  }
  return { send, page, close:() => socket.close() };
}

async function until(get, description, timeout = 10000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await get();
    if (value) return value;
    await delay(60);
  } while (Date.now() < deadline);
  throw Error('Timed out waiting for ' + description);
}
const call = (name, args = {}) => client.callTool({ name, arguments:args });
const used = new Set();
async function success(name, args) {
  const result = await call(name, args);
  assert.ok(!result.isError, name + ': ' + result.content[0]?.text);
  used.add(name);
  return Object.assign(result.structuredContent ?? {}, { image:result.content.find(item => item.type === 'image') });
}
async function refused(name, args, pattern) {
  const result = await call(name, args);
  assert.equal(result.isError, true, name + ' should be refused');
  assert.match(result.content[0].text, pattern);
}

let origin;
async function connected() {
  let last;
  const started = performance.now();
  await until(async () => {
    const result = await call('tab_list', { origin, userIntent:'chrome_yolo' });
    const text = result.isError ? result.content[0]?.text : 'connected';
    if (text !== last) console.log(JSON.stringify({ connecting:text, ms:Math.round(performance.now() - started) }));
    last = text;
    return !result.isError;
  }, 'automatic access', 20000).catch(error => { throw Error(error.message + ': ' + last); });
}

const results = [];
async function step(name, run) {
  if (only && !only.includes(name)) return;
  const started = performance.now();
  try {
    const detail = await run();
    results.push({ name, ok:true, ms:Math.round(performance.now() - started), ...(detail ? { detail } : {}) });
  } catch (error) {
    results.push({ name, ok:false, ms:Math.round(performance.now() - started), error:error.message.slice(0, 600) });
  }
  console.log(JSON.stringify(results.at(-1)));
}

try {
  const profile = join(scratch, 'Library/Application Support/Google/Chrome');
  const python = join(root, '.venv/bin/python');
  const extension = execFileSync(python, ['-B', '-E', '-s', '-c',
    'from pathlib import Path; import sys; from packages.companion.shared_tab_setup import configure, extension_path; ' +
    'directory = Path(sys.argv[1]) / "NativeMessagingHosts"; configure(Path.cwd(), directory); print(extension_path(directory))',
    profile], { cwd:root, encoding:'utf8' }).trim();
  // Grant the optional permissions in this disposable profile only.
  const manifestPath = join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath));
  manifest.permissions.push(...manifest.optional_permissions);
  manifest.host_permissions = manifest.optional_host_permissions;
  delete manifest.optional_host_permissions;
  delete manifest.optional_permissions;
  await writeFile(manifestPath, JSON.stringify(manifest));

  const key = join(scratch, 'fixture.key'), cert = join(scratch, 'fixture.crt');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=fixture', '-keyout', key, '-out', cert], { stdio:'ignore' });
  const pem = await readFile(cert);
  const spki = createHash('sha256').update(createPublicKey(pem).export({ type:'spki', format:'der' })).digest('base64');
  let other;
  server = createServer({ key:await readFile(key), cert:pem }, (request, response) => {
    const pages = { '/board':board, '/form':form, '/frames':frames(other), '/map':map, '/dialog':dialog, '/mixed':mixed, '/opener':opener, '/lookup':'<title>Lookup</title><p>A fact</p>',
      '/secret':secret, '/typing':typing, '/members':'<title>Members</title><label>Password <input type=password></label><p>MEMBERS-ONLY</p>' };
    if (request.url === '/clicked') frameClicks++;
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(pages[request.url.split('?')[0]] ?? '<h1>Fixture</h1>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'https://127.0.0.1:' + server.address().port;
  other = 'https://localhost:' + server.address().port;

  chrome = spawn(chromium.executablePath(), ['--user-data-dir=' + profile, '--remote-debugging-port=0', '--no-first-run',
    // Without a mock keychain Chrome's network stack can wait on a macOS prompt.
    '--use-mock-keychain', '--password-store=basic', '--no-default-browser-check', '--disable-sync', '--window-size=1100,800', '--load-extension=' + extension,
    '--disable-extensions-except=' + extension, '--ignore-certificate-errors-spki-list=' + spki, origin + '/typing'],
  { env:{ ...process.env, HOME:scratch }, stdio:'ignore' });
  devtools = await openDevtools(profile);
  // macOS can ignore HOME, so name the folder. Nothing may reach the real Downloads.
  await mkdir(join(scratch, 'Downloads'), { recursive:true });
  await devtools.send('Browser.setDownloadBehavior', { behavior:'allow', downloadPath:join(scratch, 'Downloads') });
  const mine = await devtools.page('/typing');
  await client.connect(new StdioClientTransport({ command:join(root, 'companion'), args:['shared-tab-mcp'],
    env:{ HOME:scratch, PATH:process.env.PATH } }));
  await connected();

  let task;
  async function visit(path) {
    await success('tab_navigate', { url:origin + path });
    task = await devtools.page(path);
  }
  const opened = await success('tab_open', { url:origin + '/board' });
  assert.equal(opened.reviewMode ?? 'yolo', 'yolo');
  task = await devtools.page('/board');
  await mine.read('draft.focus(); 1');
  if (minimized) {
    const { windowId } = await devtools.send('Browser.getWindowForTarget', { targetId:task.targetId });
    await devtools.send('Browser.setWindowBounds', { windowId, bounds:{ windowState:'minimized' } });
    await delay(600);
  }
  // Focus emulation makes the page itself report "visible", so ask Chrome which tab is in front.
  const extensionWorker = await devtools.page(extensionId + '/worker.mjs');
  const hidden = async () => {
    const front = (await extensionWorker.read('chrome.tabs.query({active:true}).then(tabs => tabs.map(tab => tab.url || tab.pendingUrl || "unknown"))'))
      .filter(url => !url.endsWith('/typing'));
    return front.length ? 'in front: ' + front.join(', ') : 'hidden';
  };

  // Decode in the unrelated tab, so nothing touches the task page.
  const pixels = (image, points) => mine.read(`(async()=>{const b=await createImageBitmap(await (await fetch("data:${image.mimeType};base64,${image.data}")).blob());
    const c=new OffscreenCanvas(b.width,b.height),x=c.getContext("2d");x.drawImage(b,0,0);
    return ${JSON.stringify(points)}.map(([px,py])=>[...x.getImageData(px,py,1,1).data].slice(0,3))})()`);
  let shot = 0;
  async function screenshot(args) {
    const view = await success('tab_screenshot', args);
    assert.ok(view.image, 'No image returned');
    if (shots) {
      await mkdir(shots, { recursive:true });
      await writeFile(join(shots, `${String(++shot).padStart(2, '0')}.jpg`), Buffer.from(view.image.data, 'base64'));
    }
    return view;
  }
  const near = (actual, expected, slack = 40) => actual.every((value, i) => Math.abs(value - expected[i]) <= slack);
  const at = (action, x, y, rest = {}) => success('tab_computer', { action, x, y, ...rest });

  await step('hidden', async () => {
    assert.equal(await hidden(), 'hidden');
    return 'The task tab starts in the background';
  });
  await step('screenshot', async () => {
    const view = await screenshot();
    const size = await task.read('[innerWidth,innerHeight]');
    assert.deepEqual(view.viewport, size);
    const scale = view.scale ?? view.width / size[0];
    assert.ok(near((await pixels(view.image, [[Math.round(150 * scale), Math.round(150 * scale)]]))[0], [23, 70, 162]), 'Canvas colour missing');
    assert.equal(await hidden(), 'hidden');
    return `${view.width}x${view.height}, scale ${scale}`;
  });
  await step('zoom', async () => {
    const view = await screenshot({ x:40, y:60, width:100, height:60 });
    assert.ok(view.width >= 150, 'A zoom should enlarge a small region');
    return `${view.width}x${view.height}`;
  });
  await step('canvas-click', async () => {
    await at('left_click', 140, 160);
    assert.deepEqual(await task.read('hits'), [[100, 100, true, 1, 0]]);
    await at('double_click', 90, 110);
    assert.deepEqual((await task.read('hits')).slice(1), [[50, 50, true, 1, 0], [50, 50, true, 2, 0]]);
    await at('right_click', 90, 110);
    assert.equal((await task.read('hits')).at(-1)[4], 2);
    assert.equal(await hidden(), 'hidden');
  });
  await step('typing', async () => {
    await at('left_click', 100, 314);
    await success('tab_computer', { action:'type', text:'Queen to wörld 4' });
    assert.equal(await task.read('t.value'), 'Queen to wörld 4');
    await success('tab_computer', { action:'key', key:'cmd+a' });
    await success('tab_computer', { action:'key', key:'Backspace' });
    await success('tab_computer', { action:'type', text:'e4' });
    assert.equal(await task.read('t.value'), 'e4');
    await success('tab_computer', { action:'key', key:'ArrowLeft', repeat:2 });
    assert.equal(await task.read('t.selectionStart'), 0);
    assert.ok((await task.read('keys')).every(row => row[2]), 'Every key must be trusted');
  });
  await step('hover-scroll-drag', async () => {
    await at('hover', 340, 315);
    assert.equal(await task.read('hovered'), 'rgb(0, 170, 0)');
    await at('scroll', 500, 130, { direction:'down', amount:2 });
    await until(() => task.read('s.scrollTop > 0'), 'inner scroll', 3000);
    assert.equal(await task.read('scrollY'), 0);
    await success('tab_computer', { action:'drag', x:440, y:250, toX:560, toY:290 });
    const path = await task.read('drags');
    assert.deepEqual(path.at(-1), ['up', 560, 290]);
    assert.ok(path.length > 3, 'A drag needs intermediate moves');
  });
  await step('batch', async () => {
    const before = await task.read('count');
    await success('tab_batch', { actions:[{ op:'computer', action:'left_click', x:340, y:361 },
      { op:'computer', action:'left_click', x:340, y:361 }, { op:'screenshot' }] });
    assert.equal(await task.read('count'), before + 2);
  });
  await step('locate', async () => {
    const found = await success('tab_locate', { query:'button to go to the next turn' });
    assert.equal(found.controls[0].label, 'Next turn');
  });
  await step('form', async () => {
    await visit('/form');
    const { controls } = await success('tab_read');
    const ref = label => controls.find(control => control.label.startsWith(label)).ref;
    await success('tab_form', { fields:[{ ref:ref('Full name'), text:'Sam Example' }, { ref:ref('Suburb'), text:'Ryde' },
      { ref:ref('Room'), option:'Garden' }, { ref:ref('Need parking'), checked:true }, { ref:ref('Notes'), text:'First\nSecond' }] });
    assert.deepEqual(await task.read('[a.value,b.value,r.value,k.checked,o.value,sent]'),
      ['Sam Example', 'Ryde', 'Garden', true, 'First\nSecond', false]);
  });
  await step('frames', async () => {
    await visit('/frames');
    await success('tab_read');
    const listing = await success('tab_frames');
    const rows = listing.frames;
    assert.equal(rows.length, 2);
    const store = rows.find(row => /map/i.test(row.title ?? row.name ?? row.label));
    const text = JSON.stringify(await success('tab_frames', { frame:store.frame }));
    assert.match(text, /12 Example Street/);
    assert.doesNotMatch(JSON.stringify(listing) + text, /MEMBERS-ONLY/);
    await at('left_click', 30 + 4 + 100, 120 + 4 + 100);
    await until(() => frameClicks === 1, 'the click inside the frame', 3000);
    await at('drag', 260, 150, { toX:300, toY:250 });
    assert.equal(frameClicks, 1);
    // A drag may not leave the embedded page it started in.
    await refused('tab_computer', { action:'drag', x:260, y:150, toX:10, toY:60 }, /./);
    await refused('tab_computer', { action:'left_click', x:480, y:160 }, /./);
  });
  await step('dialog', async () => {
    await visit('/dialog');
    await screenshot();
    const click = await success('tab_computer', { action:'left_click', x:120, y:80 });
    assert.equal(click.dialog, true);
    await refused('tab_read', {}, /dialog/i);
    const state = await success('tab_dialog', { action:'status' });
    assert.equal(state.open, true);
    assert.match(state.message, /Remove the draft list/);
    await success('tab_dialog', { action:'dismiss' });
    assert.equal(await until(async () => { const value = await task.read('answer'); return value !== 'none' && value; }, 'dialog answer'), 'false');
    await success('tab_read');
  });
  await step('masking', async () => {
    await visit('/mixed');
    const view = await screenshot();
    const scale = view.scale ?? 1;
    const spot = y => [Math.round(250 * scale), Math.round(y * scale)];
    const [city, tax] = await pixels(view.image, [spot(82), spot(182)]);
    assert.ok(near(city, [0, 204, 0]), 'An ordinary field should stay visible');
    assert.ok(!near(tax, [0, 204, 0]), 'A private field must be masked');
  });
  await step('protected', async () => {
    await visit('/secret');
    await refused('tab_screenshot', {}, /protected|sharing|unavailable/i);
    await refused('tab_computer', { action:'left_click', x:100, y:150 }, /./);
    await refused('tab_computer', { action:'type', text:'x' }, /./);
  });
  await step('hud', async () => {
    await visit('/board');
    await success('tab_read');
    const present = () => task.read('!!document.querySelector("[data-companion-hud]")');
    await until(present, 'the task display', 4000);
    assert.equal(await task.read('document.querySelector("[data-companion-hud]").shadowRoot'), null);
    if (shots && !minimized) {
      await devtools.send('Target.activateTarget', { targetId:task.targetId });
      await delay(700);
      const { data } = await task.send('Page.captureScreenshot', { format:'png' });
      await writeFile(join(shots, 'hud.png'), Buffer.from(data, 'base64'));
      await devtools.send('Target.activateTarget', { targetId:mine.targetId });
    }
  });
  await step('inspect', async () => {
    await visit('/board');
    await success('tab_read');
    await success('tab_debug', { action:'start' });
    await task.read('console.error("Fixture warning 7"); fetch("/missing").then(r => r.status)');
    const logs = await until(async () => {
      const text = JSON.stringify(await success('tab_console', { errors:true }));
      return text.includes('Fixture warning') && text;
    }, 'console record', 4000);
    assert.doesNotMatch(logs, /127\.0\.0\.1:\d+\/board\?/);
    assert.match(JSON.stringify(await success('tab_network')), /missing/);
    await success('tab_debug', { action:'stop' });
  });
  await step('gif', async () => {
    await visit('/board');
    await success('tab_read');
    await success('tab_gif', { action:'start' });
    await success('tab_scroll', { direction:'down' });
    await delay(1800);
    await success('tab_gif', { action:'stop' });
    const report = await success('tab_gif', { action:'export' });
    assert.equal(await hidden(), 'hidden');
    const name = await until(async () => (await readdir(join(scratch, 'Downloads')).catch(() => []))
      .find(file => file.endsWith('.gif')), 'the saved GIF', 6000);
    const bytes = await readFile(join(scratch, 'Downloads', name));
    assert.equal(bytes.subarray(0, 6).toString(), 'GIF89a');
    if (shots) await writeFile(join(shots, 'demo.gif'), bytes);
    return `${report.frames ?? '?'} frames, ${bytes.length} bytes`;
  });
  await step('script-off', async () => {
    await refused('tab_script', { code:'1+1' }, /Page scripts are off/);
  });
  await step('script-on', async () => {
    // Turn it on the way a person does, through the side panel's own message.
    const { targetId } = await devtools.send('Target.createTarget',
      { url:'chrome-extension://' + extensionId + '/panel.html', background:true });
    const panel = await devtools.page('/panel.html');
    await until(() => panel.read('document.readyState === "complete" && !!globalThis.chrome?.runtime?.sendMessage'), 'the side panel');
    assert.equal((await panel.read('chrome.runtime.sendMessage({action:"scripts",enabled:true})')).ok, true);
    await devtools.send('Target.closeTarget', { targetId });
    await success('tab_open', { url:origin + '/board' });
    await success('tab_read');
    const answer = JSON.stringify(await success('tab_script', { code:'const turn = await Promise.resolve(count); turn + 41' }));
    assert.match(answer, /41/);
  });
  await step('closing-view', async () => {
    await visit('/board');
    await screenshot();
    const before = await task.read('count');
    const acted = await success('tab_computer', { action:'left_click', x:340, y:361, screenshot:true });
    assert.ok(acted.image, 'The action should return a screenshot');
    const batch = await success('tab_batch', { actions:[{ op:'computer', action:'left_click', x:340, y:361 }], finalScreenshot:true });
    assert.ok(batch.image, 'The batch should end with a screenshot');
    assert.equal(await task.read('count'), before + 2);
  });
  await step('opened-tab', async () => {
    await visit('/opener');
    await screenshot();
    const { openedTabs } = await success('tab_computer', { action:'left_click', x:120, y:80 });
    assert.equal(openedTabs?.tabs.length, 1, JSON.stringify(openedTabs));
    const [made] = openedTabs.tabs;
    assert.equal(made.origin, origin);
    assert.doesNotMatch(JSON.stringify(openedTabs), /PRIVATE-TICKET|Example Street/);
    assert.match((await success('tab_text')).text, /Links page/, 'The task stays on its own tab');
    await success('tab_select', { tab:made.tab });
    assert.match((await success('tab_text')).text, /12 Example Street/);
    await refused('tab_close', {}, /Only a tab opened in this chat/);
    const { active } = made;
    // Again from a tab outside the Codex group, where only Chrome's own event names the page.
    await devtools.send('Target.createTarget', { url:origin + '/opener?plain', background:true });
    await devtools.send('Target.activateTarget', { targetId:mine.targetId });
    await devtools.page('/opener?plain');
    const plain = await until(async () => {
      const { tabs } = await success('tab_list', { origin });
      return tabs.find(item => item.title === 'Links' && !item.created && !item.selected);
    }, 'the ungrouped tab', 5000);
    await success('tab_select', { tab:plain.tab });
    await screenshot();
    const again = await success('tab_computer', { action:'left_click', x:120, y:80 });
    assert.equal(again.openedTabs?.tabs.length, 1, 'ungrouped: ' + JSON.stringify(again.openedTabs));
    await devtools.send('Target.activateTarget', { targetId:mine.targetId });
    return active ? 'The page brought its tab to the front' : 'The new tab stayed behind';
  });
  await step('stop', async () => {
    // Record the finish notice instead of showing it on this Mac.
    await extensionWorker.read('globalThis.notices=[]; chrome.notifications.create=options=>{notices.push(options.message);return Promise.resolve("")}; 1');
    await success('tab_open', { url:origin + '/lookup' });
    const front = await extensionWorker.read('chrome.windows.getLastFocused().then(win => win.focused)');
    const ended = await success('tab_stop', { closeTabs:true });
    if (!only) {
      assert.equal(ended.closedTabs, 1, JSON.stringify(ended));
      assert.ok(ended.openTabs >= 1);
      const urls = await extensionWorker.read('chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.url))');
      assert.ok(!urls.some(url => url.endsWith('/lookup')), 'The lookup page should close');
      assert.ok(urls.some(url => url.endsWith('/typing')), 'The user\'s tab stays');
      assert.ok(urls.some(url => url.includes('/map?')), 'A tab opened by a page stays');
      assert.ok(urls.some(url => url.endsWith('/opener')), 'A page that took a click stays');
    }
    assert.deepEqual(await extensionWorker.read('notices'), ['Your Chrome task has finished. The answer is in your chat.'], 'window in front: ' + front);
    await until(async () => !(await task.read('!!document.querySelector("[data-companion-hud],[data-companion-cursor]")')), 'cleanup', 4000);
    assert.notEqual((await success('tab_status')).state, 'paired');
  });
  await step('undisturbed', async () => {
    assert.deepEqual(await mine.read('[draft.value, stray.filter(row => row[0] !== "blur")]'), ['', []]);
  });
  const missing = only?.filter(name => !results.some(row => row.name === name)) ?? [];
  if (!results.length || missing.length)
    throw Error("No matching parity checks for " + (missing.join(", ") || "this selection"));
  const failed = results.filter(row => !row.ok);
  console.log(JSON.stringify({ chrome:(await devtools.send('Browser.getVersion')).product, minimized, passed:results.length - failed.length, failed:failed.length, tools:[...used].sort() }));
  process.exitCode = failed.length ? 1 : 0;
} finally {
  await client.close().catch(() => {});
  devtools?.close();
  if (chrome) {
    chrome.kill();
    await Promise.race([once(chrome, 'exit'), delay(4000)]);
  }
  server?.closeAllConnections();
  server?.close();
  await rm(scratch, { recursive:true, force:true, maxRetries:8, retryDelay:200 });
}
