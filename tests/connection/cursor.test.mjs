import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {after, before, test} from "node:test";
import {chromium} from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import {operatePage} from "../../extension/shared-tab/page.mjs";
import {moveViewport} from "../../extension/shared-tab/scroll.mjs";

const origin = "https://cursor.example";
const token = "5a726b4d-f424-427c-ac3f-57be92a6516e";
const selector = "html > div[data-companion-cursor]";
let browser, effects;
before(async () => {
  effects = await readFile(new URL("../../extension/shared-tab/effects.js", import.meta.url), "utf8");
  browser = await chromium.launch({channel:"chromium", headless:true, chromiumSandbox:true});
});
after(async () => browser?.close());

async function fixture(t, html, reducedMotion = "no-preference") {
  const page = await browser.newPage({viewport:{width:800,height:500}, reducedMotion});
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.route("**/*", route => route.fulfill({contentType:"text/html",body:"<!doctype html>" + html}));
  await page.goto(origin);
  // Observe the real closed root only in this fixture. Keep Chrome's native
  // animations and hit testing, without a test hook in the shipped script.
  await page.evaluate(() => {
    window.roots = new WeakMap();
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function(options) {
      const root = attach.call(this, options);
      window.roots.set(this, root);
      return root;
    };
    window.events = [];
    for (const type of ["input","change","mousedown","mouseup","click","dblclick","mousemove",
      "dragstart","dragover","drop","dragend"])
      document.addEventListener(type, e => window.events.push([e.type,e.target.id,e.clientX,e.clientY]));
  });
  await page.addScriptTag({content:effects});
  await page.evaluate(() => {
    // Observe the renderer boundary as well as the painted result. A value
    // must not reach the renderer even if it never appears in its markup.
    const renderer = globalThis.__codexCompanionCursor;
    window.cues = [];
    globalThis.__codexCompanionCursor = {...renderer, arm(token) {
      const draw = renderer.arm(token);
      return draw && ((...args) => {
        window.cues.push(JSON.stringify(args));
        draw(...args);
      });
    }};
  });
  await page.addScriptTag({content:"globalThis.operate = " + operatePage.toString()});
  const run = (phase, command = {}, {login = false, background = false, effect = phase === "apply" ? token : null} = {}) =>
    page.evaluate(args => window.operate(...args), [origin,"session",phase,command,login,background,effect]);
  const controls = async () => (await run("read")).data.controls;
  // Freeze only for geometry and expiry checks. Editor verification and
  // screenshot preparation use real requestAnimationFrame callbacks.
  async function freeze() {
    const now = Date.UTC(2026,0,1);
    await page.clock.install({time:now});
    await page.clock.pauseAt(now+60000);
  }
  return {page, run, controls, freeze, host:page.locator(selector)};
}

test("a precise click leaves a static, click-through cue at the dispatched point under reduced motion", async t => {
  const {page,run,controls,host} = await fixture(t,
    '<button id="target" style="position:absolute;left:80px;top:60px;width:600px;height:180px">Preview</button>',
    "reduce");
  const command = {op:"computer",action:"left_click",ref:(await controls())[0].ref,x:120,y:100};
  assert.equal((await run("prepare",command)).ok,true);
  assert.equal(await host.count(),0);
  assert.deepEqual(await page.evaluate(() => window.cues),[]);
  const crop = () => page.screenshot({clip:{x:100,y:80,width:50,height:50}});
  const before = await crop();
  assert.deepEqual(await run("apply",command),{ok:true,data:{status:"dispatched",action:"computer",dispatch:"pointer"}});
  assert.deepEqual(await page.evaluate(() => window.events),[
    ["mousedown","target",120,100],["mouseup","target",120,100],["click","target",120,100],
  ]);
  assert.equal(await host.count(),1);
  assert.deepEqual(await host.evaluate(el => {
    const root = window.roots.get(el);
    return [el.inert,el.getAttribute("aria-hidden"),getComputedStyle(el).position,
      getComputedStyle(el).pointerEvents,el.shadowRoot,root.mode,root.getAnimations().length,
      document.elementFromPoint(120,100)?.id,document.activeElement.tagName];
  }),[true,"true","fixed","none",null,"closed",0,"target","BODY"]);
  assert.ok(!before.equals(await crop()),"the cue must paint at the precise point, away from the centre");
  assert.equal((await run("prepare",{op:"screenshot"})).ok,true);
  assert.equal(await host.count(),0);
  assert.ok(before.equals(await crop()),"the frame must be clean before capture is approved");
});

test("a drag animates from the source to the actual drop point without extra mouse events", async t => {
  const {page,run,controls,host,freeze} = await fixture(t,`<style>
    button{position:absolute;top:200px;width:100px;height:60px}#from{left:100px}#to{left:600px}
    </style><button id="from">Start</button><button id="to">End</button>`);
  await freeze();
  const [from,to] = await controls();
  const command = {op:"computer",action:"drag",ref:from.ref,to:to.ref};
  // Pause at creation so even a slow runner can sample the short flight.
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function(...args) {
      const animation = animate.apply(this,args);
      animation.pause();
      return animation;
    };
  });
  assert.deepEqual(await run("apply",command),{ok:true,data:{status:"dispatched",action:"computer",dispatch:"pointer"}});
  assert.deepEqual(await page.evaluate(() => window.events),[
    ["dragstart","from",150,230],["dragover","to",650,230],["drop","to",650,230],["dragend","from",150,230],
  ]);
  const paths = await host.evaluate(el => window.roots.get(el).getAnimations().map(animation => {
    const {delay,activeDuration} = animation.effect.getComputedTiming();
    return [0,0.5,1].map(progress => {
      animation.currentTime = delay + activeDuration * progress;
      const {x,y} = animation.effect.target.getBoundingClientRect();
      return {x,y};
    });
  }));
  assert.ok(paths.some(([a,b,c]) => Math.abs(a.x-150)<2 && Math.abs(c.x-650)<2 &&
    Math.abs(a.y-230)<2 && Math.abs(c.y-230)<2 && a.x < b.x && b.x < c.x),JSON.stringify(paths));
});

test("a fill keeps labels and typed text out of the cue and preserves the single input/change pair", async t => {
  const {page,run,controls,host} = await fixture(t,'<input id="field" aria-label="FIELD_MARKER">');
  const command = {op:"fill",ref:(await controls())[0].ref,text:"DRAFT_MARKER"};
  assert.deepEqual(await run("apply",command),{ok:true,data:{status:"dispatched",action:"fill"}});
  assert.equal(await page.locator("#field").inputValue(),command.text);
  assert.deepEqual(await page.evaluate(() => window.events.map(e => e.slice(0,2))),
    [["input","field"],["change","field"]]);
  assert.equal(await host.count(),1);
  const markup = await host.evaluate(el => el.outerHTML + window.roots.get(el).innerHTML);
  const cues = await page.evaluate(() => window.cues);
  assert.equal(cues.length,1);
  assert.ok(!markup.includes(token));
  for (const value of ["FIELD_MARKER",command.text,command.ref]) assert.ok(!(markup+cues[0]).includes(value));
  assert.deepEqual((await controls()).map(item => item.label),["FIELD_MARKER"]);
  const refused = await run("prepare",{op:"screenshot"});
  assert.equal(refused.ok,false);
  assert.match(refused.error,/filled fields/);
  assert.equal(await host.count(),0);
});

test("cancelling an in-flight fill prevents delayed feedback without repeating the edit", async t => {
  const {page,run,controls,host} = await fixture(t,'<input aria-label="Edit">');
  const command = {op:"fill",ref:(await controls())[0].ref,text:"sample"};
  await page.evaluate(id => {
    // Stop between the site's input handler and the async verification step.
    document.addEventListener("input",() => {
      queueMicrotask(() => globalThis.__codexCompanionCursor.clear(id));
    },{once:true});
  },token);
  assert.deepEqual(await run("apply",command),{ok:true,data:{status:"dispatched",action:"fill"}});
  assert.equal(await page.locator("input").inputValue(),command.text);
  assert.deepEqual(await page.evaluate(() => window.events.map(e => e[0])),["input","change"]);
  assert.equal(await host.count(),0);
});

test("blocked actions and sign-in never create a cue", async t => {
  const {page,run,controls,host} = await fixture(t,"<button>Open</button>");
  const ref = (await controls())[0].ref;
  assert.equal((await run("apply",{op:"computer",ref,action:"left_click",x:750,y:450})).ok,false);
  assert.equal(await host.count(),0);
  await page.evaluate(() => {
    document.querySelector("button").onclick = () => {
      document.body.innerHTML = '<form method="post" action="/session"><input name=user autocomplete=username>' +
        '<input type=password autocomplete=current-password name=password><button>Sign in</button></form>';
    };
  });
  assert.equal((await run("apply",{op:"click",ref:(await controls())[0].ref})).ok,true);
  assert.equal(await host.count(),0);
  const login = {login:true};
  const password = (await run("read",{op:"read"},login)).data.controls.find(c => c.kind === "password");
  const fill = {op:"fill",origin,ref:password.ref,signIn:"password",text:"SYNTHETIC_MARKER"};
  assert.deepEqual(await run("apply",fill,login),{ok:true,data:{entered:true}});
  assert.equal(await host.count(),0);
  assert.deepEqual(await page.evaluate(() => window.cues),[]);
});

test("hover and double click stay separate, and a renderer failure never retries the action", async t => {
  const {page,run,controls,host} = await fixture(t,'<input id="target" aria-label="Edit">');
  for (const action of ["hover","double_click"]) {
    const ref = (await controls())[0].ref;
    assert.equal((await run("apply",{op:"computer",action,ref})).ok,true);
    assert.equal(await host.count(),1);
  }
  assert.deepEqual(await page.evaluate(() => window.cues.map(cue => JSON.parse(cue)[0])),["hover","double_click"]);
  await page.evaluate(() => {
    Element.prototype.animate = () => { throw Error("test animation failure"); };
  });
  const command = {op:"fill",ref:(await controls())[0].ref,text:"sample"};
  assert.deepEqual(await run("apply",command),{ok:true,data:{status:"dispatched",action:"fill"}});
  assert.equal(await host.count(),0);
  assert.deepEqual(await page.evaluate(() => window.events.map(e => e[0])),["mousemove","dblclick","input","change"]);
});

test("visibility loss cancels the cue and hidden actions do not replay on return", async t => {
  const {page,run,controls,host} = await fixture(t,'<button id="target">Update</button>');
  const click = async options => run("apply",{op:"click",ref:(await controls())[0].ref},options);
  assert.equal((await click({effect:null})).ok,true);
  assert.equal(await host.count(),0);
  assert.equal((await click()).ok,true);
  assert.equal(await host.count(),1);
  const ref = (await controls())[0].ref;
  const visibility = state => page.evaluate(value => {
    Object.defineProperty(document,"visibilityState",{configurable:true,value});
    Object.defineProperty(document,"hidden",{configurable:true,value:value === "hidden"});
    document.dispatchEvent(new Event("visibilitychange"));
  },state);
  await visibility("hidden");
  assert.equal(await host.count(),0);
  assert.equal((await run("apply",{op:"click",ref},{background:true})).ok,true);
  await visibility("visible");
  assert.equal(await host.count(),0);
  assert.deepEqual(await page.evaluate(() => window.events.map(e => e[0])),["click","click","click"]);
});

test("scroll cues follow real movement, ignore stale cleanup and expire after inactivity", async t => {
  const {page,controls,host,freeze} = await fixture(t,
    '<main style="height:200px;overflow:auto"><p style="height:1400px">Start</p></main>');
  await freeze();
  await controls();
  const scroll = (direction,effectToken = token) => page.evaluate(moveViewport,
    {origin,sessionKey:"session",command:{op:"scroll",direction},effectToken});
  assert.equal((await scroll("top")).data.moved,false);
  assert.equal(await host.count(),0);
  const moved = await scroll("bottom");
  assert.equal(moved.data.target,"panel");
  assert.equal(moved.data.moved,true);
  assert.equal(await host.count(),1);
  await page.clock.runFor(800);
  assert.equal((await scroll("top",crypto.randomUUID())).data.moved,true);
  await page.evaluate(old => globalThis.__codexCompanionCursor.clear(old),token);
  await page.clock.runFor(1399);
  assert.equal(await host.count(),1);
  await page.clock.runFor(2);
  assert.equal(await host.count(),0);
});

test("the next command starts at the last landing point, with no host between actions or position after blur", async t => {
  const {page,controls,run,host,freeze} = await fixture(t,`<style>
    button{position:absolute;top:200px;width:100px;height:60px}#from{left:100px}#to{left:600px}
    </style><button id="from">Start</button><button id="to">End</button>`);
  await freeze();
  const click = async index => {
    const {ref} = (await controls())[index];
    assert.equal((await run("apply",{op:"click",ref},{effect:crypto.randomUUID()})).ok,true);
  };
  const start = () => host.evaluate(el => {
    const movement = window.roots.get(el).getAnimations().find(animation =>
      animation.effect.getKeyframes()[0].transform?.includes("translate3d"));
    movement.pause();
    movement.currentTime = 0;
    const {x,y} = movement.effect.target.getBoundingClientRect();
    return [x,y];
  });
  await click(0);
  await page.clock.runFor(3200);
  assert.equal(await host.count(),0);
  await click(1);
  assert.deepEqual(await start(),[150,230]);
  await page.clock.runFor(1600);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await click(0);
  assert.notDeepEqual(await start(),[650,230]);
  await page.clock.runFor(8100);
  await click(1);
  assert.notDeepEqual(await start(),[150,230]);
});

test("a clamped scroll dismisses old feedback and selector counts exclude the overlay", async t => {
  const {page,controls,run,host,freeze} = await fixture(t,'<button id="test">Try</button><div style="height:1500px"></div>');
  await freeze();
  const click = async () => run("apply",{op:"click",ref:(await controls())[0].ref});
  await click();
  assert.equal(await host.count(),1);
  const receipt = await run("apply",{op:"javascript",expression:'document.querySelectorAll("div").length'},{effect:null});
  assert.deepEqual(receipt,{ok:true,data:{value:1}});
  assert.equal(await host.count(),0);
  await click();
  assert.equal(await host.count(),1);
  const scroll = await page.evaluate(moveViewport,
    {origin,sessionKey:"session",command:{op:"scroll",direction:"top"},effectToken:crypto.randomUUID()});
  assert.equal(scroll.data.moved,false);
  assert.equal(await host.count(),0);
});
