import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { Client } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { InMemoryTransport } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js';
import { chromium } from '../../spikes/connection/node_modules/playwright-core/index.mjs';
import { createBrowserServer } from '../../spikes/connection/automatic_browser.mjs';
import { AutomaticBrowser } from '../../spikes/connection/automatic_session.mjs';

test('a pre-cancelled public request cannot start Chrome', async t => {
  const launch = t.mock.method(chromium, 'launch', async () => assert.fail('Unexpected launch'));
  await assert.rejects(new AutomaticBrowser().open({}, AbortSignal.abort()), /cancelled/);
  assert.equal(launch.mock.callCount(), 0);
});

test('late launch keeps ownership through cancellation and retirement', { timeout: 5000 }, async t => {
  const started = Promise.withResolvers();
  const launch = Promise.withResolvers();
  const closing = Promise.withResolvers();
  const closed = Promise.withResolvers();
  let closes = 0, contexts = 0;
  t.mock.method(chromium, 'launch', () => {
    started.resolve();
    return launch.promise;
  });
  const reader = new AutomaticBrowser();
  const controller = new AbortController();
  const result = reader.open({}, controller.signal);
  await started.promise;
  controller.abort();
  await assert.rejects(reader.open(), /in progress/);
  launch.resolve({
    once() {},
    newContext() { contexts++; throw new Error('Cancelled launch continued'); },
    close() { closes++; closing.resolve(); return closed.promise; },
  });
  await closing.promise;
  await assert.rejects(reader.read(), /in progress/);
  closed.resolve();
  await assert.rejects(result, /cancelled/);
  assert.equal(contexts, 0);
  assert.equal(closes, 1);
  await assert.rejects(reader.read(), /closed/);
});

async function pendingNavigation(t, shutdown) {
  const navigating = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let closes = 0;
  const page = {
    once() {}, on() {}, isClosed: () => false,
    goto() { navigating.resolve(); return finish.promise; },
  };
  const context = {
    setDefaultTimeout() {}, routeWebSocket() {}, route() {}, on() {}, newPage: () => page,
    newCDPSession: () => ({ on() {}, send: () => ({ frameTree: { frame: { id: 'mock' } } }) }),
  };
  t.mock.method(chromium, 'launch', async () => ({
    once() {}, newContext: () => context, isConnected: () => true, close() { closes++; },
  }));
  const { server, requestStop } = createBrowserServer(() => assert.fail('Unexpected foreground launch'));
  const client = new Client({ name: 'public-cancellation', version: '1' });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    finish.resolve();
    await client.close();
    await server.close();
  });
  await server.connect(remote);
  await client.connect(local);
  const controller = new AbortController();
  const result = client.callTool({ name: 'browser_open', arguments: {} }, undefined, { signal: controller.signal });
  await navigating.promise;
  if (shutdown) {
    const settled = result.catch(() => {});
    requestStop();
    assert.equal(closes, 1);
    finish.reject(new Error('Host stopped'));
    await settled;
    assert.equal(closes, 1);
    return;
  }
  controller.abort();
  await assert.rejects(result);
  const read = async () => (await client.callTool({ name: 'browser_read', arguments: {} })).content[0].text;
  assert.match(await read(), /already running|is running/);
  assert.equal(closes, 1);
  finish.reject(new Error('Closed during navigation'));
  await nextTurn();
  assert.match(await read(), /browser is closed/);
  assert.equal(closes, 1);
}

test('MCP cancellation closes the owned browser and waits for the pending action', { timeout: 5000 },
  t => pendingNavigation(t, false));
test('server shutdown interrupts pending navigation and closes once', { timeout: 5000 },
  t => pendingNavigation(t, true));
