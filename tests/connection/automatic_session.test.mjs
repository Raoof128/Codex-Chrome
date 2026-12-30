import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from '../../spikes/connection/node_modules/playwright-core/index.mjs';
import { AutomaticBrowser } from '../../spikes/connection/automatic_session.mjs';

// Capture only the fresh browser launched by the instance under test. This lets
// us close its actual page as a user would, without touching another window.
function isolatedReader(t, { headless = false } = {}) {
  const launch = chromium.launch.bind(chromium);
  const reader = new AutomaticBrowser();
  const browsers = [];
  t.mock.method(chromium, 'launch', async options => {
    assert.equal(options.headless, false);
    assert.equal(options.channel, 'chrome');
    assert.equal(options.chromiumSandbox, true);
    assert.equal(options.proxy.bypass, '<-loopback>');
    assert.match(options.proxy.server, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(options.proxy.password.length >= 32);
    const browser = await launch({ ...options, headless });
    browsers.push(browser);
    return browser;
  });
  t.after(async () => { await reader.close(); });
  return { reader, browsers, page: () => browsers.at(-1).contexts()[0].pages()[0] };
}

const refFor = (list, label) => {
  const target = list.find(item => item.label === label);
  assert.ok(target, `Expected ${label}`);
  return target.ref;
};

test('public cursor is isolated, inert, focus-bound and expires with website JavaScript disabled', async t => {
  const { reader, page } = isolatedReader(t, { headless: true });
  await reader.open();
  await page().setContent(`<script>document.title="Website script ran"</script>
    <details><summary>Open</summary><p>Public text</p></details><main style="height:300vh">Article</main>
    <noscript><strong>Scripts disabled</strong></noscript>`);
  assert.equal(await page().locator('noscript strong').count(), 1);
  const view = await reader.read();
  const cursor = page().locator('html > div[data-companion-cursor]');
  assert.equal(await cursor.count(), 0);
  const clicked = await reader.click({ ref: refFor(view.controls, 'Open') });
  assert.match(clicked.text, /Public text/);
  assert.equal(await cursor.count(), 1);
  assert.deepEqual(await cursor.evaluate(el => [
    el.inert, el.getAttribute('aria-hidden'), getComputedStyle(el).pointerEvents,
    typeof globalThis.__codexCompanionCursor, document.title,
  ]), [true, 'true', 'none', 'undefined', '']);
  await page().evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal(await cursor.count(), 0);
  const moved = await reader.scroll({ direction: 'bottom' });
  assert.equal(moved.scroll.atBottom, true);
  assert.equal(await cursor.count(), 1);
  await cursor.waitFor({ state: 'detached', timeout: 3000 });
});

test('actual visible window, native disclosure, current refs, same-window link, GET search and back', async t => {
  const { reader, browsers } = isolatedReader(t);
  assert.deepEqual(await reader.close(), { closed: true });
  await assert.rejects(reader.read(), /closed/);
  const home = await reader.open();
  assert.equal(browsers.length, 1);
  assert.equal(home.url, 'https://companion.test/');
  assert.doesNotMatch(home.text, /Native disclosure/);
  const opened = await reader.click({ ref: refFor(home.controls, 'Browser controls') });
  assert.match(opened.text, /Native disclosure controls work in this window/);
  await assert.rejects(reader.follow({ ref: home.links[0].ref }), /fresh references/);
  const guide = await reader.follow({ ref: refFor(opened.links, 'Reading guide') });
  assert.equal(guide.title, 'Reading guide');
  const result = await reader.search({ ref: refFor(guide.searches, 'Search the library'), query: 'privacy' });
  assert.equal(result.url, 'https://companion.test/search?q=privacy');
  const privacy = await reader.follow({ ref: refFor(result.links, 'Privacy notes') });
  assert.match(privacy.text, /fresh disposable Chrome profile/);
  assert.equal((await reader.back()).url, result.url);
  const fresh = await reader.read();
  await assert.rejects(reader.search({ ref: fresh.searches[0].ref, query: '\nquery' }), /printable/);
  assert.deepEqual(await reader.close(), { closed: true });
  assert.equal(browsers[0].isConnected(), false);
});

test('manual page close releases its Chrome; an explicit later open creates a second window', async t => {
  const { reader, page, browsers } = isolatedReader(t);
  const initial = await reader.open();
  await page().close();
  await assert.rejects(reader.read(), /closed/);
  const fresh = await reader.open();
  assert.equal(browsers.length, 2);
  assert.equal(browsers[0].isConnected(), false);
  assert.equal(fresh.canGoBack, false);
  await assert.rejects(reader.follow({ ref: initial.links[0].ref }), /fresh references/);
});

test('page projection, native search successful controls, stale content and capped pagination', async t => {
  const { reader, page } = isolatedReader(t);
  await reader.open();
  await page().setContent(`<main><h1>Fixture</h1><div hidden>PrivateHiddenMarker</div><details>ClosedMarker<summary>Open</summary></details>
    <form method="get" action="/search"><fieldset><label>Library query <input type="search" name="q"></label><button name="submit">Find</button></fieldset></form>
    <form method="post" action="/search"><label>Write form <input type="search" name="q"></label></form>
    <form method="get" action="/search"><label>Hidden argument form <input type="search" name="q"></label><input type="hidden" name="flow" value="secret"></form>
    <a href="/guide">Reviewed guide</a><a href="http://localhost/">PrivateLink</a>
    <div>${'abcd '.repeat(8100)}</div></main>`);
  const view = await reader.read();
  assert.equal(view.text.length, 4000);
  assert.equal(view.nextOffset, 1);
  assert.doesNotMatch(view.text, /PrivateHiddenMarker|ClosedMarker/);
  assert.deepEqual(view.searches.map(item => item.label), ['Library query']);
  assert.deepEqual(view.links.map(item => item.label), ['Reviewed guide']);
  const last = await reader.read({ offset: 9 });
  assert.equal(last.truncated, true);
  assert.equal(last.nextOffset, null);
  assert.equal(last.text.length, 4000);
  await assert.rejects(reader.read({ offset: 10 }), /offset/);
  await page().getByRole('link', { name: 'Reviewed guide' }).evaluate(el => el.href = '/privacy');
  await assert.rejects(reader.follow({ ref: last.links[0].ref }), /target changed/);
  const result = await reader.search({ ref: last.searches[0].ref, query: 'privacy & books' });
  assert.equal(result.url, 'https://companion.test/search?q=privacy+%26+books');
});

test('invalid origins and credentials rejected before Chrome launches', async t => {
  const { reader, browsers } = isolatedReader(t);
  for (const url of ['http://example.com/', 'https://127.0.0.1/', 'file:///tmp/', 'https://u:p@example.com/', 'https://companion.test/not-a-fixture']) {
    await assert.rejects(reader.open({ url }), /public HTTPS/);
  }
  assert.equal(browsers.length, 0);
});

test('physical scroll returns the new viewport, fresh usable controls and boundaries', async t => {
  const { reader, page } = isolatedReader(t);
  const old = await reader.open();
  await page().setContent('<h1>Beginning</h1>' + '<p>Earlier section</p>'.repeat(410) +
    '<div style="width:300vw">Wide</div><a href="/privacy">End link</a>');
  for (const args of [{}, { direction:'bottom', pixels:3 }, { direction:'down', pixels:0 }])
    await assert.rejects(reader.scroll(args), /Invalid scroll/);
  const down = await reader.scroll({ direction:'down', pixels:150 });
  assert.equal(down.scroll.y, 150);
  await assert.rejects(reader.follow({ ref:old.links[0].ref }), /fresh references/);
  assert.equal((await reader.scroll({ direction:'up' })).scroll.atTop, true);
  assert.equal((await reader.scroll({ direction:'right', pixels:120 })).scroll.x, 120);
  assert.equal((await reader.scroll({ direction:'left' })).scroll.x, 0);
  assert.equal((await reader.scroll({ direction:'bottom' })).scroll.atBottom, true);
  const bottom = await reader.scroll({ direction:'down' });
  assert.equal(bottom.scroll.moved, false);
  assert.doesNotMatch(bottom.text, /Beginning/);
  assert.match(bottom.text, /End link/);
  assert.equal((await reader.follow({ ref:refFor(bottom.links, 'End link') })).title, 'Privacy notes');
});

test('ordinary browser reads tolerate named controls, omit drafts and keep emoji intact', async t => {
  const { reader, page } = isolatedReader(t);
  await reader.open();
  await page().setContent('<form><input name="method"><input name="elements"></form>' +
    '<div role="textbox">PrivateDraft</div><main>' + 'a'.repeat(3999) + '🙂end</main>');
  const first = await reader.read();
  const second = await reader.read({offset:first.nextOffset});
  assert.ok(first.text.isWellFormed() && second.text.isWellFormed());
  assert.equal(first.text + second.text, 'a'.repeat(3999) + '🙂end');
  assert.deepEqual(first.searches, []);
});
