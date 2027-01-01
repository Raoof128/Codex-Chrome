import { operatePage } from '../../extension/shared-tab/page.mjs';
import { moveViewport } from '../../extension/shared-tab/scroll.mjs';
import { scrollInput } from './scroll_input.mjs';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { publicURL, startPublicProxy } from './automatic_network.mjs';
import { HOME, demoURL, demoDocument } from './automatic_pages.mjs';
import { deliverDocument } from './document_body.mjs';

const PAGE_SIZE = 4000;
const REF_LIMIT = 100;
const DEFAULT_ERROR = 'Chrome could not load this page. Try a public HTTPS HTML page or reopen the browser.';
class ReaderError extends Error {}
function refuse(message) { throw new ReaderError(message); }

// Execute only the packaged renderer in an isolated world. Public sites keep
// JavaScript disabled. No page content, search terms or refs enter this world.
const cursorSource = readFile(new URL('../../extension/shared-tab/effects.js', import.meta.url), 'utf8').catch(() => '');
function showCursor(kind, box) {
  const rect = box && { left: box.x, top: box.y, width: box.width, height: box.height };
  const point = box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    : { x: innerWidth * .78, y: innerHeight * .55 };
  globalThis.__codexCompanionCursor.show('public', kind, point, null, rect);
}

function publicCursor(cdp, frameId) {
  let timer;
  return async (kind, element) => {
    try {
      const expression = await cursorSource;
      if (!expression) return;
      const box = element ? await element.boundingBox() : null;
      if (element && !box) return;
      const { executionContextId } = await cdp.send('Page.createIsolatedWorld', { frameId, worldName: 'CompanionCursor' });
      const context = { contextId: executionContextId, allowUnsafeEvalBlockedByCSP: false };
      await cdp.send('Runtime.evaluate', { ...context, expression });
      // Chrome also suppresses isolated-world timers in this profile. Scope
      // expiry to the document that rendered it, even if navigation wins.
      clearTimeout(timer);
      timer = setTimeout(() => cdp.send('Runtime.evaluate', { ...context,
        expression: 'globalThis.__codexCompanionCursor?.clear("public")' }).catch(() => {}), 1400).unref();
      await cdp.send('Runtime.callFunctionOn', { executionContextId, functionDeclaration: showCursor.toString(),
        arguments: [{ value: kind }, { value: box }] });
    } catch { /* Cosmetic failures must never cancel or replay a browser action. */ }
  };
}

function address(value) {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\x00-\x20\x7f\\]/.test(value)) refuse('Enter a public HTTPS URL of at most 2048 characters.');
  try {
    const candidate = new URL(value);
    const url = value.startsWith(HOME) && demoURL(candidate) ? candidate : publicURL(value);
    // Authentication and session-changing GET links can have observable side effects.
    const path = decodeURIComponent(url.pathname);
    if (/(?:^|[/._-])(?:log[-_]?out|sign[-_]?out|log[-_]?in|sign[-_]?in|oauth2?|authorize|checkout|delete|unsubscribe|remove|purchase|logout\.php)(?:$|[/._-])/i.test(path) || [...url.searchParams.keys()].some(k => /(?:^|[_-])(?:token|secret|password|session|auth|credential|api[_-]?key|access[_-]?key|delete|logout)(?:$|[_-])/i.test(k))) throw new Error();
    return url;
  } catch { refuse('Choose a public HTTPS reading page without credentials, account actions or private addresses.'); }
}

// This is a fixed browser-side projection. The caller cannot supply a selector,
// script, form name or destination. Hidden fields and entered values are excluded.
function projectPage({ wanted, viewport = false } = {}) {
  const intersects = r => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  // A single wrapped text node can span many screens. Locate line
  // boundaries with logarithmic work instead of returning its first page.
  function viewportText(node, limit) {
    const range = new Range();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (!intersects(rect)) return "";
    function boundary(past) {
      let lo = 0, hi = node.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        range.setStart(node, mid);
        range.setEnd(node, mid + 1);
        const r = range.getBoundingClientRect();
        if (past ? r.top < innerHeight : r.bottom <= 0) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }
    const start = rect.top < 0 ? boundary(false) : 0;
    const end = rect.bottom > innerHeight ? boundary(true) : node.length;
    return node.data.slice(start, Math.min(end, start + limit));
  }
  let matchedElement = null, matchCount = 0;
  function add(item, element) {
    items.push(item);
    if (wanted && JSON.stringify(item) === JSON.stringify(wanted)) { matchCount++; matchedElement = element; }
  }
  const items = [];
  let text = '', visited = 0;
  const root = document.body;
  const clipped = s => (s || '').replace(/\s+/g, ' ').trim().slice(0, 180);
  if (!root) return { title: '', text: '', items, truncated: false };
  // A field called "method" or "elements" masks the corresponding form property.
  // Consult the native accessors when projecting an ordinary GET search.
  const formValue = (form, key) => Reflect.get(HTMLFormElement.prototype, key, form);
  const attr = (el, name) => Element.prototype.getAttribute.call(el, name);
  const hidden = el => {
    if (attr(el, 'hidden') !== null || attr(el, 'aria-hidden') === 'true' || attr(el, 'inert') !== null ||
        attr(el, 'contenteditable') !== null || /^(textbox|searchbox)$/i.test(attr(el, 'role')) ||
        /^(HEAD|SCRIPT|STYLE|TEMPLATE|NOSCRIPT|SVG|IFRAME|OBJECT|EMBED|DIALOG|TEXTAREA|SELECT|VIDEO|AUDIO)$/.test(el.tagName)) return true;
    const style = getComputedStyle(el);
    return style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0';
  };
  function label(el) { return clipped(el.getAttribute('aria-label') || el.innerText?.slice(0, 400) || el.getAttribute('title')); }
  function* publicNodes() {
    let node = root.firstChild;
    while (node && visited < 10000 && text.length < 40000) {
      visited++;
      const element = node.nodeType === Node.ELEMENT_NODE;
      const parent = node.parentElement;
      const closed = parent?.tagName === 'DETAILS' && !parent.open;
      const visible = !(closed && parent.querySelector(':scope > summary') !== node) && (!element || !hidden(node));
      if (visible && (element || node.nodeType === Node.TEXT_NODE)) yield node;
      if (visible && node.firstChild) { node = node.firstChild; continue; }
      while (node !== root && !node.nextSibling) node = node.parentNode;
      node = node === root ? null : node.nextSibling;
    }
  }
  for (const node of publicNodes()) {
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (node.nodeType === Node.TEXT_NODE) {
      const chunk = (viewport ? viewportText(node, 40001) : node.textContent.slice(0, 40001)).replace(/\s+/g, ' ').trim();
      if (chunk) text += (text ? ' ' : '') + chunk;
    } else if (items.length < 160 && el.getClientRects().length && (!viewport || intersects(el.getBoundingClientRect()))) {
      if (el.tagName === 'A' && el.hasAttribute('href') && !el.hasAttribute('download') && !el.hasAttribute('ping')) {
        const name = label(el);
        if (name && el.href?.length <= 2048) add({ kind: 'link', label: name, url: el.href, sameWindow: !el.target || el.target === '_self' }, el);
      } else if (el.tagName === 'FORM' && formValue(el, 'method') === 'get' && attr(el, 'target') === null && !document.querySelector('base[target]')) {
        const elements = formValue(el, 'elements');
        if (elements.length > 12) continue;
        const fields = [...elements].filter(field => field.tagName !== 'FIELDSET');
        const input = fields.filter(f => f.tagName === 'INPUT' && ['text', 'search'].includes(f.type));
        if (input.length !== 1 || fields.some(f => f !== input[0] && !(['BUTTON', 'INPUT'].includes(f.tagName) && f.type === 'submit' && !f.hasAttribute('formaction') && !f.hasAttribute('formmethod')))) continue;
        const f = input[0];
        if (f.matches(':disabled') || f.readOnly || hidden(f) || !f.getClientRects().length || !/^(q|query|search|term|s|search_query)$/i.test(f.name)) continue;
        const name = clipped(attr(el, 'aria-label') || f.getAttribute('aria-label') || f.labels?.[0]?.innerText || f.placeholder || 'Search');
        const action = formValue(el, 'action');
        if (action.length <= 2048) add({ kind: 'search', label: name, url: action, field: f.name, role: attr(el, 'role'), searchType: f.type }, f);
      } else if (el.tagName === 'SUMMARY' && el.parentElement?.tagName === 'DETAILS' && !el.querySelector('a,button,input,select,textarea,[contenteditable]')) {
        const name = label(el);
        if (name) add({ kind: 'control', label: name, open: el.parentElement.open }, el);
      }
    }
  }
  if (wanted) return matchCount === 1 ? matchedElement : null;
  return { title: clipped(document.title), text: text.slice(0, 40000).replace(/[\uD800-\uDBFF]$/, ''), items, truncated: visited >= 10000 || text.length >= 40000 || items.length >= 160 };
}

const ASSETS = new Set(['stylesheet', 'image', 'font']);
const DEMO_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

function navigationURL(value) {
  const url = address(value);
  // Fragments identify a location within a fetched representation.
  url.hash = '';
  return url.href;
}

export class AutomaticBrowser {
  #browser; #page; #proxy; #navigation; #current; #cursor;
  #history = []; #viewport = false; #refs = new Map(); #epoch = 0; #retiring = Promise.resolve(); #busy = false;

  async #action(fn, signal) {
    if (this.#busy) refuse('Another browser action is in progress.');
    if (signal?.aborted) refuse('The browser action was cancelled.');
    // Closing our disposable browser interrupts pending Playwright operations.
    // Keep ownership through both the operation and cleanup, even on a late launch.
    const cancel = () => { void this.#retire(); };
    signal?.addEventListener('abort', cancel, { once: true });
    this.#busy = true;
    try {
      const result = await fn();
      signal?.throwIfAborted();
      return result;
    } catch (error) {
      if (signal?.aborted) refuse('The browser action was cancelled.');
      if (error instanceof ReaderError) throw error;
      throw new ReaderError(DEFAULT_ERROR);
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (signal?.aborted) await this.#retire();
      this.#busy = false;
    }
  }
  #require() {
    if (!this.#browser?.isConnected() || !this.#page || this.#page.isClosed()) refuse('The browser is closed. Use browser_open to start a new window.');
  }
  #retire() {
    const browser = this.#browser, proxy = this.#proxy;
    this.#browser = this.#page = this.#proxy = this.#navigation = this.#current = this.#cursor = undefined;
    this.#history = []; this.#refs.clear(); this.#epoch++;
    // Keep only completion, so repeated cancellations cannot retain a chain of cleanup results.
    const close = async resource => resource?.close();
    this.#retiring = Promise.allSettled([this.#retiring, close(browser), close(proxy)]).then(() => {});
    return this.#retiring;
  }
  async #route(route) {
    try {
      const req = route.request();
      const target = address(req.url());
      const main = this.#page?.mainFrame();
      if (!main || req.frame() !== main || !['GET', 'HEAD'].includes(req.method())) return await route.abort();
      if (req.resourceType() === 'document') {
        if (!req.isNavigationRequest() || !this.#navigation?.allowed.has(navigationURL(req.url()))) return await route.abort();
        if (demoURL(target)) return await route.fulfill({ contentType: 'text/html; charset=utf-8', body: demoDocument(target),
          headers: { 'Cache-Control': 'no-store', 'Content-Security-Policy': DEMO_CSP } });
      } else if (!ASSETS.has(req.resourceType()) || demoURL(target)) return await route.abort();
      await route.continue();
    } catch { await route.abort().catch(() => {}); }
  }
  async #responseGuard(context, page) {
    const cdp = await context.newCDPSession(page);
    const { frameTree } = await cdp.send('Page.getFrameTree');
    const frameId = frameTree.frame.id;
    // Playwright normally reports its pages as focused even in the background.
    try {
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      this.#cursor = publicCursor(cdp, frameId);
    } catch { /* Skip cues when Chrome cannot report real focus. */ }
    // Playwright routes see only the first request of an HTTP redirect chain.
    // Chromium pauses *each response* before following its Location header.
    cdp.on('Fetch.requestPaused', async event => {
      const { requestId, responseStatusCode: status, responseHeaders = [] } = event;
      const headers = new Map(responseHeaders.map(({ name, value }) => [name.toLowerCase(), value]));
      try {
        const source = address(event.request.url);
        const document = event.resourceType === 'Document';
        if (event.frameId !== frameId || !['GET', 'HEAD'].includes(event.request.method) ||
          (!document && !ASSETS.has(event.resourceType.toLowerCase())) ||
          (document && !this.#navigation?.allowed.has(navigationURL(source.href)))) throw new Error();
        if (status === 401 || status === 407 || headers.has('www-authenticate') || headers.has('content-disposition')) throw new Error();
        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = headers.get('location');
          if (!location) throw new Error();
          const destination = navigationURL(new URL(location, source).href);
          if (demoURL(new URL(destination))) throw new Error();
          if (document) {
            if (++this.#navigation.redirects > 5) throw new Error();
            this.#navigation.allowed.add(destination);
          }
        } else if (document) {
          const media = (headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          if (event.responseErrorReason || !['text/html', 'application/xhtml+xml', 'text/plain'].includes(media)) throw new Error();
          await deliverDocument(cdp, event);
          return;
        }
        await cdp.send('Fetch.continueRequest', { requestId });
      } catch { await cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {}); }
    });
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Response' }] });
  }
  async #start(signal) {
    await this.#retiring;
    try {
      signal?.throwIfAborted();
      const proxy = this.#proxy = await startPublicProxy();
      signal?.throwIfAborted();
      const browser = this.#browser = await chromium.launch({ channel: 'chrome', headless: false, chromiumSandbox: true,
        proxy: { server: proxy.server, username: proxy.username, password: proxy.password, bypass: '<-loopback>' }, timeout: 15000,
        args: ['--disable-extensions', '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-background-networking', '--disable-sync', '--disable-component-update'] });
      signal?.throwIfAborted();
      const retireIfOwned = () => { if (this.#browser === browser) void this.#retire(); };
      browser.once('disconnected', retireIfOwned);
      const context = await browser.newContext({ javaScriptEnabled: false, acceptDownloads: false, serviceWorkers: 'block',
        permissions: [], ignoreHTTPSErrors: false, bypassCSP: false, viewport: null });
      context.setDefaultTimeout(4000);
      await context.routeWebSocket('**/*', socket => socket.close());
      await context.route('**/*', route => this.#route(route));
      signal?.throwIfAborted();
      const page = this.#page = await context.newPage();
      signal?.throwIfAborted();
      context.on('page', extra => { if (extra !== page) void extra.close().catch(() => {}); });
      page.once('close', retireIfOwned);
      page.once('crash', retireIfOwned);
      page.on('download', download => void download.cancel().catch(() => {}));
      page.on('dialog', dialog => void dialog.dismiss().catch(() => {}));
      page.on('framenavigated', frame => {
        if (frame !== page.mainFrame() || this.#page !== page) return;
        this.#epoch++; this.#refs.clear();
        try {
          if (this.#navigation?.allowed.has(navigationURL(frame.url()))) return;
        } catch { /* The window left its permitted public document. */ }
        retireIfOwned();
      });
      await this.#responseGuard(context, page);
    } catch (error) { await this.#retire(); throw error; }
  }
  async #navigate(input, historyMode, activate) {
    this.#require();
    const target = address(input).href;
    const page = this.#page, previous = this.#current;
    const navigation = this.#navigation = { allowed: new Set([navigationURL(target)]), redirects: 0 };
    this.#refs.clear();
    try {
      if (activate) {
        const committed = page.waitForEvent('framenavigated', {
          predicate: frame => frame === page.mainFrame() && navigation.allowed.has(navigationURL(frame.url())),
          timeout: 15000,
        });
        await Promise.all([committed, activate()]);
        await page.waitForLoadState('domcontentloaded', { timeout: 15000 });
      } else {
        await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 15000 });
      }
      const final = address(page.url()).href;
      if (this.#page !== page || !navigation.allowed.has(navigationURL(final))) throw new Error();
      this.#current = final;
      this.#navigation = undefined;
      if (historyMode === 'back') this.#history.pop();
      else if (previous && previous !== final) {
        this.#history.push(previous);
        if (this.#history.length > 32) this.#history.shift();
      }
      return await this.#view(0);
    } catch (error) { await this.#retire(); throw error; }
  }
  async #projection(viewport = false) {
    this.#require();
    const page = this.#page, epoch = this.#epoch;
    if (!this.#current || page.url() !== this.#current) refuse('The page changed. Use browser_open to choose a reading page.');
    const snapshot = await page.evaluate(projectPage, { viewport });
    if (this.#page !== page || this.#epoch !== epoch || page.url() !== this.#current) refuse('The page changed. Read it again.');
    const candidates = [];
    for (const item of snapshot.items) {
      if (item.kind !== 'control') {
        let target;
        try { target = address(item.url); } catch { continue; }
        if (item.kind === 'search' && (target.origin !== new URL(this.#current).origin || target.search || target.hash ||
            (!/\/(?:search|find|s)(?:\/|$)/i.test(target.pathname) && item.role !== 'search' && item.searchType !== 'search'))) continue;
      }
      candidates.push(item);
    }
    return { ...snapshot, items: candidates };
  }
  async #view(offset, scroll) {
    if (!Number.isInteger(offset) || offset < 0 || offset > 9) refuse('Choose a page offset from 0 to 9.');
    this.#viewport = Boolean(scroll);
    const p = await this.#projection(this.#viewport);
    const counts = new Map();
    for (const item of p.items) { const key = JSON.stringify(item); counts.set(key, (counts.get(key) || 0) + 1); }
    const links = [], searches = [], controls = [];
    this.#refs.clear();
    for (const item of p.items) {
      if (this.#refs.size >= REF_LIMIT) break;
      if (counts.get(JSON.stringify(item)) !== 1) continue;
      const ref = randomUUID(); this.#refs.set(ref, item);
      ({ link: links, search: searches, control: controls }[item.kind]).push({ ref, label: item.label });
    }
    // Both adjacent views must agree which side owns a split surrogate pair.
    const boundary = index => /[\uDC00-\uDFFF]/.test(p.text[index] ?? '') ? index - 1 : index;
    const end = boundary(PAGE_SIZE * (offset + 1));
    return { ...(scroll ? { scroll } : {}), url: this.#current, title: p.title, text: p.text.slice(boundary(offset * PAGE_SIZE), end), links, searches, controls,
      truncated: p.truncated || p.items.length > REF_LIMIT || end < p.text.length, offset, nextOffset: !scroll && end < p.text.length ? offset + 1 : null, canGoBack: this.#history.length > 0 };
  }
  async #target(ref, kind) {
    this.#require();
    const item = this.#refs.get(ref);
    if (typeof ref !== 'string' || ref.length > REF_LIMIT || !item || item.kind !== kind) refuse('This page reference is unavailable. Read the page for fresh references.');
    const p = await this.#projection(this.#viewport);
    if (this.#refs.get(ref) !== item || p.items.filter(other => JSON.stringify(other) === JSON.stringify(item)).length !== 1) refuse('The target changed. Read the page for fresh references.');
    return item;
  }
  async #element(ref, item) {
    const handle = await this.#page.evaluateHandle(projectPage, { wanted: item, viewport: this.#viewport });
    if (!handle.asElement() || this.#refs.get(ref) !== item) {
      await handle.dispose();
      refuse('The target changed. Read the page for fresh references.');
    }
    return handle.asElement();
  }

  async open({ url = HOME } = {}, signal) {
    return this.#action(async () => {
      const target = address(url);
      if (!this.#browser?.isConnected() || this.#page?.isClosed()) {
        await this.#retire();
        await this.#start(signal);
      }
      return this.#navigate(target.href);
    }, signal);
  }
  async read({ extract, offset = 0, limit, query, snapshot } = {}, signal) {
    return this.#action(async () => {
      if (!extract) return this.#view(offset);
      this.#require();
      this.#refs.clear();
      const page = this.#page, epoch = this.#epoch, url = this.#current;
      if (!url || page.url() !== url) refuse('The page changed. Read it again.');
      const result = await page.evaluate(operatePage, [new URL(url).origin, null, 'read',
        {op:'text', scope:extract, offset, limit, query, snapshot}]);
      if (this.#page !== page || this.#epoch !== epoch || page.url() !== url)
        refuse('The page changed. Read it again.');
      if (!result.ok) refuse(result.error);
      return {url, ...result.data};
    }, signal);
  }
  async scroll(args, signal) {
    return this.#action(async () => {
      this.#require();
      if (!scrollInput.safeParse(args).success) refuse('Invalid scroll request.');
      const page = this.#page, epoch = this.#epoch;
      if (!this.#current || page.url() !== this.#current) refuse('The page changed. Read it again.');
      this.#refs.clear();
      const result = await page.evaluate(moveViewport, { sessionKey: null, command: args });
      if (!result.ok || this.#page !== page || this.#epoch !== epoch) refuse('The page changed. Read it again.');
      if (result.data.moved) {
        const direction = args.direction === 'top' ? 'up' : args.direction === 'bottom' ? 'down' : args.direction;
        await this.#cursor?.(direction);
      }
      return this.#view(0, result.data);
    }, signal);
  }
  async follow({ ref } = {}, signal) {
    return this.#action(async () => {
      const item = await this.#target(ref, 'link');
      const link = await this.#element(ref, item);
      try {
        await this.#cursor?.('click', link);
        if (!item.sameWindow || navigationURL(item.url) === navigationURL(this.#current)) return await this.#navigate(item.url);
        return await this.#navigate(item.url, undefined, () => link.click({ timeout: 3500 }));
      } finally { await link.dispose().catch(() => {}); }
    }, signal);
  }
  async click({ ref } = {}, signal) {
    return this.#action(async () => {
      const item = await this.#target(ref, 'control');
      const summary = await this.#element(ref, item);
      // Only non-interactive native disclosure text can be activated. Calling
      // the fixed DOM click on the actual summary prevents a nested hit target.
      try {
        await this.#cursor?.('click', summary);
        signal?.throwIfAborted();
        await summary.evaluate(el => el.click());
      } finally { await summary.dispose().catch(() => {}); }
      return this.#view(0);
    }, signal);
  }
  async search({ ref, query } = {}, signal) {
    return this.#action(async () => {
      if (typeof query !== 'string' || !query.trim() || query.length > 200 || /[\x00-\x1f\x7f]/.test(query)) refuse('Enter a search query of 1 to 200 printable characters.');
      const item = await this.#target(ref, 'search');
      const target = new URL(item.url);
      target.searchParams.set(item.field, query.trim());
      address(target.href);
      const input = await this.#element(ref, item);
      try {
        await this.#cursor?.('fill', input);
        signal?.throwIfAborted();
        await input.fill(query.trim(), { timeout: 3500 });
        // A native GET with no submitter includes only the reviewed search field.
        // Named submit buttons cannot add data or override the method/destination.
        return await this.#navigate(target.href, undefined, () => input.evaluate(el => HTMLFormElement.prototype.requestSubmit.call(el.form)));
      } finally { await input.dispose().catch(() => {}); }
    }, signal);
  }
  async back(_args, signal) {
    return this.#action(async () => {
      this.#require();
      if (!this.#history.length) refuse('There is no earlier page in this window.');
      return this.#navigate(this.#history.at(-1), 'back');
    }, signal);
  }
  async close() {
    // Cleanup must finish even if the request or host has already gone away.
    return this.#action(async () => {
      await this.#retire();
      return { closed: true };
    });
  }
}
