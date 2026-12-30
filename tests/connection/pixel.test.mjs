import assert from "node:assert/strict";
import {after, before, describe, test} from "node:test";
import {chromium} from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import {operatePage} from "../../extension/shared-tab/page.mjs";
import {parseChord, prepare, run} from "../../extension/shared-tab/pixel.mjs";

// A worker context that records every debugger command and cursor cue.
function fake({answers, onSend, dialog} = {}) {
  const sent = [], drawn = [], probes = [];
  const state = {valid:true, documentId:"doc1"};
  const link = {closed:false, dialog, async send(method, params) {
    sent.push({method, ...params});
    return onSend?.({method, params, sent, state, link});
  }};
  const queue = [...(answers ?? [])];
  const s = {link, get documentId() { return state.documentId; }};
  return {sent, drawn, probes, state, link, ctx:{
    s, documentId:"doc1", valid:() => state.valid && !link.closed,
    page:async (phase, command) => {
      assert.equal(phase, "probe");
      probes.push(command);
      return queue.length > 1 ? queue.shift() : queue[0] ??
        {ok:true, data:{kind:"canvas", label:"", external:false, signature:"a", box:[0,0,800,600], editable:true}};
    },
    link:async () => link,
    draw:async (...cue) => drawn.push(cue),
    async unobstructed(fn, options) {
      assert.deepEqual(options, {input:true});
      state.concealed = true;
      try { return await fn(); } finally { state.concealed = false; }
    },
  }};
}
const brief = sent => sent.map(event => [event.type ?? event.method, event.button ?? event.key, event.clickCount]
  .filter(value => value !== undefined).join(" "));
const command = (action, extra = {}) => ({id:"1", op:"pixel", action, ...extra});

test("clicks move first, then press and release with matching counts and held keys", async () => {
  for (const [action, button, count] of [["left_click","left",1],["right_click","right",1],["double_click","left",2],["triple_click","left",3]]) {
    const f = fake();
    const result = await run(f.ctx, command(action, {x:30, y:40, modifiers:["shift","cmd"]}));
    assert.equal(result.ok, true);
    assert.deepEqual(brief(f.sent), ["mouseMoved none",
      ...Array.from({length:count}, (_, i) => [`mousePressed ${button} ${i + 1}`, `mouseReleased ${button} ${i + 1}`]).flat()]);
    assert.ok(f.sent.every(event => event.x === 30 && event.y === 40 && event.modifiers === 12));
    assert.equal(f.sent[1].buttons, button === "right" ? 2 : 1);
    assert.equal(f.sent[2].buttons, 0);
    assert.deepEqual(result.data.action, action);
    assert.match(result.data.note, /screenshot/);
  }
});

test("hover, scroll and type send only what they need", async () => {
  const hover = fake();
  await run(hover.ctx, command("hover", {x:5, y:6}));
  assert.deepEqual(brief(hover.sent), ["mouseMoved none"]);
  const scroll = fake();
  await run(scroll.ctx, command("scroll", {x:5, y:6, direction:"up", amount:4}));
  assert.deepEqual(scroll.sent.map(e => [e.type, e.deltaX, e.deltaY]), [["mouseMoved", undefined, undefined], ["mouseWheel", 0, -400]]);
  assert.equal(scroll.drawn[0][0], "up");
  const typed = fake();
  const text = "Ünïcode 😀 سلام\nsecond line";
  const result = await run(typed.ctx, command("type", {text}));
  assert.deepEqual(typed.sent, [{method:"Input.insertText", text}]);
  assert.equal(result.data.x, undefined);
});

test("chords hold modifiers around one key and use macOS editing commands", async () => {
  const f = fake();
  assert.equal((await run(f.ctx, command("key", {keys:"cmd+shift+z"}))).ok, true);
  assert.deepEqual(f.sent.map(e => [e.type, e.key, e.modifiers]), [["rawKeyDown","Shift",8],["rawKeyDown","Meta",12],
    ["rawKeyDown","Z",12],["keyUp","Z",12],["keyUp","Meta",8],["keyUp","Shift",0]]);
  assert.deepEqual(f.sent[2].commands, ["redo"]);
  const all = fake();
  await run(all.ctx, command("key", {keys:"cmd+a"}));
  assert.deepEqual(all.sent[1].commands, ["selectAll"]);
  assert.equal(all.sent[1].text, undefined);
  assert.equal(all.sent[1].code, "KeyA");
});

test("plain keys carry their text and code, and repeat sends one pair each", async () => {
  const f = fake();
  await run(f.ctx, command("key", {keys:"ArrowDown", repeat:3}));
  assert.deepEqual(f.sent.map(e => [e.type, e.key, e.autoRepeat]), [["rawKeyDown","ArrowDown",false],["keyUp","ArrowDown",undefined],
    ["rawKeyDown","ArrowDown",true],["keyUp","ArrowDown",undefined],["rawKeyDown","ArrowDown",true],["keyUp","ArrowDown",undefined]]);
  const enter = fake();
  await run(enter.ctx, command("key", {keys:"Enter"}));
  assert.deepEqual([enter.sent[0].type, enter.sent[0].text, enter.sent[0].windowsVirtualKeyCode], ["keyDown","\r",13]);
  for (const [keys, code, vk, text] of [["7","Digit7",55,"7"],["shift+7","Digit7",55,"&"],["A","KeyA",65,"A"],
    ["?","Slash",191,"?"],["'","Quote",222,"'"],["F2","F2",113,""],["Space","Space",32," "]]) {
    const chord = parseChord(keys);
    assert.deepEqual([chord.code, chord.keyCode, chord.text], [code, vk, text], keys);
  }
});

test("browser shortcuts and paste are refused before the page is touched", async () => {
  for (const keys of ["cmd+w","cmd+t","cmd+q","cmd+l","cmd+n","cmd+r","cmd+s","cmd+p","cmd+f","cmd+h","cmd+m","cmd+,","cmd++","cmd+1",
    "cmd+shift+t","cmd+shift+n","cmd+shift+a","cmd+shift+Delete","cmd+shift+Backspace","cmd+alt+i","cmd+alt+ArrowLeft","cmd+ctrl+f",
    "cmd+[","cmd+Tab","ctrl+Tab","ctrl+shift+Tab","ctrl+w","ctrl+t","alt+Tab","alt+Home","F1","F5","F11","F12","cmd+F2","alt+F4"]) {
    const f = fake();
    const result = await prepare(f.ctx, command("key", {keys}));
    assert.equal(result.ok, false, keys);
    assert.match(result.error, /browser or system shortcut/, keys);
    assert.equal(f.probes.length, 0);
    assert.equal((await run(f.ctx, command("key", {keys}))).ok, false);
    assert.equal(f.sent.length, 0);
  }
  for (const keys of ["cmd+v","cmd+V","ctrl+v","cmd+shift+v","cmd+alt+shift+v"]) {
    const result = await prepare(fake().ctx, command("key", {keys}));
    assert.match(result.error, /Paste is off.*type/, keys);
  }
  for (const keys of ["cmd+a","cmd+c","cmd+x","cmd+z","cmd+b","cmd+i","cmd+k","cmd+Enter","cmd+ArrowLeft","alt+shift+ArrowRight","shift+Tab","ctrl+a","Escape"])
    assert.equal(parseChord(keys).error, undefined, keys);
  assert.match((await prepare(fake().ctx, command("key", {keys:"Enter", repeat:2}))).error, /once/);
});

test("history arrows are refused outside a text field", async () => {
  const answers = [{ok:true, data:{kind:"page", label:"", signature:"page", editable:false}}];
  for (const keys of ["cmd+ArrowLeft","alt+ArrowRight"])
    assert.match((await prepare(fake({answers}).ctx, command("key", {keys}))).error, /history/, keys);
  assert.equal((await prepare(fake({answers}).ctx, command("key", {keys:"ArrowLeft"}))).ok, true);
});

test("prepare describes the input for review and never sends anything", async () => {
  const answers = [{ok:true, data:{kind:"control", label:"Save", external:true, signature:"a", box:[1,2,3,4]}}];
  const f = fake({answers});
  assert.deepEqual(await prepare(f.ctx, command("left_click", {x:320, y:240})),
    {ok:true, data:{kind:"control", label:"Click at 320, 240 · Save", context:"This form submits to another site.", external:true}});
  const typed = await prepare(fake({answers}).ctx, command("type", {text:"hello\nthere"}));
  assert.equal(typed.data.context, "hello there · This form submits to another site.");
  // The toolbar shows the task's own site, so a frame's site must be named.
  const inFrame = fake({answers:[{ok:true, data:{kind:"button", label:"Pay", frameOrigin:"https://other.example", signature:"a", box:[1,2,3,4]}}]});
  assert.deepEqual((await prepare(inFrame.ctx, command("left_click", {x:320, y:240}))).data,
    {kind:"button", label:"Click at 320, 240 · Pay", context:"Inside an embedded page from https://other.example", external:false});
  assert.equal(f.sent.length, 0);
});

test("a refused probe or a page that moved sends nothing", async () => {
  const refused = fake({answers:[{ok:false, error:"That is a protected field."}]});
  assert.deepEqual(await run(refused.ctx, command("left_click", {x:1, y:1})), {ok:false, error:"That is a protected field."});
  const at = (signature, left) => ({ok:true, data:{kind:"control", label:"Go", signature, box:[left,0,50,20]}});
  for (const answers of [[at("a",0), at("a",40)], [at("a",0), at("b",0)]]) {
    const f = fake({answers});
    assert.match((await run(f.ctx, command("left_click", {x:1, y:1}))).error, /page moved/i);
    assert.equal(f.sent.length, 0);
  }
  // Changed between the review and the approved run.
  const reviewed = fake({answers:[at("a",0), at("a",60)]});
  const click = command("left_click", {x:1, y:1});
  assert.equal((await prepare(reviewed.ctx, click)).ok, true);
  assert.match((await run(reviewed.ctx, click)).error, /page moved/i);
  assert.equal(reviewed.sent.length, 0);
});

test("a failed second probe says nothing was sent", async () => {
  const f = fake();
  const page = f.ctx.page;
  f.ctx.page = async (...args) => {
    if (f.probes.length) throw Error("Read the shared tab again.");
    return page(...args);
  };
  assert.match((await run(f.ctx, command("left_click", {x:1, y:1}))).error, /before any input/);
  assert.equal(f.sent.length, 0);
});

test("a stop before the first event sends nothing", async () => {
  const f = fake();
  f.ctx.link = async () => { f.state.valid = false; return f.link; };
  assert.match((await run(f.ctx, command("left_click", {x:1, y:1}))).error, /before any input/);
  assert.equal(f.sent.length, 0);
});

test("a stop or pause between press and release still lets go and sends no more", async () => {
  const f = fake({onSend:({params, state}) => { if (params.type === "mousePressed") state.valid = false; }});
  const result = await run(f.ctx, command("double_click", {x:1, y:1}));
  assert.equal(result.ok, false);
  assert.match(result.error, /partway/);
  assert.deepEqual(brief(f.sent), ["mouseMoved none","mousePressed left 1","mouseReleased left 1"]);
  // A detached link cannot take the release, and nothing else is tried.
  const gone = fake({onSend:({params, link}) => {
    if (params.type === "mousePressed") { link.closed = true; throw Error("detached"); }
  }});
  assert.match((await run(gone.ctx, command("left_click", {x:1, y:1}))).error, /partway/);
  assert.deepEqual(brief(gone.sent), ["mouseMoved none","mousePressed left 1"]);
});

test("the target is checked again before every press, after the pointer arrives", async () => {
  const good = fake();
  const marks = [];
  const page = good.ctx.page;
  good.ctx.page = (phase, request) => { marks.push([request.action, good.sent.length, good.state.concealed]); return page(phase, request); };
  await run(good.ctx, command("triple_click", {x:1, y:1}));
  // Before the link, after it, then once the pointer has arrived and before each press.
  assert.deepEqual(marks.map(([, sent, concealed]) => [sent, Boolean(concealed)]), [[0,false],[0,true],[1,true],[3,true],[5,true]]);

  const at = (signature, left = 0) => ({ok:true, data:{kind:"control", label:"Go", signature, box:[left,0,50,20]}});
  for (const [answer, pattern] of [[at("b"), /page moved/i], [at("a",30), /page moved/i], [{ok:false, error:"That is a purchase control."}, /purchase/]]) {
    const first = fake({answers:[at("a"), at("a"), answer]});
    const result = await run(first.ctx, command("left_click", {x:1, y:1}));
    assert.match(result.error, pattern);
    assert.doesNotMatch(result.error, /unknown/);
    assert.deepEqual(brief(first.sent), ["mouseMoved none"]);
    const second = fake({answers:[at("a"), at("a"), at("a"), answer]});
    assert.match((await run(second.ctx, command("double_click", {x:1, y:1}))).error, /unknown/);
    assert.deepEqual(brief(second.sent), ["mouseMoved none","mousePressed left 1","mouseReleased left 1"]);
  }
  // A small hover effect around the same centre is not a move.
  const grown = fake({answers:[at("a"), at("a"), {ok:true, data:{signature:"a", box:[-2,-1,54,22]}}]});
  assert.equal((await run(grown.ctx, command("left_click", {x:1, y:1}))).ok, true);
});

test("a drag whose drop point changed goes home before letting go", async () => {
  const drag = {ok:true, data:{kind:"point", label:"", signature:"a", endSignature:"z", box:[0,0,20,20], endBox:[90,40,20,20]}};
  const at = (signature, box) => ({ok:true, data:{signature, box}});
  const pick = at("a",[0,0,20,20]);
  for (const drop of [at("q",[90,40,20,20]), {ok:false, error:"That is a purchase control."}]) {
    const f = fake({answers:[drag, drag, pick, drop]});
    const result = await run(f.ctx, command("drag", {x:10, y:10, toX:100, toY:50}));
    assert.equal(result.ok, false);
    assert.match(result.error, /unknown/);
    assert.deepEqual(f.sent.slice(-2).map(e => [e.type, e.x, e.y]), [["mouseMoved",10,10],["mouseReleased",10,10]]);
  }
  // The thing being dragged may itself be under the pointer at the drop.
  const followed = fake({answers:[drag, drag, pick, at("a",[90,40,20,20])]});
  assert.equal((await run(followed.ctx, command("drag", {x:10, y:10, toX:100, toY:50}))).ok, true);
  assert.equal(followed.sent.at(-1).x, 100);
});

test("a drag interpolates, and goes home if a move fails", async () => {
  const good = fake();
  await run(good.ctx, command("drag", {x:0, y:0, toX:100, toY:50}));
  assert.equal(good.sent.length, 13);
  assert.deepEqual([good.sent.at(-1).type, good.sent.at(-1).x, good.sent.at(-1).y], ["mouseReleased",100,50]);
  assert.deepEqual(good.drawn[0].slice(0,3), ["drag",{x:0,y:0},{x:100,y:50}]);
  let moves = 0;
  const bad = fake({onSend:({params}) => {
    if (params.type === "mouseMoved" && params.buttons === 1 && ++moves === 4) throw Error("boom");
  }});
  const result = await run(bad.ctx, command("drag", {x:0, y:0, toX:100, toY:50}));
  assert.match(result.error, /partway/);
  assert.deepEqual([bad.sent.at(-1).type, bad.sent.at(-1).x, bad.sent.at(-1).y], ["mouseReleased",0,0]);
});

test("a failed key releases every held modifier", async () => {
  const f = fake({onSend:({params}) => { if (params.key === "a" && params.type === "rawKeyDown") throw Error("boom"); }});
  assert.match((await run(f.ctx, command("key", {keys:"cmd+a"}))).error, /partway/);
  assert.deepEqual(f.sent.slice(-2).map(e => [e.type, e.key]), [["keyUp","a"],["keyUp","Meta"]]);
});

test("a dialog ends the input at once and is reported", async () => {
  const f = fake({onSend:({params}) => params.type === "mousePressed" ? {dialog:true} : undefined});
  const result = await run(f.ctx, command("triple_click", {x:2, y:3}));
  assert.equal(result.ok, true);
  assert.equal(result.data.dialog, true);
  assert.match(result.data.note, /tab_dialog/);
  assert.deepEqual(brief(f.sent), ["mouseMoved none","mousePressed left 1"]);
  const open = fake({dialog:{type:"alert"}});
  for (const call of [prepare, run]) assert.match((await call(open.ctx, command("left_click", {x:1, y:1}))).error, /tab_dialog/);
  assert.equal(open.probes.length, 0);
});

test("a dialog opened by hover or between events stops the gesture without waiting", async () => {
  const hovered = fake({onSend:({params, link}) => { if (params.type === "mouseMoved") link.dialog = {type:"alert"}; }});
  const first = await run(hovered.ctx, command("left_click", {x:1, y:1}));
  assert.equal(first.data.dialog, true);
  assert.deepEqual(brief(hovered.sent), ["mouseMoved none"]);
  const refused = fake({onSend:({params, link}) => {
    if (params.type === "mouseReleased") { link.dialog = {type:"confirm"}; throw Error("A dialog is open."); }
  }});
  const second = await run(refused.ctx, command("double_click", {x:1, y:1}));
  assert.equal(second.data.dialog, true);
  assert.equal(refused.sent.length, 3);
});

test("a navigation is reported, and an embedded page that cannot be checked is refused", async () => {
  const f = fake({onSend:({params, state}) => { if (params.type === "mouseReleased") state.documentId = null; }});
  assert.equal((await run(f.ctx, command("left_click", {x:1, y:1}))).data.navigated, true);
  const framed = fake({answers:[{ok:true, data:{frame:true}}]});
  framed.ctx.verify = async () => {};
  framed.ctx.call = async () => { throw Error("No such frame"); };
  const result = await prepare(framed.ctx, command("left_click", {x:1, y:1}));
  assert.equal(result.ok, false);
  assert.match(result.error, /frame/i);
  assert.equal(framed.sent.length, 0);
});

describe("in Chrome", () => {
  const origin = "https://forms.example";
  let browser;
  before(async () => { browser = await chromium.launch({channel:"chromium", headless:true, chromiumSandbox:true}); });
  after(async () => { await browser?.close(); });

  async function fixture(t, html) {
    const page = await browser.newPage({viewport:{width:900, height:700}});
    t.after(() => page.close());
    await page.route("**/*", route => route.fulfill({contentType:"text/html; charset=utf-8",
      body:"<!doctype html><style>body{font:14px sans-serif}div,p{margin:6px}</style>" + html}));
    await page.addInitScript({content:"globalThis.testOperation = " + operatePage.toString()});
    await page.goto(origin);
    const op = (phase, request) => page.evaluate(args => window.testOperation(...args), [origin,"session",phase,request]);
    await op("read", {op:"read"});
    const middle = async selector => {
      const box = await page.locator(selector).boundingBox();
      return {x:Math.round(box.x + box.width / 2), y:Math.round(box.y + box.height / 2)};
    };
    const probe = async (action, extra = {}) => op("probe", {op:"pixel", action, ...extra});
    const click = async (selector, extra = {}) => probe("left_click", {...await middle(selector), ...extra});
    return {page, probe, click, middle, op};
  }
  const refused = (result, pattern, name) => {
    assert.equal(result.ok, false, name + " " + JSON.stringify(result.data));
    assert.match(result.error, pattern, name);
  };

  test("controls that Codex leaves to the user are refused", async t => {
    const {page, click, probe} = await fixture(t, `
      <p><label>Date of birth <input id=dob></label></p><p><label for=tax id=taxlabel>Tax file number</label><input id=tax></p>
      <p><button id=buy>Buy now</button> <button id=icon aria-label="Place order" style="width:30px;height:20px"></button>
        <span id=fake style="cursor:pointer;display:inline-block">Pay now</span> <span role=button id=role>Complete purchase</span></p>
      <p><input type=file id=file> <label id=pick style="display:inline-block">Attach<input type=file hidden></label></p>
      <p><a id=get href="/a.pdf" download>Report</a> <a id=out href="https://other.example/">Partner</a>
        <a id=mail href="mailto:a@b.example">Email</a> <a id=blank href="/x" target=_blank>Help</a>
        <a id=bare href="https://other.example/"><img alt="" style="width:20px;height:20px;background:red"></a>
        <a id=nested href="https://other.example/"><span><b>Deep</b></span></a></p>
      <form action="https://pay.example/send"><button id=send>Continue</button><button id=iconsend style="width:25px;height:18px"></button></form>
      <form action="/ok"><button id=override formaction="https://pay.example/x">Go</button></form>
      <p><select id=sel><option>One</option></select></p>`);
    for (const [selector, pattern] of [["#dob",/protected/],["#tax",/protected/],["#taxlabel",/protected/],["#buy",/purchase/],["#icon",/purchase/],
      ["#fake",/purchase/],["#role",/purchase/],["#file",/tab_upload/],["#pick",/tab_upload/],["#get",/tab_download/],["#out",/leaves this site/],
      ["#mail",/leaves this site/],["#blank",/new tab/],["#bare",/leaves this site/],["#nested b",/leaves this site/],["#send",/another site/],
      ["#iconsend",/another site/],["#override",/another site/],["#sel",/tab_select_option/]])
      refused(await click(selector), pattern, selector);
    const buy = await page.locator("#buy").boundingBox();
    for (const action of ["right_click","double_click","triple_click"])
      refused(await probe(action, {x:Math.round(buy.x + 5), y:Math.round(buy.y + 5)}), /purchase/, action);
    assert.equal((await click("#buy").then(result => result.error)).includes("Buy now"), false);
  });

  test("ordinary controls, plain boxes and canvases are allowed and described", async t => {
    const {click, probe, middle} = await fixture(t, `
      <canvas id=board width=300 height=120 style="border:1px solid"></canvas>
      <div id=widget style="width:200px">Open the menu</div>
      <p><a id=local href="/next">Next page</a> <a id=script href="javascript:void(0)">Toggle</a> <button id=save>Save draft</button>
        <button id=dead disabled>Waiting</button></p>
      <p><label>Notes <input id=notes value="private-value"></label></p>
      <form action="https://pay.example/send"><label>City <input id=city></label></form>`);
    for (const [selector, kind, label] of [["#board","canvas",""],["#widget","point","Open the menu"],["#local","link","Next page"],
      ["#script","link","Toggle"],["#save","control","Save draft"],["#dead","control","Waiting"],["#notes","field","Notes"]]) {
      const result = await click(selector);
      assert.equal(result.ok, true, selector + " " + result.error);
      assert.deepEqual([result.data.kind, result.data.label, result.data.external], [kind, label, false], selector);
      assert.doesNotMatch(JSON.stringify(result.data), /private-value/);
    }
    assert.equal((await click("#city")).data.external, true);
    refused(await click("#local", {modifiers:["cmd"]}), /new tab/, "cmd click");
    for (const point of [{x:900, y:10},{x:10, y:700}]) refused(await probe("left_click", point), /outside/, "edge");
    assert.equal((await probe("drag", {...await middle("#board"), toX:5, toY:5})).ok, true);
  });

  test("drag checks both ends and scroll or hover do not press anything", async t => {
    const {probe, middle} = await fixture(t, `<div id=a style="width:100px">Card one</div><button id=buy>Buy now</button>`);
    const from = await middle("#a"), to = await middle("#buy");
    refused(await probe("drag", {...from, toX:to.x, toY:to.y}), /purchase/, "drop");
    refused(await probe("drag", {...to, toX:from.x, toY:from.y}), /purchase/, "pick up");
    assert.equal((await probe("hover", to)).ok, true);
    assert.equal((await probe("scroll", {...to, direction:"down"})).ok, true);
  });

  test("open and closed shadow roots are searched, including slotted labels", async t => {
    const {page, click} = await fixture(t, `<div id=open style="display:inline-block"></div><x-buy id=slotted>Buy now</x-buy><div id=closed style="display:inline-block"></div><x-go id=shut>Place order</x-go>`);
    await page.evaluate(() => {
      const roots = new Map();
      const add = (id, mode, html) => {
        const host = document.getElementById(id);
        const root = host.attachShadow({mode});
        root.innerHTML = html;
        if (mode === "closed") roots.set(host, root);
      };
      add("open","open",'<button>Pay now</button>');
      add("slotted","open",'<button><slot></slot></button>');
      add("closed","closed",'<input type="password" style="width:200px">');
      add("shut","closed",'<button style="padding:8px"><slot></slot></button>');
      // Stands in for the isolated-world API that reaches closed roots.
      globalThis.chrome = {...globalThis.chrome, dom:{openOrClosedShadowRoot:el => roots.get(el) ?? el.shadowRoot}};
    });
    refused(await click("#open"), /purchase/, "open");
    refused(await click("#slotted"), /purchase/, "slotted");
    refused(await click("#closed"), /protected/, "closed password");
    refused(await click("#shut"), /purchase/, "closed slot");
  });

  test("a password page stays closed", async t => {
    const {probe} = await fixture(t, `<canvas id=c width=200 height=100></canvas><input type=password>`);
    for (const [action, extra] of [["left_click",{x:20,y:20}],["type",{text:"a"}],["key",{keys:"Tab"}],["scroll",{x:1,y:1,direction:"down"}]])
      refused(await probe(action, extra), /protected field/, action);
  });

  test("an embedded page reports only that it is one", async t => {
    const {page, click, probe} = await fixture(t, `<iframe id=f style="width:300px;height:100px" srcdoc="<input autofocus>"></iframe>`);
    assert.deepEqual(await click("#f"), {ok:true, data:{frame:true}});
    await page.locator("#f").focus();
    assert.deepEqual(await probe("type", {text:"a"}), {ok:true, data:{frame:true}});
  });

  test("typing and keys follow the focused element", async t => {
    const {page, probe} = await fixture(t, `
      <input id=text aria-label=Search value="hidden-value"><textarea id=area aria-label=Message></textarea>
      <input id=pin aria-label="Date of birth"><div id=edit contenteditable aria-label=Reply style="min-height:20px"></div>
      <a id=out href="https://other.example/" >Partner</a> <button id=buy>Buy now</button>`);
    refused(await probe("type", {text:"a"}), /Click the field first/, "nothing focused");
    await page.focus("#text");
    const typed = await probe("type", {text:"a"});
    assert.deepEqual([typed.data.label, typed.data.editable], ["Search", true]);
    assert.doesNotMatch(JSON.stringify(typed), /hidden-value/);
    refused(await probe("type", {text:"a\nb"}), /one line/, "newline");
    for (const id of ["#area","#edit"]) {
      await page.focus(id);
      assert.equal((await probe("type", {text:"a\nb"})).ok, true, id);
    }
    await page.focus("#pin");
    refused(await probe("type", {text:"1"}), /protected/, "identity type");
    for (const keys of ["a","cmd+a","cmd+c","Enter","ArrowUp"]) refused(await probe("key", {keys}), /protected/, keys);
    for (const keys of ["Tab","shift+Tab","Escape"]) assert.equal((await probe("key", {keys})).ok, true, keys);
    await page.focus("#out");
    refused(await probe("key", {keys:"Enter"}), /leaves this site/, "enter on link");
    await page.focus("#buy");
    for (const keys of ["Enter","Space"]) refused(await probe("key", {keys}), /purchase/, keys);
  });

  test("held keys on Enter follow the new window rule on links and submit buttons only", async t => {
    const {page, probe} = await fixture(t, `<a id=link href="/next">Next</a>
      <form action="/a"><input id=field aria-label=Item><textarea id=area aria-label=Note></textarea><button id=go>Save</button></form>`);
    for (const keys of ["cmd+Enter","shift+Enter","alt+Enter","ctrl+Enter"]) {
      for (const id of ["#link","#go"]) {
        await page.focus(id);
        refused(await probe("key", {keys}), /new tab/, keys + " " + id);
      }
      for (const id of ["#field","#area"]) {
        await page.focus(id);
        const result = await probe("key", {keys});
        assert.equal(result.ok, true, keys + " " + id + " " + result.error);
      }
    }
    await page.focus("#link");
    assert.equal((await probe("key", {keys:"Enter"})).ok, true);
  });

  test("the task display is looked through, but a look-alike overlay is not", async t => {
    const {page, probe} = await fixture(t, `<button style="position:fixed;left:0;top:0;width:200px;height:60px">Buy now</button>
      <div id=pill style="position:fixed;left:0;top:0;width:200px;height:60px">Status</div>`);
    const point = {x:100, y:30};
    assert.equal((await probe("left_click", point)).ok, true);
    await page.evaluate(() => { globalThis.__codexCompanionHud = {owns:node => node === document.getElementById("pill")}; });
    refused(await probe("left_click", point), /purchase/, "under the pill");
    await page.evaluate(() => {
      globalThis.__codexCompanionHud = {owns:() => false};
      document.getElementById("pill").setAttribute("data-companion-hud","");
    });
    assert.equal((await probe("left_click", point)).data.label, "Status");
  });

  test("Enter in a form gets the check of its submit button", async t => {
    const {page, probe} = await fixture(t, `
      <form action="/a"><input id=a aria-label=Item><button>Place order</button></form>
      <form action="https://pay.example/"><input id=b aria-label=City></form>
      <form action="/c"><input id=c aria-label=Name><button formaction="https://pay.example/">Next</button></form>
      <form action="/d" target=_blank><input id=d aria-label=Term></form>
      <form id=e action="/e"><textarea id=ea aria-label=Note></textarea></form><button form=e>Submit order</button>
      <form action="/f"><input id=f aria-label=Query><button type=button>Buy now</button><button>Search</button></form>`);
    for (const [id, pattern] of [["#a",/purchase/],["#b",/another site/],["#c",/another site/],["#d",/new tab/],["#ea",/purchase/]]) {
      await page.focus(id);
      refused(await probe("key", {keys:"Enter"}), pattern, id);
      refused(await probe("key", {keys:"cmd+Enter"}), pattern, "cmd " + id);
      assert.equal((await probe("type", {text:"x"})).ok, true, id);
    }
    await page.focus("#f");
    const search = await probe("key", {keys:"Enter"});
    assert.equal(search.data.submit, "Search");
    await page.focus("#b");
    assert.equal((await probe("type", {text:"x"})).data.external, true);
  });

  test("real input reaches the page: clicks, selection, line breaks, keys, wheel and drag", async t => {
    const {page, op, middle} = await fixture(t, `
      <button id=b>Count</button> <input id=i aria-label=Name><textarea id=t aria-label=Message></textarea>
      <div id=e contenteditable aria-label=Reply style="min-height:20px;border:1px solid">bold me</div>
      <div id=s style="height:60px;overflow:auto;width:200px"><div style="height:600px">scroll</div></div>
      <div id=from draggable=true style="width:80px;height:30px;background:#ccc">drag</div><div id=to style="width:80px;height:30px;background:#eee">zone</div>`);
    await page.evaluate(() => {
      window.seen = [];
      for (const type of ["click","dblclick","contextmenu","drop"]) document.addEventListener(type, event => {
        seen.push([type, event.isTrusted, event.detail, event.shiftKey].join());
        if (type === "contextmenu") event.preventDefault();
      }, true);
      document.querySelector("#to").ondragover = event => event.preventDefault();
    });
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setFocusEmulationEnabled", {enabled:true});
    const link = {closed:false, send:async (method, params) => { await session.send(method, params); }};
    const ctx = {s:{link, documentId:"d"}, documentId:"d", valid:() => true, page:op, link:async () => link, draw:async () => {},
      unobstructed:fn => fn()};
    const act = async (action, extra) => {
      const result = await run(ctx, command(action, extra));
      assert.equal(result.ok, true, action + " " + result.error);
    };
    await act("left_click", {...await middle("#b"), modifiers:["shift"]});
    await act("triple_click", await middle("#b"));
    await act("right_click", await middle("#b"));
    let seen = await page.evaluate(() => window.seen.splice(0));
    assert.ok(seen.includes("click,true,1,true"));
    assert.ok(seen.includes("dblclick,true,2,false"));
    assert.ok(seen.includes("click,true,3,false"));
    assert.ok(seen.some(line => line.startsWith("contextmenu,true")));

    await act("left_click", await middle("#i"));
    await act("type", {text:"Zoë 😀 سلام"});
    await act("key", {keys:"cmd+a"});
    await act("key", {keys:"X"});
    await act("key", {keys:"shift+1"});
    assert.equal(await page.locator("#i").inputValue(), "X!");
    await act("key", {keys:"Backspace"});
    assert.equal(await page.locator("#i").inputValue(), "X");

    await act("left_click", await middle("#t"));
    await act("type", {text:"one\ntwo"});
    await act("key", {keys:"Enter"});
    await act("type", {text:"three"});
    assert.equal(await page.locator("#t").inputValue(), "one\ntwo\nthree");

    await act("left_click", await middle("#e"));
    await act("key", {keys:"cmd+a"});
    await act("key", {keys:"cmd+b"});
    assert.equal(await page.locator("#e").innerHTML(), "<b>bold me</b>");

    await act("scroll", {...await middle("#s"), direction:"down", amount:2});
    await page.waitForFunction(() => document.querySelector("#s").scrollTop > 100);

    const from = await middle("#from"), to = await middle("#to");
    await act("drag", {...from, toX:to.x, toY:to.y});
    seen = await page.evaluate(() => window.seen.splice(0));
    assert.ok(seen.some(line => line.startsWith("drop,true")), seen.join(";"));
  });
});
