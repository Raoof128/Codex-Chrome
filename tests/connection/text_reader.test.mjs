import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from '../../spikes/connection/node_modules/playwright-core/index.mjs';
import { operatePage } from '../../extension/shared-tab/page.mjs';

const origin = 'https://reader.example';

test('loaded text in a disposable, offline Chrome document', async t => {
  const browser = await chromium.launch({channel:'chrome', headless:true, chromiumSandbox:true});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:900,height:600},serviceWorkers:'block'});
  let markup;
  await page.route('**/*', route => route.request().url() === origin + '/'
    ? route.fulfill({contentType:'text/html',body:markup}) : route.abort());
  const load = async body => {
    markup = '<!doctype html><meta charset="utf-8"><title>Outside title</title>' + body;
    await page.goto(origin);
  };
  const run = (command, key = 'test') => page.evaluate(operatePage,
    [origin,key,command.region ? 'viewport' : 'read',command]);
  const read = async (args = {}) => {
    const result = await run({op:'text',...args});
    assert.ok(result.ok, result.error);
    return result.data;
  };
  await t.test('one request reaches the bottom of 300 paragraphs without scrolling', async () => {
    const lines = Array.from({length:300}, (_,i) => 'Paragraph '+i+' contains sample text for the scrolling comparison.');
    await load('<nav>Links</nav><main>'+lines.map(line => '<p>'+line+'</p>').join('')+'</main><footer>After</footer>');
    const before = await page.evaluate(() => [scrollY,document.body.scrollHeight,innerHeight]);
    const result = await read({scope:'main'});
    assert.equal(result.text,lines.join('\n'));
    assert.equal(result.truncated,false);
    assert.equal(await page.evaluate(() => scrollY),before[0]);
    assert.ok(before[1] > 10*before[2]);
    t.diagnostic(JSON.stringify({units:result.totalUnits,height:before[1],viewport:before[2],calls:1,scrolls:0}));
  });
  await t.test('finds a literal across inline markup late in a very long paragraph', async () => {
    await load('<article><p>'+'intro '.repeat(24000)+'A+B [x] <b>سلام</b> world 🙂</p></article>');
    const result = await read({scope:'main',query:'a+b [x] سلام world'});
    assert.equal(result.matches,1);
    assert.match(result.text,/A\+B \[x\] سلام world 🙂/);
    assert.ok(result.text.length < 240);
    assert.equal((await read({query:'.*'})).matches,0);
    assert.ok((await read({offset:130000})).text.endsWith('world 🙂'));
  });
  await t.test('stable continuation preserves emoji, duplicate rows and exact boundaries', async () => {
    await load('<p>ABC🙂DEF</p><p>echo</p><p>echo</p>');
    const first = await read({limit:4});
    assert.equal(first.nextOffset,3);
    const next = {offset:first.nextOffset,snapshot:first.snapshot};
    assert.equal(first.text+(await read(next)).text,'ABC🙂DEF\necho\necho');
    assert.equal((await run({op:'text',...next},'different-session')).ok,false);
    assert.equal((await run({op:'text',offset:4})).ok,false);
    await page.locator('p').last().evaluate(el => el.textContent='changed');
    assert.equal((await run({op:'text',...next})).ok,false);
  });
  await t.test('omits hidden material, drafts, form values, embedded documents and sensitive blocks', async () => {
    await load('<main>Visible<br>second<p>password <b>Leak</b></p><p hidden>Leak</p><div aria-hidden="true">Leak</div>'+
      '<textarea>Leak</textarea><input value="Leak"><div contenteditable>Leak</div><div role="textbox">Leak</div>'+
      '<details><summary>Heading</summary>Leak</details><iframe srcdoc="Leak"></iframe><canvas>Leak</canvas>'+
      '<div style="height:0;overflow:hidden">Leak</div><span style="clip-path:inset(50%)">Leak</span>'+
      '<div style="opacity:0">Leak</div><div style="display:none">Leak</div><span style="-webkit-text-security:disc">Leak</span>'+
      '<script type="application/json">Leak</script><select><option>Leak</option></select></main>');
    const data = await read();
    assert.equal(data.text,'Visible\nsecond\nHeading');
    assert.ok(data.reasons.includes('filtered') && data.reasons.includes('non_text_content'));
    assert.doesNotMatch(JSON.stringify(data),/Leak/);
    await load('<div style="height:0;overflow:hidden"><main>Leak</main></div>');
    assert.equal((await read({scope:'main'})).text,'');
    await load('<main>private</main><input type=password>');
    assert.match((await run({op:'text',scope:'main'})).error,/protected/);
  });
  await t.test('reads only the granted pane, stays at its scroll position and rejects stale panes', async () => {
    await load('<aside>Private sidebar</aside><main role="log" style="height:120px;overflow:auto">'+
      '<p>First</p><div style="height:800px"></div><p>Last</p></main>');
    const region = (await run({op:'regions'})).data.panes.find(p => p.role === 'log').region;
    const result = await read({region});
    assert.equal(result.text,'First\nLast');
    assert.ok(result.reasons.includes('dynamic_list'));
    assert.doesNotMatch(JSON.stringify(result),/Private|Outside/);
    assert.equal(await page.locator('main').evaluate(el => el.scrollTop),0);
    assert.equal((await run({op:'text',region},'other')).ok,false);
    await page.locator('main').evaluate(el => el.setAttribute('data-thread-id','new'));
    assert.equal((await run({op:'text',region})).ok,false);
    await load('<main>First</main><main>Second</main>');
    assert.equal((await run({op:'text',scope:'main'})).ok,false);
  });
  await t.test('open shadow slots follow composed order and protected roots fail closed', async () => {
    await load('<main><div id="host"><b>Slotted</b></div></main>');
    await page.evaluate(() => document.getElementById('host').attachShadow({mode:'open'}).innerHTML =
      '<p>Before <slot>Fallback</slot> after</p>');
    assert.equal((await read()).text,'Before Slotted after');
    await page.evaluate(() => document.getElementById('host').shadowRoot.innerHTML = '<input type="password">');
    assert.match((await run({op:'text'})).error,/protected/);
  });
  await t.test('reports scan limits and a lazy list without triggering its scroll listener', async () => {
    await load('<main role="feed" aria-busy="true"><p>Mounted</p><div style="height:300vh"></div></main>'+
      '<script>onscroll=()=>document.body.append("Fetched")</script>');
    const result = await read();
    assert.equal(result.text,'Mounted');
    assert.ok(result.reasons.includes('dynamic_list') && result.reasons.includes('loading'));
    assert.equal(await page.evaluate(() => scrollY),0);
    await page.evaluate(() => scrollTo(0,innerHeight));
    await page.waitForFunction(() => document.body.innerText.includes('Fetched'));
    assert.match((await read()).text,/Fetched/);
    await load('<p>Start</p><p>'+'a'.repeat(500100)+'</p>');
    const partial = await read();
    assert.equal(partial.text,'Start');
    assert.ok(partial.truncated && partial.reasons.includes('scan_limit'));
  });
});
