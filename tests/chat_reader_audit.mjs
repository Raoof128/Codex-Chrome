// Manual capability audit. Run with node tests/chat_reader_audit.mjs.
// A "gap" is an observed limitation, not an assertion that a live site uses this layout.
import assert from 'node:assert/strict';
import { chromium } from '../spikes/connection/node_modules/playwright-core/index.mjs';
import { operatePage } from '../extension/shared-tab/page.mjs';
import { moveViewport } from '../extension/shared-tab/scroll.mjs';

const origin = 'https://chat.example';
const sessionKey = 'synthetic';
const browser = await chromium.launch({channel:'chrome', headless:true, chromiumSandbox:true});
const observations = [];
function report(name, ok, details = {}) {
  observations.push({name, result:ok ? 'ok' : 'gap', ...details});
}

try {
  const page = await browser.newPage({viewport:{width:1200, height:800}, serviceWorkers:'block'});
  let markup;
  await page.route('**/*', route => route.request().url() === origin + '/'
    ? route.fulfill({contentType:'text/html', body:markup}) : route.abort());
  // Standalone functions are serialized by the real extension. This test only
  // exercises their DOM logic, not the Chrome permission or worker lifecycle.
  await page.addInitScript({content:'globalThis.auditRead = ' + operatePage.toString()});
  async function load(body) {
    markup = '<!doctype html><meta charset="utf-8"><style>body{margin:0}main,nav{height:100vh;overflow:auto}</style>' + body;
    await page.goto(origin);
  }
  const run = (phase, command = {}) => page.evaluate(args => window.auditRead(...args),
    [origin, sessionKey, phase, command]);
  async function read(query, phase = 'read') {
    const result = await run(phase, query ? {query} : {});
    assert.equal(result.ok, true, result.error);
    return result.data;
  }
  async function move(direction) {
    const result = await page.evaluate(moveViewport, {origin, sessionKey, command:{direction}});
    assert.equal(result.ok, true, result.error);
    return result.data;
  }
  async function assertOnscreen(selector) {
    const shown = await page.locator(selector).evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(el.getRootNode().elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
    assert.ok(shown, selector);
  }

  await load('<main role="log"><p>Hello world</p><p>سلام دنیا</p><div contenteditable>DraftMarker</div></main>');
  const basic = await read();
  assert.doesNotMatch(JSON.stringify(basic), /DraftMarker/);
  report('Plain English and Persian text, draft excluded', basic.text.includes('Hello world') && basic.text.includes('سلام دنیا'));

  const inbox = '<aside style="position:absolute;width:38%;height:100vh;overflow:auto">' +
    ('<div>' + 'Inbox preview '.repeat(10) + '</div>').repeat(44) + '</aside>';
  await load(inbox + '<main style="margin-left:40%" role="log"><p>ThreadMarker</p></main>');
  await assertOnscreen('main p');
  const full = await read();
  report('Visible thread after long inbox', full.text.includes('ThreadMarker'), {truncated:full.truncated, chars:full.text.length});
  report('Targeted query recovers thread', (await read('ThreadMarker')).text.includes('ThreadMarker'));

  await load('<main><p>Meet <b>near</b> station</p></main>');
  assert.match((await read()).text, /Meet near station/);
  report('Phrase across inline markup', (await read('Meet near station')).text.includes('station'));

  await load('<main><p>' + 'word '.repeat(125) + 'TailMarker</p></main>');
  await assertOnscreen('main p');
  const long = await read();
  report('Long bubble returns tail or signals omission', long.text.includes('TailMarker') || long.truncated,
    {chars:long.text.length, truncated:long.truncated});

  await load('<main><p>Meet on the footpath tomorrow</p></main>');
  report('Harmless word containing otp', (await read('footpath')).text.includes('footpath'));

  await load('<main role="log"><p>Meet <b>near</b> station</p><p>At noon</p></main>');
  const grouped = await read();
  await load('<main role="log"><p>Meet near station At noon</p></main>');
  const single = await read();
  report('Two message rows distinguishable from one', JSON.stringify(grouped) !== JSON.stringify(single));

  await load('<main><p>Here is the agenda</p><pre>AgendaMarker</pre></main>');
  await assertOnscreen('pre');
  report('Preformatted message body', (await read()).text.includes('AgendaMarker'));

  await load('<main><div id="component"></div></main>');
  await page.evaluate(() => document.querySelector('#component').attachShadow({mode:'open'}).innerHTML = '<p>ShadowMarker</p>');
  await assertOnscreen('#component p');
  report('Open shadow component', (await read()).text.includes('ShadowMarker'));

  await load('<main><iframe srcdoc="<p>FrameMarker</p>"></iframe></main>');
  assert.equal(await page.frameLocator('iframe').locator('p').innerText(), 'FrameMarker');
  assert.doesNotMatch((await read()).text, /FrameMarker/);
  report('Embedded document remains excluded', true);

  await load('<div>' + '<i></i>'.repeat(18010) + '</div><main><p>DeepMarker</p></main>');
  await assertOnscreen('main p');
  const deep = await read('DeepMarker');
  report('Targeted query after node budget', deep.text.includes('DeepMarker'), {truncated:deep.truncated});

  const rows = '<div style="height:80px;flex:none">Row</div>'.repeat(30);
  await load('<nav style="float:left;width:60%">' + rows + '</nav><main>' + rows + '</main>');
  await read();
  await move('down');
  const offsets = await page.evaluate(() => ({inbox:document.querySelector('nav').scrollTop, thread:document.querySelector('main').scrollTop}));
  report('Right-hand thread scroll', offsets.thread > 0 && offsets.inbox === 0, offsets);

  await load('<main style="display:flex;flex-direction:column-reverse">' + rows + '</main>');
  await read();
  const top = await move('top');
  const up = await move('up');
  report('Reverse layout reaches oldest row', top.y < 0 && top.atTop && top.y <= up.y,
    {topY:top.y, afterUp:up.y, atTopAfterUp:up.atTop});

  await load('<main style="height:100px"><div style="height:240px">First</div><p>ClippedMarker</p></main>' +
    '<div style="height:1500px">Outside</div>');
  await read();
  await move('top');
  const clipped = await page.locator('p').evaluate(el => el.getBoundingClientRect().top > el.parentElement.getBoundingClientRect().bottom);
  assert.ok(clipped);
  report('Viewport respects ancestor clipping', !(await read(undefined, 'viewport')).text.includes('ClippedMarker'));

  await load('<main role="log"><div style="height:1700px"></div><p id="row">Loading</p></main>');
  await read();
  await page.evaluate(() => document.querySelector('main').addEventListener('scroll', () => {
    setTimeout(() => { document.querySelector('#row').textContent = 'LoadedMarker'; }, 180);
  }, {once:true}));
  await move('bottom');
  await page.waitForTimeout(32); // worker.mjs delay before the scroll response
  const immediate = await read(undefined, 'viewport');
  await page.waitForFunction(() => document.querySelector('#row').textContent === 'LoadedMarker', null, {timeout:2000});
  await assertOnscreen('#row');
  report('Asynchronous rows ready at first viewport read', immediate.text.includes('LoadedMarker'));
  report('Fresh read after delayed row', (await read()).text.includes('LoadedMarker'));

  await load('<main><p>ThreadMarker</p><input type="password"></main>');
  const blocked = await run('read');
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /protected field/);
  report('Protected field blocks read', true);

  console.log(JSON.stringify({chrome:browser.version(), observations,
    gaps:observations.filter(x => x.result === 'gap').length, total:observations.length}, null, 2));
  if (process.argv.includes("--strict")) assert.deepEqual(observations.filter(x => x.result === "gap"), []);
} finally {
  await browser.close();
}
