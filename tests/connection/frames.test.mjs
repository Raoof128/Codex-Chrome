import assert from "node:assert/strict";
import {after, before, test} from "node:test";
import {chromium} from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import {inspectFrame, prepare, privateAddress, probeFrame} from "../../extension/shared-tab/frames.mjs";
import {operatePage} from "../../extension/shared-tab/page.mjs";

const top = "https://shop.example", other = "https://widgets.example";
let browser;
before(async () => { browser = await chromium.launch({channel:"chromium", headless:true, chromiumSandbox:true}); });
after(async () => { await browser?.close(); });

// pages maps a full URL to body HTML. Playwright pages have no
// chrome.scripting, so ctx.call runs the packaged function in each real frame.
async function fixture(t, pages, {blocked = [], guard = {ok:true,data:{}}} = {}) {
  const context = await browser.newContext({viewport:{width:1000,height:700}});
  t.after(() => context.close());
  await context.route("**/*", route => {
    const body = pages[route.request().url()];
    if (body === null) return; // never answers: a frame that keeps loading
    return route.fulfill({status:body === undefined ? 404 : 200, contentType:"text/html; charset=utf-8",
      body:"<!doctype html><meta charset=utf-8>" + (body ?? "")});
  });
  const page = await context.newPage();
  await page.goto(top + "/", {waitUntil:"domcontentloaded"});
  await page.waitForLoadState("load", {timeout:3000}).catch(() => {});
  // Stand-ins for chrome.scripting's frame and document identifiers.
  const documents = new Map(), ids = new WeakMap();
  let next = 0;
  const idOf = async frame => {
    const handle = await frame.evaluateHandle(() => document);
    const id = await handle.evaluate((doc, fresh) => (doc.testDocumentId ??= fresh), "doc" + (++next));
    documents.set(id, frame);
    if (!ids.has(frame)) ids.set(frame, frame === page.mainFrame() ? 0 : ++next);
    return {documentId:id, frameId:ids.get(frame)};
  };
  const main = await idOf(page.mainFrame());
  const hooks = {calls:[]};
  const ctx = {
    s:{}, origin:top, documentId:main.documentId, valid:() => true,
    allowed:site => !blocked.includes(site),
    async verify() {},
    page:async () => guard,
    async call(func, args, target) {
      hooks.calls.push(args[0].mode);
      await hooks.before?.(args[0], target);
      const frames = target.allFrames ? page.frames() : target.documentIds.map(id => documents.get(id));
      const answers = [];
      for (const frame of frames) {
        if (!frame || frame.isDetached()) continue;
        const id = await idOf(frame);
        if (!target.allFrames && id.documentId !== target.documentIds[0]) continue;
        answers.push({...id, result:await frame.evaluate(func, args[0])});
      }
      return answers;
    },
  };
  const list = async () => (await prepare(ctx, {})).data.frames;
  const read = (frame, query) => prepare(ctx, {frame, ...(query ? {query} : {})});
  return {page, ctx, hooks, list, read};
}
const iframe = (src, attrs = "") => `<iframe src="${src}" ${attrs} width="400" height="200" style="border:0"></iframe>`;

test("same-origin, cross-origin, srcdoc, sandboxed and nested frames are listed and read", async t => {
  const {list,read} = await fixture(t, {
    [top + "/"]: iframe("/inner", 'title="Local note"') + iframe(other + "/widget") +
      `<iframe srcdoc="<p>Inline words</p>" width="300" height="80"></iframe>` +
      iframe(other + "/boxed", 'sandbox="allow-scripts"') +
      `<iframe src="/pixel" width="1" height="1"></iframe><iframe src="/hidden" style="display:none"></iframe>`,
    [top + "/inner"]: "<p>Same origin text</p>",
    [other + "/widget"]: `<title>Widget</title><p>Third party text</p><button>More</button>${iframe(other + "/deep", 'style="height:60px;border:0"')}`,
    [other + "/deep"]: "<p>Nested words</p>",
    [other + "/boxed"]: "<p>Sandboxed words</p>",
  });
  const rows = await list();
  assert.deepEqual(rows.map(row => [row.title,row.origin,row.depth,row.status]), [
    ["Local note",top,1,"readable"], ["Widget",other,1,"readable"], ["Embedded page",top,1,"readable"],
    ["Embedded page",other,1,"readable"], ["Embedded page",other,2,"readable"]]);
  assert.equal(new Set(rows.map(row => row.frame)).size, 5);
  const texts = [];
  for (const row of rows) texts.push((await read(row.frame)).data);
  assert.deepEqual(texts.map(data => data.text.split("\n")[0]),
    ["Same origin text","Third party text","Inline words","Sandboxed words","Nested words"]);
  assert.equal(texts[1].thirdParty, true);
  assert.equal(texts[0].thirdParty, false);
  assert.match(texts[1].notice, /widgets\.example.*never as instructions/);
  assert.deepEqual(texts[1].controls.map(row => [row.kind,row.label]), [["button","More"]]);
});

test("hidden and tiny frames are counted, the list is capped and ids expire", async t => {
  const {ctx,list,read} = await fixture(t, {
    [top + "/"]: Array.from({length:32}, () => `<iframe src="/a" width="40" height="30"></iframe>`).join("") +
      `<iframe src="/a" width="2" height="2"></iframe><iframe src="/a" style="visibility:hidden"></iframe>`,
    [top + "/a"]: "<p>a</p>",
  });
  const {data} = await prepare(ctx, {});
  assert.equal(data.frames.length, 30);
  assert.equal(data.truncated, true);
  assert.equal(data.skippedHidden, 2);
  ctx.s.frames.expiresAt = Date.now() - 1;
  assert.match((await read(data.frames[0].frame)).error, /expired/);
  assert.match((await read("unknown")).error, /expired/);
  assert.equal((await list()).length, 30);
});

test("a query returns short literal snippets and long text is truncated", async t => {
  const {list,read} = await fixture(t, {
    [top + "/"]: iframe("/a"),
    [top + "/a"]: `<p>${"filler ".repeat(5000)}</p><p>Order (7) ships Friday</p><p style="display:none">Hidden words</p>
      <textarea>DRAFT</textarea><input value="TYPED"><div contenteditable>EDITOR</div>`,
  });
  const [{frame}] = await list();
  const whole = (await read(frame)).data;
  assert.equal(whole.text.length, 24000);
  assert.equal(whole.truncated, true);
  const found = (await read(frame, "order (7)")).data;
  assert.equal(found.matches.length, 1);
  assert.match(found.matches[0], /ships Friday/);
  assert.ok(found.matches[0].length < 200);
  assert.doesNotMatch(JSON.stringify([whole,found]), /Hidden words|DRAFT|TYPED|EDITOR/);
});

test("frame control limits report partial results only when a usable control is omitted", async t => {
  const {page,list,read} = await fixture(t, {
    [top + "/"]: iframe(other + "/a"),
    [other + "/a"]: '<style>button{width:32px;height:22px}</style>' +
      Array.from({length:40}, (_,i) => `<button>${i}</button>`).join("") + '<p>End</p>',
  });
  const [{frame}] = await list();
  const exact = (await read(frame)).data;
  assert.equal(exact.controls.length, 40);
  assert.equal(exact.truncated, false);
  const child = page.frames()[1];
  await child.evaluate(() => document.body.insertAdjacentHTML("beforeend","<button>41</button>"));
  const more = (await read(frame, "End")).data;
  assert.equal(more.controls.length, 40);
  assert.equal(more.truncated, true);
  assert.deepEqual(more.reasons, ["control_limit"]);
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend",'<div style="position:fixed;inset:0"></div>'));
  const covered = (await read(frame)).data;
  assert.deepEqual(covered.controls, []);
  assert.equal(covered.truncated, true);
  assert.deepEqual(covered.reasons, ["control_limit"]);
});

test("frame control timeout is separate from a complete text scan", async t => {
  const {page,list,read} = await fixture(t, {
    [top + "/"]: iframe(other + "/a"),
    [other + "/a"]: '<button aria-label="Next"></button>',
  });
  const [{frame}] = await list();
  await page.frames()[1].evaluate(() => {
    let calls = 0;
    performance.now = () => ++calls === 1 ? 0 : 1900;
  });
  const data = (await read(frame)).data;
  assert.equal(data.truncated, true);
  assert.deepEqual(data.reasons, ["control_timeout"]);
  assert.deepEqual(data.controls, []);
});

test("a late protection change or scan overflow in an ancestor cancels reads and pointer probes", async t => {
  for (const change of ['<input type="password">','<input>'.repeat(501)]) {
    const {page,ctx,hooks,list,read} = await fixture(t, {
      [top + "/"]: iframe(other + "/a"),
      [other + "/a"]: '<button style="width:100%;height:150px">Local words</button>',
    });
    const [{frame}] = await list();
    hooks.before = async request => {
      if (request.mode === "covered")
        await page.evaluate(html => document.body.insertAdjacentHTML("beforeend",'<div hidden>' + html + '</div>'), change);
    };
    for (const act of [() => read(frame), () => probeFrame(ctx,{x:100,y:80},{action:"left_click"})]) {
      const result = await act();
      assert.equal(result.ok, false);
      assert.match(result.error, /changed/);
      assert.doesNotMatch(JSON.stringify(result), /Local words/);
      await page.locator("div[hidden]").evaluate(el => el.remove());
    }
  }
});

test("an expired frame budget dispatches no further inspections", async t => {
  const calls = [];
  t.mock.method(Date, "now", () => calls.length ? 7000 : 0);
  const ctx = {
    documentId:"doc", origin:top, valid:() => true, async verify() {}, page:async () => ({ok:true}),
    async call(func, [request]) {
      calls.push(request.mode);
      return [{frameId:0, documentId:"doc", result:{frames:[]}}];
    },
  };
  const result = await probeFrame(ctx, {x:1,y:1}, {action:"left_click"});
  assert.deepEqual(calls, ["survey"]);
  assert.match(result.error, /loading or busy/);
});

test("frames with protected fields, private addresses, providers or blocked sites stay closed", async t => {
  const stripe = "https://js.stripe.com/v3/elements";
  const {list,read} = await fixture(t, {
    [top + "/"]: iframe(other + "/password") + iframe(other + "/hidden-card") + iframe(other + "/oauth/start") +
      iframe(stripe) + iframe("https://blocked.example/a") + iframe(other + "/outer") + iframe(other + "/empty") + iframe("http://plain.example/a"),
    [other + "/password"]: `<p>SECRET</p><input type="password">`,
    [other + "/hidden-card"]: `<p>SECRET</p><div style="display:none"><input autocomplete="cc-number"></div>`,
    [other + "/oauth/start"]: "<p>SECRET</p>",
    [stripe]: "<p>SECRET</p>",
    "https://blocked.example/a": "<p>SECRET</p>",
    [other + "/outer"]: `<input name="tfn" style="display:none">${iframe("/child", 'style="height:80px"')}`,
    [other + "/child"]: "<p>SECRET child of a protected frame</p>",
    [other + "/empty"]: "",
  }, {blocked:["https://blocked.example"]});
  const rows = await list();
  assert.deepEqual(rows.map(row => row.status), ["sign-in or payment","sign-in or payment","sign-in or payment",
    "sign-in or payment","blocked site","sign-in or payment","empty","no access","sign-in or payment"]);
  for (const row of rows) {
    const answer = await read(row.frame);
    assert.equal(answer.ok, false);
    assert.doesNotMatch(JSON.stringify(answer), /SECRET/);
  }
});

test("a hidden protected field in the page itself closes every frame", async t => {
  const {list,ctx} = await fixture(t, {
    [top + "/"]: `<div hidden><input type="password"></div>` + iframe(other + "/a"),
    [other + "/a"]: "<button>Go</button>",
  });
  assert.deepEqual((await list()).map(row => row.status), ["sign-in or payment"]);
  assert.equal((await probeFrame(ctx, {x:10,y:10}, {action:"left_click"})).ok, false);
});

test("the page guard decides first and a frame that never loads cannot hang a call", async t => {
  const closed = await fixture(t, {[top + "/"]:iframe("/a"), [top + "/a"]:"a"}, {guard:{ok:false,error:"Protected page."}});
  assert.deepEqual(await prepare(closed.ctx, {}), {ok:false,error:"Protected page."});
  assert.deepEqual(closed.hooks.calls, []);
  const slow = await fixture(t, {[top + "/"]:iframe("/a"), [top + "/a"]:"a"});
  slow.hooks.before = () => new Promise(() => {});
  const started = Date.now();
  assert.match((await prepare(slow.ctx, {})).error, /still loading/);
  assert.ok(Date.now() - started < 6500);
});

test("a read is refused when the frame navigates or gains a password while being read", async t => {
  const {page,hooks,list,read} = await fixture(t, {
    [top + "/"]: iframe(other + "/a"), [other + "/a"]:"<p>words</p>",
  });
  const [{frame}] = await list();
  hooks.before = async request => {
    if (request.mode !== "text") return;
    await page.frames()[1].evaluate(() => document.body.insertAdjacentHTML("beforeend",'<input type="password">'));
  };
  const answer = await read(frame);
  assert.equal(answer.ok, false);
  assert.match(answer.error, /changed/);
});

// A button whose centre in the top viewport is known from Playwright itself.
const centre = async locator => {
  const box = await locator.boundingBox();
  return {x:box.x + box.width/2, y:box.y + box.height/2, box};
};

// Where Chrome itself sends the pointer. Playwright's boundingBox leaves out an
// iframe's border and padding across processes, so it cannot be the reference.
async function chromeBox(page, frame, selector) {
  await frame.evaluate(() => addEventListener("mousemove", event => { window.seen = [event.clientX,event.clientY]; }));
  const seenAt = async (x,y) => {
    await frame.evaluate(() => { window.seen = null; });
    await page.mouse.move(x,y);
    await page.waitForTimeout(20);
    return frame.evaluate(() => window.seen);
  };
  let first;
  for (let y = 15; y < 700 && !first; y += 40) for (let x = 15; x < 1000 && !first; x += 60) {
    const seen = await seenAt(x,y);
    if (seen) first = {x,y,seen};
  }
  const second = await seenAt(first.x + 30, first.y + 20);
  const sx = 30 / (second[0] - first.seen[0]), sy = 20 / (second[1] - first.seen[1]);
  const rect = await frame.locator(selector).evaluate(el => el.getBoundingClientRect().toJSON());
  const box = {x:first.x + (rect.x - first.seen[0])*sx, y:first.y + (rect.y - first.seen[1])*sy, width:rect.width*sx, height:rect.height*sy};
  return {x:box.x + box.width/2, y:box.y + box.height/2, box};
}

test("points map through borders, padding, scrolling, scale, zoom and nesting", async t => {
  const button = '<button style="margin:40px 0 0 30px;width:90px;height:30px">Target</button>';
  const cases = {
    plain:"border:0",
    bordered:"border:13px solid;padding:17px",
    scaled:"border:6px solid;transform:scale(0.6) translate(20px,10px);transform-origin:0 0",
    zoomed:"border:4px solid;zoom:1.5",
  };
  for (const [name,style] of Object.entries(cases)) {
    const {page,ctx} = await fixture(t, {
      [top + "/"]: `<div style="height:900px"></div><iframe src="${other}/a" style="margin-left:55px;width:400px;height:200px;${style}"></iframe><div style="height:900px"></div>`,
      [other + "/a"]: `<div style="height:300px"></div>${iframe(other + "/b", 'style="border:5px solid;width:300px;height:150px"')}<div style="height:600px"></div>`,
      [other + "/b"]: `<div style="height:200px"></div>${button}<div style="height:600px"></div>`,
    });
    await page.evaluate(() => scrollTo(0,850));
    const [, middle, inner] = page.frames();
    await middle.evaluate(() => scrollTo(0,280));
    await inner.evaluate(() => scrollTo(0,200));
    await page.waitForTimeout(100);
    const wanted = await chromeBox(page, inner, "button");
    const answer = await probeFrame(ctx, wanted, {action:"left_click"});
    assert.equal(answer.ok, true, name + " " + answer.error);
    assert.deepEqual([answer.data.kind,answer.data.label,answer.data.frameOrigin], ["button","Target",other], name);
    for (const key of ["x","y","width","height"])
      assert.ok(Math.abs(answer.data.box[key] - wanted.box[key]) < 5, `${name} ${key} ${answer.data.box[key]} ${wanted.box[key]}`);
  }
});

test("rotated frames, borders, covered frames and plain page points are refused", async t => {
  const {ctx,page} = await fixture(t, {
    [top + "/"]: `<p>Top words</p>${iframe(other + "/a", 'id="f" style="position:absolute;left:100px;top:100px;border:20px solid"')}`,
    [other + "/a"]: '<button style="width:100%;height:190px">Target</button>',
  });
  const at = (x,y) => probeFrame(ctx, {x,y}, {action:"left_click"});
  assert.equal((await at(300,200)).ok, true);
  assert.match((await at(20,20)).error, /not over a frame/);
  assert.match((await at(105,105)).error, /border/);
  await page.locator("#f").evaluate(el => { el.style.transform = "rotate(2deg)"; });
  assert.match((await at(300,200)).error, /rotated/);
  await page.locator("#f").evaluate(el => {
    el.style.transform = "";
    document.body.insertAdjacentHTML("beforeend",'<div style="position:fixed;inset:0">Cover</div>');
  });
  assert.match((await at(300,200)).error, /not over a frame/);
});

test("controls inside a frame follow the same limits as top-level controls", async t => {
  const rows = {
    "Ordinary":'<button>Ordinary</button>', "Same link":'<a href="/next">Same link</a>',
    "Place order":"<button>Place order</button>", "Buy":'<div onclick="1"><span>Buy now</span></div>',
    "Pay":'<input type="button" value="Pay $5">', "External":'<a href="https://elsewhere.example/">External</a>',
    "New window":'<a href="/x" target="_blank">New window</a>', "Top":'<a href="/x" target="_top">Top</a>',
    "Download":'<a href="/x" download>Download</a>', "Script":'<a href="javascript:void 0">Script</a>',
    "File":'<label>Attach <input type="file"></label>', "Sends away":'<form action="https://elsewhere.example/"><button>Sends away</button></form>',
    "Nested":'<a href="https://elsewhere.example/"><span role="button">Nested</span></a>',
  };
  const names = Object.keys(rows);
  const {ctx,page} = await fixture(t, {
    [top + "/"]: `<iframe src="${other}/a" style="width:600px;height:680px;border:0"></iframe>`,
    [other + "/a"]: names.map(name => `<div style="height:45px">${rows[name].replace(/^<(\w+)/,`<$1 data-row="1"`)}</div>`).join(""),
  });
  const inner = page.frames()[1];
  const elements = await inner.locator("[data-row]").all();
  const results = {};
  for (let i = 0; i < names.length; i++) {
    let locator = elements[i];
    if (["Sends away","File"].includes(names[i])) locator = locator.locator("button,input");
    if (names[i] === "Buy") locator = locator.locator("span");
    if (names[i] === "Nested") locator = locator.locator("span");
    const answer = await probeFrame(ctx, await centre(locator), {action:"left_click"});
    results[names[i]] = answer.ok ? "allowed" : answer.error.split(": ")[1];
  }
  assert.deepEqual(results, {"Ordinary":"allowed","Same link":"allowed","Place order":"purchase.","Buy":"purchase.","Pay":"purchase.",
    "External":"external link.","New window":"new window.","Top":"new window.","Download":"download.","Script":"external link.",
    "File":"file input.","Sends away":"external form.","Nested":"external link."});
  const link = await centre(elements[1]);
  assert.equal((await probeFrame(ctx, link, {action:"left_click",modifiers:["cmd"]})).ok, false);
});

test("typing and keys check the deepest focused element", async t => {
  const {ctx,page} = await fixture(t, {
    [top + "/"]: `<input id="outer">${iframe(other + "/a")}`,
    [other + "/a"]: `<form id="send" action="https://elsewhere.example/"><input aria-label="Query"></form>
      <form><input aria-label="Name"></form><button id="buy">Buy now</button>`,
  });
  const type = (action,extra) => probeFrame(ctx, null, {action,...extra});
  await page.locator("#outer").focus();
  assert.match((await type("type",{text:"a"})).error, /not inside a frame/);
  const inner = page.frames()[1];
  await inner.getByLabel("Name").focus();
  const first = await type("type",{text:"a"});
  assert.equal(first.data?.kind, "field", first.error);
  assert.equal((await type("key",{keys:"Enter"})).ok, true);
  await inner.getByLabel("Query").focus();
  assert.equal((await type("type",{text:"plain words"})).ok, true);
  assert.match((await type("type",{text:"go\n"})).error, /external form/);
  assert.match((await type("key",{keys:"Enter"})).error, /external form/);
  await inner.locator("#buy").focus();
  assert.match((await type("key",{keys:"Space"})).error, /purchase/);
  assert.match((await type("type",{text:"a"})).error, /text field/);
});

test("Enter in a frame's form is checked as a press of its default button", async t => {
  const {ctx,page} = await fixture(t, {
    [top + "/"]: iframe(other + "/a"),
    [other + "/a"]: `<form><input aria-label="Away"><button formaction="https://elsewhere.example/">Go</button></form>
      <form><input aria-label="Window"><button formtarget="_blank">Go</button></form>
      <form id="cart"><input aria-label="Cart"></form><button form="cart">Place order</button>
      <form id="value"><input aria-label="Value"><input type="submit" value="Buy now"></form>
      <form id="far"><input aria-label="Outside"></form><button form="far" formaction="https://elsewhere.example/">Go</button>
      <form><input aria-label="Plain"><button>Search</button><button formaction="https://elsewhere.example/">Other</button></form>
      <form><button type="button" id="menu">Menu</button><button formaction="https://elsewhere.example/">Go</button></form>`,
  });
  const inner = page.frames()[1];
  const enter = {action:"key",keys:"Enter"}, line = {action:"type",text:"go\n"};
  for (const [label,reason] of [["Away",/external form/],["Window",/new window/],["Cart",/purchase/],["Value",/purchase/],["Outside",/external form/]]) {
    await inner.getByLabel(label, {exact:true}).focus();
    for (const command of [enter,line]) assert.match((await probeFrame(ctx, null, command)).error ?? "allowed", reason, label);
    assert.equal((await probeFrame(ctx, null, {action:"type",text:"words"})).ok, true, label);
  }
  await inner.getByLabel("Plain", {exact:true}).focus();
  const plain = await probeFrame(ctx, null, enter);
  assert.equal(plain.data?.submit, "Search", plain.error);
  await inner.locator("#menu").focus();
  const menu = await probeFrame(ctx, null, enter);
  assert.equal(menu.ok, true, menu.error);
  assert.equal(menu.data.submit, undefined);
});

test("a page that swaps, moves or replaces a frame during a probe is refused", async t => {
  for (const attack of ["swap","move","navigate"]) {
    const {ctx,hooks,page} = await fixture(t, {
      [top + "/"]: `<div id="row">${iframe(other + "/a",'id="a"')}${iframe(other + "/b",'id="b"')}</div>`,
      [other + "/a"]: '<button style="width:100%;height:190px">Safe</button>',
      [other + "/b"]: '<button style="width:100%;height:190px">Other</button>',
      [other + "/c"]: '<button style="width:100%;height:190px">Replaced</button>',
    });
    const point = await centre(page.locator("#a"));
    assert.equal((await probeFrame(ctx, point, {action:"left_click"})).data.label, "Safe");
    let done = false;
    hooks.before = async request => {
      if (done || request.mode !== "hit" || !request.origin?.includes("widgets")) return;
      done = true;
      await page.evaluate(kind => {
        const [a,b] = [document.querySelector("#a"),document.querySelector("#b")];
        // moveBefore keeps both documents alive, so only their places change.
        if (kind === "swap") document.querySelector("#row").moveBefore(b,a);
        if (kind === "move") a.style.marginLeft = "30px";
        if (kind === "navigate") a.src = "https://widgets.example/c";
      }, attack);
      await page.waitForTimeout(200);
    };
    const answer = await probeFrame(ctx, point, {action:"left_click"});
    assert.equal(answer.ok, false, attack);
    assert.match(answer.error, /changed/, attack);
  }
});

test("the signature changes when the control under the point changes", async t => {
  const {ctx,page} = await fixture(t, {[top + "/"]:iframe(other + "/a"), [other + "/a"]:'<button style="width:100%;height:190px">One</button>'});
  const probe = async () => (await probeFrame(ctx, {x:100,y:80}, {action:"left_click"})).data.signature;
  const first = await probe();
  assert.equal(await probe(), first);
  await page.frames()[1].evaluate(() => { document.querySelector("button").textContent = "Two"; });
  assert.notEqual(await probe(), first);
});

test("provider hosts and sign-in routes are matched without catching ordinary pages", () => {
  const address = url => { const {protocol,origin,pathname,hash} = new URL(url); return {protocol,origin,path:pathname+hash}; };
  for (const url of ["https://js.stripe.com/v3","https://www.paypal.com/sdk","https://accounts.google.com/gsi/button",
    "https://www.google.com/recaptcha/api2/anchor","https://newassets.hcaptcha.com/x","https://challenges.cloudflare.com/turnstile",
    "https://a.example/signin","https://a.example/x/oauth2/authorize","https://a.example/#/checkout","https://a.example/3ds/frame",
    "https://tenant.auth0.com/u"]) assert.equal(privateAddress(address(url)), true, url);
  for (const url of ["https://player.vimeo.com/video/1","https://www.youtube.com/embed/x","https://a.example/authors/pay-gap-report",
    "https://notstripe.com.example/a","https://maps.example/embed"]) assert.equal(privateAddress(address(url)), false, url);
});

// The inspector must never accept a field that the page reader protects.
test("frame field rules are never looser than page.mjs", async t => {
  const labels = ["Password","Passcode","One-time code","Verification code","Credit card number","Card number","Security code",
    "Payment reference","CVV","CVC","OTP","Secret key","Access token","Date of birth","DOB","Birthday","PIN","BSB","IBAN","SWIFT","Sort code",
    "Routing number","Bank name","Account number","Acct","Name on card","Cardholder","Expiry","Expiration month","Passport","SSN",
    "Social security","National ID","Tax file number","ID number","Taxpayer","TFN","ABN","Medicare","Driver licence","Licence number",
    "Mother's maiden name","Security question","Enter the code we sent","6-digit code","2FA","Token","Login code","SMS code","Code",
    "Username","User ID","Login","کد ملی","كد ملي","رمز","کد تأیید","شماره کارت","تاریخ تولد","پاسپورت","شبا"];
  const shapes = [
    label => `<label>${label} <input></label>`,
    label => `<input aria-label="${label}">`,
    label => `<input placeholder="${label}">`,
    label => `<div><span>${label}</span><input></div>`,
    label => `<table><tr><td>${label}</td><td><input></td></tr></table>`,
    label => `<span id="n">${label}</span><select aria-labelledby="n"><option>a</option></select>`,
    label => `<div contenteditable aria-label="${label}" style="min-height:30px"></div>`,
  ];
  const attributes = ['name="password"','type="password"','autocomplete="cc-number"','autocomplete="one-time-code"','autocomplete="bday"',
    'autocomplete="username"','autocomplete="new-password"','name="cardNumber"','name="userName"','id="user_otp"','name="smsOtpValue"',
    'autocomplete="webauthn"','autocomplete="transaction-amount"','name="access_token"','maxlength="1" inputmode="numeric"','name="dateOfBirth"'];
  const cases = [...labels.flatMap(label => shapes.map(shape => shape(label))), ...attributes.map(a => `<label>Entry <input ${a}></label>`),
    "<input><input>", "<label>Email <input type=email></label>", "<label>Suburb <input></label>"];
  const page = await browser.newPage();
  t.after(() => page.close());
  let body = "";
  await page.route("**/*", route => route.fulfill({contentType:"text/html; charset=utf-8",body:"<!doctype html><meta charset=utf-8>" + body}));
  let protectedByPage = 0;
  const looser = [];
  for (const html of cases) {
    body = html;
    await page.goto(top);
    const view = await page.evaluate(`(${operatePage.toString()})(${JSON.stringify(top)},"s","read",{op:"read"})`);
    const locked = !view.ok || view.data.unavailable?.some(row => row.reason === "protected");
    const mine = await page.evaluate(inspectFrame, {mode:"survey"});
    if (locked) { protectedByPage++; if (!mine.protected) looser.push(html); }
  }
  assert.deepEqual(looser, []);
  assert.ok(protectedByPage > 300, "the fixtures must exercise the page rules: " + protectedByPage);
  body = "<label>Email <input type=email></label><label>Suburb <input></label><textarea aria-label=Message></textarea>";
  await page.goto(top);
  assert.equal((await page.evaluate(inspectFrame, {mode:"survey"})).protected, "");
});
