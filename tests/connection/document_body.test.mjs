import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { chromium } from '../../spikes/connection/node_modules/playwright-core/index.mjs';
import { deliverDocument } from '../../spikes/connection/document_body.mjs';

test('real Chrome enforces the decoded document budget before rendering fixed, chunked and gzip bodies', async t => {
  const server = createServer((req, res) => {
    const [, mode, count] = req.url.split('/');
    const raw = Buffer.from('界'.repeat(85) + 'x'.repeat(Number(count) - 255));
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    if (mode === 'gzip') {
      res.setHeader('Content-Encoding','gzip');
      res.end(gzipSync(raw));
    } else if (mode === 'chunked') {
      res.write(raw.subarray(0,5));
      res.end(raw.subarray(5));
    } else res.end(raw);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const browser = await chromium.launch({channel:'chrome', headless:true, chromiumSandbox:true});
  t.after(() => browser.close());
  for (const mode of ['fixed','chunked','gzip']) {
    const page = await browser.newPage({javaScriptEnabled:false});
    const cdp = await page.context().newCDPSession(page);
    const rejections = [];
    cdp.on('Fetch.requestPaused', async event => {
      try { await deliverDocument(cdp, event, 256); }
      catch (error) {
        rejections.push(error.message);
        await cdp.send('Fetch.failRequest', {requestId:event.requestId, errorReason:'BlockedByClient'}).catch(() => {});
      }
    });
    await cdp.send('Fetch.enable', {patterns:[{resourceType:'Document', requestStage:'Response'}]});
    const url = 'http://127.0.0.1:' + server.address().port + '/' + mode;
    const response = await page.goto(url + '/256', {timeout:4000});
    assert.equal(response.headers()['content-security-policy'], "default-src 'none'");
    assert.equal(response.headers()['content-length'], '256');
    assert.equal(await page.locator('body').innerText(), '界'.repeat(85) + 'x');
    assert.equal(rejections.length, 0);
    await assert.rejects(page.goto(url + '/257', {timeout:4000}), /BLOCKED_BY_CLIENT|ERR_FAILED|ERR_ABORTED/);
    assert.match(rejections.shift(), /budget/);
    await page.close();
  }
});
