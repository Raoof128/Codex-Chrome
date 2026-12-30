import assert from 'node:assert/strict';

// Watch both fixture documents throughout the run. End-state checks alone
// would miss a cursor that briefly appeared in the unrelated tab.
function observeCursor() {
  const state = {clicks: [], mounted: 0, lifetimes: []};
  let started;
  document.addEventListener('click', event => state.clicks.push(event.target.id), true);
  new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!node.matches?.('div[data-companion-cursor]')) continue;
        state.mounted++;
        started = performance.now();
      }
      for (const node of record.removedNodes) {
        if (node.matches?.('div[data-companion-cursor]')) state.lifetimes.push(performance.now() - started);
      }
    }
  }).observe(document.documentElement, {childList: true});
  window.cursorFixture = state;
}

// node tests/shared_tab_smoke.mjs --cursor
export async function checkCursor({origin, selected, sibling, success, until}) {
  await Promise.all([selected.evaluate(observeCursor), sibling.evaluate(observeCursor)]);
  const share = await success('tab_share', {userIntent: 'chrome_yolo'});
  assert.equal(share.reviewMode, 'yolo');
  assert.equal(share.origin, origin);
  const present = () => selected.evaluate(() => !!document.querySelector('html > div[data-companion-cursor]'));
  async function clickOnce(count) {
    await until(() => selected.evaluate(() => !document.hidden && document.hasFocus()), 'focused shop');
    const view = await success('tab_read');
    assert.equal(view.origin, origin);
    const add = view.controls.find(control => control.label === 'Add sketchbook to basket');
    assert.ok(add, 'Missing fixture basket button');
    assert.equal(await present(), false, 'Reading a tab must not show a cursor');
    await success('tab_click', {ref: add.ref});
    await until(present, 'cursor after a foreground click');
    assert.deepEqual(await selected.evaluate(() => {
      const host = document.querySelector('html > div[data-companion-cursor]');
      return [host.inert, getComputedStyle(host).pointerEvents, window.cursorFixture.mounted, window.cursorFixture.clicks];
    }), [true, 'none', count, Array(count).fill('add')]);
    await until(async () => (await selected.locator('#quantity').textContent()) === String(count), 'one basket update');
  }
  async function removed(count, reason) {
    await until(async () => !(await present()), 'cursor removed on ' + reason, 1000);
    const durations = await selected.evaluate(() => window.cursorFixture.lifetimes);
    assert.equal(durations.length, count);
    // A passive 1.4s expiry must not pass as an explicit dismissal.
    assert.ok(durations.at(-1) < 1200, 'Cursor lingered after ' + reason);
  }

  await clickOnce(1);
  await sibling.bringToFront();
  await removed(1, 'hide');
  // Playwright emulates visible documents even in background tabs. Verify the
  // actual switch in Chrome, after checking cleanup without another MCP call.
  const {tabs} = await success('tab_list', {origin});
  assert.ok(tabs.some(tab => tab.title === 'Fixture shop' && tab.selected && !tab.active));
  assert.ok(tabs.some(tab => tab.active && !tab.selected));
  await selected.bringToFront();
  await clickOnce(2);
  assert.equal((await success('tab_stop')).state, 'idle');
  await removed(2, 'stop');
  assert.deepEqual(await selected.evaluate(() => window.cursorFixture.clicks), ['add', 'add']);
  assert.deepEqual(await sibling.evaluate(() => window.cursorFixture), {clicks: [], mounted: 0, lifetimes: []});
}
