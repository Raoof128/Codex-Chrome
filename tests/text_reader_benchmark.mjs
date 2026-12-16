// Run with node tests/text_reader_benchmark.mjs. This measures local DOM work
// and Playwright round trips, without MCP, model calls or worker wait timers.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { chromium } from '../spikes/connection/node_modules/playwright-core/index.mjs';
import { operatePage } from '../extension/shared-tab/page.mjs';
import { moveViewport } from '../extension/shared-tab/scroll.mjs';

const origin = 'https://reader.example';
const sessionKey = 'benchmark';
const lines = Array.from({length:300}, (_,i) =>
  'Paragraph '+i+' contains sample text for the scrolling comparison.');
const html = '<!doctype html><meta charset="utf-8"><nav>Links</nav><main>'+
  lines.map(line => '<p>'+line+'</p>').join('')+'</main><footer>After</footer>';
const browser = await chromium.launch({channel:'chrome', headless:true, chromiumSandbox:true});
try {
  const page = await browser.newPage({viewport:{width:900,height:600},serviceWorkers:'block'});
  await page.route('**/*', route => route.request().url() === origin + '/'
    ? route.fulfill({contentType:'text/html',body:html}) : route.abort());
  await page.goto(origin);
  const read = async (phase, command) => {
    const result = await page.evaluate(operatePage, [origin,sessionKey,phase,command]);
    assert.ok(result.ok, result.error);
    return result.data.text;
  };
  const timings = {extract:[],scroll:[]};
  let movements;
  for (let i = 0; i < 8; i++) {
    await page.evaluate(() => scrollTo(0,0));
    const start = performance.now();
    const text = await read('read',{op:'text',scope:'main'});
    const extracted = performance.now();
    assert.equal(text,lines.join('\n'));
    assert.equal(await page.evaluate(() => scrollY),0);

    const before = performance.now();
    const views = [await read('read',{op:'read'})];
    for (let step = 0; step < 50; step++) {
      const command = {op:'scroll',direction:'down'};
      const result = await page.evaluate(moveViewport,{origin,sessionKey,command});
      assert.ok(result.ok && result.data.moved);
      views.push(await read('viewport',command));
      if (result.data.atBottom) break;
    }
    const finished = performance.now();
    const combined = views.join('\n');
    assert.ok(lines.every(line => combined.includes(line)));
    movements = views.length - 1;
    if (i === 0) continue; // warm up both paths
    timings.extract.push(extracted-start);
    timings.scroll.push(finished-before);
  }
  const median = values => Number(values.sort((a,b) => a-b)[3].toFixed(2));
  console.log(JSON.stringify({
    browser:browser.version(), units:lines.join('\n').length,
    height:await page.evaluate(() => document.body.scrollHeight), viewport:600,
    runs:7, extract:{calls:1,scrolls:0,medianMs:median(timings.extract)},
    viewportWalk:{calls:movements+1,scrolls:movements,medianMs:median(timings.scroll)},
  }));
} finally {
  await browser.close();
}
