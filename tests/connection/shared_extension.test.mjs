import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {after, before, test} from "node:test";
import {chromium} from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import {operatePage} from "../../extension/shared-tab/page.mjs";

const origin = "https://shop.example";
let browser;
before(async () => { browser = await chromium.launch({channel:"chrome", headless:true, chromiumSandbox:true}); });
after(async () => { await browser?.close(); });

async function fixture(t, html) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route("**/*", route => route.fulfill({contentType:"text/html",body:html}));
  await page.addInitScript({content:"globalThis.testOperation = " + operatePage.toString()});
  await page.goto(origin);
  const run = (phase, command = {}) => page.evaluate(args => window.testOperation(...args), [origin,"session",phase,command]);
  return {page,run, read:async () => (await run("read")).data};
}

test("manifest stays tab-scoped and has the native host's fixed extension ID", async () => {
  const manifest = JSON.parse(await readFile(new URL("../../extension/shared-tab/manifest.json",import.meta.url),"utf8"));
  assert.deepEqual(manifest.permissions.toSorted(), ["activeTab","alarms","nativeMessaging","scripting"]);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  const hash = createHash("sha256").update(Buffer.from(manifest.key,"base64")).digest("hex").slice(0,32);
  assert.equal([...hash].map(c => "abcdefghijklmnop"[parseInt(c,16)]).join(""), "napjlmnohemcckhlcdjamdppcpheajaa");
});

test("read projects bounded labels and text, excludes form contents, hidden nodes, other frames and sites", async t => {
  const {read} = await fixture(t,`<title>Guest basket</title><h1>Shopping</h1>
    <section hidden>HIDDEN_MARKER</section>
    <details><summary>Disclosures</summary>COLLAPSED_MARKER</details>
    <iframe srcdoc="<p>OTHER_FRAME</p>"></iframe>
    <a href="/products">Browse</a><a href="https://outside.invalid/">External</a><a href="https://[">Invalid link</a>
    <form><input type="search" aria-label="Find products" value="OLD_TYPED_VALUE"><button>Search</button></form>
    <textarea aria-label="Notes">PRIVATE_NOTES</textarea>
    <button>More <textarea>SECRET_IN_BUTTON_CAPTION</textarea></button>
    <div contenteditable>PRIVATE_COMPOSER</div>
    <button>Place your order</button>`);
  const snapshot = await read();
  assert.equal(snapshot.title,"Guest basket");
  for (const term of ["HIDDEN_MARKER","COLLAPSED_MARKER","OTHER_FRAME","OLD_TYPED_VALUE","PRIVATE_NOTES","PRIVATE_COMPOSER","SECRET_IN_BUTTON_CAPTION"]) {
    assert.ok(!JSON.stringify(snapshot).includes(term), term);
  }
  assert.ok(snapshot.controls.some(el => el.label === "Browse" && el.kind === "link"));
  assert.ok(snapshot.controls.some(el => el.label === "Find products" && el.kind === "field"));
  assert.ok(!snapshot.controls.some(el => ["External","Invalid link","Place your order"].includes(el.label)));
});

test("read-only preparation, covered or stale targets and a verified synthetic cart update", async t => {
  const {page,run,read} = await fixture(t,`<h1 id="productTitle">Crayons</h1>
    <select name="quantity" id="quantity"><option value="1">1</option><option value="2">2</option></select>
    <button id="cart" onclick="this.dataset.count=String(+(this.dataset.count || 0)+1)">Add to basket</button>
    <input aria-label="Product search" type="search">`);
  const command = async (op,label,text) => ({op,ref:(await read()).controls.find(el => el.label===label).ref,...(text ? {text} : {})});
  const first = await command("click","Add to basket");
  const proposal = await run("prepare",first);
  assert.equal(proposal.ok,true);
  assert.match(proposal.data.context,/Crayons.*Quantity 1/);
  assert.equal(await page.locator("#cart").getAttribute("data-count"),null);
  await page.locator("#quantity").selectOption("2");
  assert.equal((await run("apply",first)).ok,false);
  const second = await command("click","Add to basket");
  await page.locator("#productTitle").evaluate(el => el.textContent="Pens");
  assert.equal((await run("apply",second)).ok,false);

  const third = await command("click","Add to basket");
  await page.evaluate(() => {
    const overlay = document.createElement("div");
    overlay.id="cover";
    overlay.style.cssText="position:fixed;inset:0;z-index:9;background:white";
    document.body.append(overlay);
  });
  assert.match((await run("apply",third)).error,/covered/);
  await page.locator("#cover").evaluate(el => el.remove());
  const fourth = await command("click","Add to basket");
  assert.equal((await run("apply",fourth)).data.status,"dispatched");
  assert.equal(await page.locator("#cart").getAttribute("data-count"),"1");
  assert.equal((await run("apply",fourth)).ok,false);
  const fill = await command("fill","Product search","erasers");
  assert.equal((await run("apply",fill)).ok,true);
  assert.equal(await page.locator('input[type=search]').inputValue(),"erasers");
  assert.doesNotMatch(JSON.stringify(await read()),/erasers/);
});

test("protected fields and origins fail closed; rerender and read invalidate refs", async t => {
  const {page,run,read} = await fixture(t,'<h1>Shop</h1><button>Details</button>');
  const old = (await read()).controls[0].ref;
  const fresh = (await read()).controls[0].ref;
  assert.notEqual(old,fresh);
  assert.equal((await run("prepare",{op:"click",ref:old})).ok,false);
  await page.locator("button").evaluate(el => el.replaceWith(el.cloneNode(true)));
  assert.equal((await run("prepare",{op:"click",ref:fresh})).ok,false);
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend",'<input type="password" value="PRIVATE_PASSWORD">'));
  const protectedResult=await run("read");
  assert.equal(protectedResult.ok,false);
  assert.doesNotMatch(JSON.stringify(protectedResult),/PRIVATE_PASSWORD/);
  assert.equal(await page.evaluate(async () => (await window.testOperation("https://different.example","session","read")).ok),false);
});

test("UTF-8 observations are bounded and plain-link eligibility excludes stateful destinations", async t => {
  const {run,read} = await fixture(t, '<a href="/guides">Browse guides</a><a href="/cart/add">Add item</a><a href="/search?q=kit">Query</a>' +
    Array.from({length:240}, (_,i) => '<button>'+i+' '+('🟩'.repeat(100))+'</button>').join(""));
  const snapshot = await read();
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot)) <= 40 * 1024);
  assert.equal(snapshot.truncated,true);
  assert.equal(JSON.stringify(snapshot).isWellFormed(),true);
  // Another short read keeps the links within the output budget.
  const {run:shortRun,read:shortRead} = await fixture(t,'<a href="/guides">Browse guides</a><a href="/cart/add">Add item</a><a href="/search?q=kit">Query</a>');
  const links=(await shortRead()).controls;
  for (const link of links) {
    assert.equal((await shortRun("prepare",{op:"click",ref:link.ref})).data.autoLink, link.label === "Browse guides");
  }
});

test("a literal read query finds controls, product headings and page text beyond the default quotas", async t => {
  const {run,read} = await fixture(t,"<h1>Market</h1>" +
    Array.from({length:180}, (_,i) => '<article><h2>Example '+i+'</h2><button>Learn more</button><p>Shopping catalogue entry for product '+i+'</p></article>').join("") +
    '<article><h2>Cobalt [Kit]</h2><button>Choose item</button><p>One cobalt [kit] available</p></article>');
  const original = await read();
  assert.ok(!original.controls.some(el => el.context.includes("Cobalt")));
  const filtered = (await run("read",{query:"[Kit]"})).data;
  assert.equal(filtered.controls.length,1);
  assert.equal(filtered.controls[0].label,"Choose item");
  assert.match(filtered.text,/cobalt \[kit\] available/i);
  assert.equal((await run("prepare",{op:"click",ref:original.controls[0].ref})).ok,false);
});

test("scroll targets the central panel and replaces stale controls with the revealed viewport", async t => {
  const {moveViewport} = await import("../../extension/shared-tab/scroll.mjs");
  const {page,run,read} = await fixture(t, '<style>body{margin:0}main{height:100vh;overflow:auto}</style>' +
    '<main><button>Start here</button>' + '<p>Contents</p>'.repeat(600) + '<button>Final entry</button></main>');
  const move = (direction, sessionKey="session") => page.evaluate(moveViewport, {origin,sessionKey,command:{direction}});
  assert.equal((await move("bottom")).ok,false);
  const first = await read();
  assert.equal((await move("bottom","different")).ok,false);
  assert.equal((await move("other")).ok,false);
  const bottom = await move("bottom");
  assert.equal(bottom.data.target,"panel");
  assert.equal(bottom.data.atBottom,true);
  assert.equal((await run("prepare",{op:"click",ref:first.controls[0].ref})).ok,false);
  const view = (await run("viewport")).data;
  assert.doesNotMatch(view.text,/Start here/);
  assert.match(view.text,/Final entry/);
  assert.deepEqual(view.controls.map(c=>c.label),["Final entry"]);
  assert.equal((await move("top")).data.atTop,true);
  await page.locator("main").evaluate(el => {
    el.style.width = "45vw";
    el.style.margin = "auto";
    el.textContent = "Start here " + "wrapped text ".repeat(2000) + "Final paragraph";
  });
  await read();
  assert.ok((await move("bottom")).data.atBottom);
  const paragraph = (await run("viewport")).data.text;
  assert.doesNotMatch(paragraph,/Start here/);
  assert.match(paragraph,/Final paragraph/);
});

test("pane references stay scoped and expire on thread change, new discovery and navigation", async t => {
  const {page,run} = await fixture(t, '<nav>Outside</nav><main role="log" data-thread-id="one">' +
    '<article><span data-sender>Ada</span> <time>14:05</time> Good <b>morning</b></article>' +
    '<article>OK</article><article>OK</article><textarea>DraftMarker</textarea></main>');
  const regions = async () => (await run("read",{op:"regions"})).data.panes.find(p => p.role==="log").region;
  const messages = region => run("viewport",{op:"read_messages",region});
  const diagnostic = await run("read",{op:"diagnose"});
  assert.doesNotMatch(JSON.stringify(diagnostic), /Outside|Ada|DraftMarker/);
  const first = await regions();
  const view = (await messages(first)).data;
  assert.equal(view.messages.length,3);
  assert.equal(view.messages[0].sender,"Ada");
  assert.equal(view.messages[0].time,"14:05");
  assert.doesNotMatch(JSON.stringify(view),/Outside|DraftMarker/);
  assert.equal((await run("viewport",{region:first,op:"find",query:"Good morning"})).data.messages.length,1);
  const next = await regions();
  assert.equal((await messages(first)).ok,false);
  await page.locator("main").evaluate(el => el.dataset.threadId = "two");
  assert.equal((await messages(next)).ok,false);
  const final = await regions();
  await page.evaluate(() => history.pushState({},"","/elsewhere"));
  assert.equal((await messages(final)).ok,false);
});

test("pane reads respect protected fields and delayed rendering, even during a wait", async t => {
  const {page,run} = await fixture(t,'<main role="log" aria-busy="true"><p>Loading</p></main>');
  const region = (await run("read",{op:"regions"})).data.panes[0].region;
  const wait = () => run("viewport",{op:"wait",region,timeoutMs:400});
  assert.equal((await wait()).data.pending,true);
  await page.evaluate(() => setTimeout(() => {
    const pane = document.querySelector("main");
    pane.removeAttribute("aria-busy");
    pane.querySelector("p").textContent = "Fresh";
  },60));
  assert.equal((await wait()).data.messages[0].text,"Fresh");
  await page.evaluate(() => setTimeout(() => document.body.insertAdjacentHTML("beforeend",
    '<input type="password">'),70));
  assert.match((await wait()).error,/protected field/);
});

test("pane scroll targets a side column only and never follows a replaced node", async t => {
  const {moveViewport} = await import("../../extension/shared-tab/scroll.mjs");
  const {page,run} = await fixture(t,'<style>body{margin:0;display:flex}section{height:90vh;overflow:auto}</style>' +
    '<section style="width:70vw"><p style="height:200vh">Inbox</p></section>' +
    '<section style="width:30vw"><p style="height:200vh">Thread</p></section>');
  const {panes} = (await run("read",{op:"regions"})).data;
  const region = panes.find(p => p.box[0] > 0).region;
  const command = {region,op:"scroll_region",direction:"down"};
  const move = () => page.evaluate(moveViewport,{origin,sessionKey:"session",command});
  assert.ok((await move()).data.moved);
  const positions = await page.locator("section").evaluateAll(els => els.map(el => el.scrollTop));
  assert.ok(positions[0] === 0 && positions[1] > 0);
  await page.locator("section").last().evaluate(el => el.replaceWith(el.cloneNode(true)));
  assert.equal((await move()).ok,false);
});

test("fill supports 32k units, joining marks and multiline text, respecting the site's limits", async t => {
  const {page,run,read} = await fixture(t,'<textarea aria-label="Draft"></textarea><input aria-label="Short" maxlength="8">');
  const ref = async label => (await read()).controls.find(x => x.label===label).ref;
  const text = "می‌نویسم\nEnglish 👋".padEnd(32000,"界");
  const fill = {op:"fill",ref:await ref("Draft"),text};
  assert.equal((await run("prepare",fill)).ok,true);
  assert.equal((await run("apply",fill)).ok,true);
  assert.equal(await page.locator("textarea").inputValue(),text);
  assert.doesNotMatch(JSON.stringify(await read()),/English/);
  for (const invalid of [text+"x","bad\u202etext","bad\u0000text"]) {
    assert.equal((await run("prepare",{...fill,ref:await ref("Draft"),text:invalid})).ok,false);
  }
  const short = {op:"fill",ref:await ref("Short"),text:"12345678"};
  assert.match((await run("prepare",{...short,text:"a\nb"})).error,/single line/);
  assert.equal((await run("prepare",short)).ok,true);
  await page.locator("input").evaluate(el => el.maxLength=4);
  assert.match((await run("apply",short)).error,/limits/);
  assert.equal(await page.locator("input").inputValue(),"");
});
