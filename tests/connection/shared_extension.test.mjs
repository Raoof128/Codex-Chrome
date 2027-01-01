import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {after, before, test} from "node:test";
import {chromium} from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import {operatePage} from "../../extension/shared-tab/page.mjs";

const origin = "https://shop.example";
let browser;
before(async () => { browser = await chromium.launch({channel:"chromium", headless:true, chromiumSandbox:true}); });
after(async () => { await browser?.close(); });

async function fixture(t, html) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route("**/*", route => route.fulfill({contentType:"text/html",body:html}));
  await page.addInitScript({content:"globalThis.testOperation = " + operatePage.toString()});
  await page.goto(origin);
  const run = (phase, command = {}, yolo = false) => page.evaluate(args => window.testOperation(...args), [origin,"session",phase,command,yolo]);
  return {page,run, read:async () => (await run("read")).data};
}

test("manifest defaults to tab-scoped access and has the native host's fixed extension ID", async () => {
  const manifest = JSON.parse(await readFile(new URL("../../extension/shared-tab/manifest.json",import.meta.url),"utf8"));
  assert.deepEqual(manifest.permissions.toSorted(), ["activeTab","alarms","debugger","nativeMessaging","scripting","sidePanel","storage"]);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.optional_host_permissions, ["https://*/*"]);
  assert.deepEqual(manifest.optional_permissions, ["tabGroups","notifications","downloads"]);
  assert.equal(manifest.message_serialization, "structured_clone");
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
  assert.match(fresh,/^ctrl_[0-9a-f-]{36}$/);
  for (const ref of [old, fresh.slice(5)]) {
    const stale = await run("prepare",{op:"click",ref});
    assert.equal(stale.ok,false);
    assert.match(stale.error,/tab_read or tab_locate/);
  }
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

test("explicit page scrolling reaches a footer without widening pane scrolls, including in the background",async t=>{
  const {moveViewport}=await import("../../extension/shared-tab/scroll.mjs");
  const {page}=await fixture(t,`<!doctype html><input id="keep"><main style="height:200px;overflow:auto">
    <div style="height:1000px">Start</div><button>End of panel</button></main>
    <div style="height:170vh"></div><footer><button>Page footer</button></footer>`);
  for (const background of [false,true]) {
    await page.evaluate(hidden=>{
      if (hidden) Object.defineProperty(document,"visibilityState",{value:"hidden"});
      document.querySelector("#keep").focus({preventScroll:true});
      window.scrollTo(0,0);
      document.querySelector("main").scrollTop=0;
    },background);
    const run=(phase,command)=>page.evaluate(args=>window.testOperation(...args),[origin,"session",phase,command,false,background]);
    const move=command=>page.evaluate(moveViewport,{origin,sessionKey:"session",background,command});
    const position=()=>page.evaluate(()=>[scrollY,document.querySelector("main").scrollTop]);
    const bottom={op:"scroll",direction:"bottom"};
    const outer={...bottom,target:"page"};
    const {panes}=(await run("read",{op:"regions"})).data;
    const region=panes.find(pane=>pane.role==="main").region;
    const scoped={op:"scroll_region",region,direction:"bottom"};
    for (const bad of [{...scoped,target:"page"},{...outer,region},{...bottom,target:"panel"},
      {...outer,op:"scroll_region"},{...bottom,op:"scroll_region"},{...bottom,target:null}]) {
      assert.equal((await move(bad)).ok,false);
    }
    assert.deepEqual(await position(),[0,0]);
    const panel=(await move(scoped)).data;
    assert.equal(panel.target,"panel");
    assert.ok(panel.atBottom && panel.moved);
    assert.equal((await move(scoped)).data.moved,false);
    assert.deepEqual(await position(),[0,panel.y]);
    await run("read",{op:"read"});
    const atEnd=(await move(bottom)).data;
    assert.equal(atEnd.target,"panel");
    assert.equal(atEnd.moved,false);
    const view=await run("viewport",bottom);
    const buttons=result=>result.data.controls.filter(c=>c.kind==="button").map(c=>c.label);
    assert.deepEqual(buttons(view),["End of panel"]);
    const footer=(await move(outer)).data;
    assert.equal(footer.target,"page");
    assert.ok(footer.atBottom && footer.moved && footer.y>0);
    assert.deepEqual(await position(),[footer.y,panel.y]);
    const old=view.data.controls.find(c=>c.kind==="button").ref;
    assert.equal((await run("prepare",{op:"click",ref:old})).ok,false);
    assert.deepEqual(buttons(await run("viewport",outer)),["Page footer"]);
    assert.equal(await page.evaluate(()=>document.activeElement.id),"keep");
  }
});

test("an explicit page target never falls back to a centre panel on a short page",async t=>{
  const {moveViewport}=await import("../../extension/shared-tab/scroll.mjs");
  const {page,read}=await fixture(t,'<!doctype html><style>body{margin:0}</style>'+
    '<div style="height:100vh;overflow:auto"><p style="height:200vh">Panel</p></div>');
  await read();
  const command={op:"scroll",direction:"down",target:"page"};
  const move=(sessionKey,command)=>page.evaluate(moveViewport,{origin,sessionKey,command});
  assert.equal((await move(null,command)).ok,false);
  const result=await move("session",command);
  assert.equal(result.data.target,"page");
  assert.equal(result.data.moved,false);
  assert.equal(await page.locator("div").evaluate(el=>el.scrollTop),0);
  assert.equal((await move("session",{op:"scroll",direction:"down"})).data.target,"panel");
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

test("select options and toggles are reviewable, values private and stale choices refused", async t => {
  const {page,run,read} = await fixture(t, '<label>Format<select><option>Text</option><option value="PRIVATE">PDF</option>' +
    '<option disabled>Image</option><option>Other</option><option>Other</option></select></label>' +
    '<label><input type="checkbox">Include notes</label><label><input type="radio">Preview</label>');
  const controls = (await read()).controls;
  assert.equal(JSON.stringify(controls).includes("PRIVATE"),false);
  const menu = controls.find(control => control.kind === "select");
  assert.deepEqual(menu.options,["Text","PDF","Other","Other"]);
  for (const option of ["Image","Other","pdf"]) {
    assert.equal((await run("prepare",{op:"select_option",ref:menu.ref,option})).ok,false);
  }
  const select = {op:"select_option",ref:menu.ref,option:"PDF"};
  assert.equal((await run("prepare",select)).data.option,"PDF");
  assert.equal(await page.locator("select").inputValue(),"Text");
  await page.locator("option").nth(1).evaluate(el => el.value="changed");
  assert.equal((await run("apply",select)).ok,false);
  select.ref = (await read()).controls.find(c => c.kind === "select").ref;
  assert.ok((await run("apply",select)).ok);
  assert.equal(await page.locator("select").inputValue(),"changed");
  for (const kind of ["checkbox","radio"]) {
    const control = (await read()).controls.find(c => c.kind === kind);
    assert.equal(control.checked,false);
    assert.ok((await run("apply",{op:"click",ref:control.ref})).ok);
    assert.equal((await read()).controls.find(c => c.kind === kind).checked,true);
  }
});

test("tables omit field contents and hidden rows, timings return no addresses, capture gates filled fields", async t => {
  const {page,run,read} = await fixture(t, '<table><tr><th>Name</th></tr><tr hidden><td>Hidden</td></tr>' +
    '<tr><td>Ink <input value="PRIVATE"></td></tr></table><button>Details</button>');
  const view = await run("read",{op:"tables"});
  assert.deepEqual(view.data.tables,[[["Name"],["Ink"]]]);
  assert.doesNotMatch(JSON.stringify((await run("read",{op:"performance"})).data),/https:|PRIVATE/);
  const control = (await read()).controls.find(c => c.kind === "button");
  assert.equal((await run("prepare",{op:"screenshot"})).ok,false);
  await page.locator("input").fill("");
  assert.equal((await run("prepare",{op:"screenshot"})).ok,true);
  await page.locator("input").evaluate(el => el.type="password");
  for (const [phase,command] of [["read",{op:"tables"}],["prepare",{op:"screenshot"}],["apply",{op:"click",ref:control.ref}]]) {
    assert.equal((await run(phase,command)).ok,false);
  }
});

test("reviewed file controls, page inspection and pointer movement stay bound to fresh references", async t=>{
  const {run,page,read}=await fixture(t,'<h1>Report</h1><button>Preview</button><input aria-label="Attach" type="file">'+
    '<a href="/notes.pdf" download>Notes PDF</a><input aria-label="Draft" type="text">');
  const ref=async kind=>(await read()).controls.find(control=>control.kind===kind).ref;
  const upload={op:"upload",ref:await ref("upload")};
  assert.ok((await run("prepare",upload)).ok);
  assert.ok((await run("apply",{...upload,file:{name:"notes.txt",type:"text/plain",data:btoa("sample")}})).ok);
  assert.equal(await page.locator('input[type=file]').evaluate(el=>el.files[0].size),6);
  for(const name of [".env","private.key","../notes.txt"]) {
    assert.equal((await run("apply",{op:"upload",ref:await ref("upload"),file:{name,type:"text/plain",data:"QQ=="}})).ok,false);
  }
  const download={op:"download",ref:await ref("download")};
  assert.ok((await run("prepare",download)).data.needsDownload);
  assert.equal((await run("apply",download)).data.url,origin+"/notes.pdf");
  const js={op:"javascript",expression:'document.querySelectorAll("button").length'};
  assert.equal((await run("apply",js)).data.value,1);
  for (const expression of ["document.cookie","window.localStorage","fetch('https://host')","document.querySelector('input').value"]) {
    assert.equal((await run("prepare",{op:"javascript",expression})).ok,false);
  }
  const button=page.locator("button");
  await button.evaluate(node=>node.onmouseover=()=>node.textContent="Hover worked");
  assert.ok((await run("apply",{op:"computer",ref:await ref("button"),action:"hover"})).ok);
  assert.equal(await button.innerText(),"Hover worked");
});

test("video uploads honour image-only requests and recheck the form after the File arrives", async t => {
  const {run,page,read} = await fixture(t,'<form><input aria-label="Attach" type="file"></form>');
  await page.evaluate(() => {
    window.chrome.runtime = {sendMessage:async ({uploadToken}) => {
      if (uploadToken === "moved.mp4") document.querySelector("form").action = "https://other.example/";
      if (uploadToken === "wrong.mov") return {name:uploadToken,size:1};
      return new File(["movie"],uploadToken);
    }};
  });
  const apply = async (uploadToken,imagesOnly=false) => {
    const command = {op:"upload",ref:(await read()).controls[0].ref,imagesOnly};
    const {accept} = (await run("prepare",command)).data;
    assert.equal(accept.includes(".mov"),!imagesOnly);
    return run("apply",{...command,uploadToken});
  };
  for (const name of ["demo.mp4","demo.MOV","demo.webm"]) {
    assert.deepEqual((await apply(name)).data,{status:"attached",bytes:5});
    assert.equal((await apply(name,true)).ok,false);
  }
  for (const name of ["wrong.mov","slide.mp4.exe",".hidden.mp4","../clip.mp4","moved.mp4"])
    assert.equal((await apply(name)).ok,false);
  assert.equal(await page.locator("input").evaluate(el => el.files[0].name),"demo.webm");
});

test("precise clicks stay inside a reviewed control and keyboard repetition stays on focus", async t => {
  const {page,read,run}=await fixture(t, '<button>One</button><button>Two</button>');
  const control=page.locator('button').first();
  await control.evaluate(el=>{
    window.actions=[];
    el.onclick=e=>window.actions.push([e.clientX,e.clientY,e.shiftKey]);
    el.onkeydown=e=>window.actions.push([e.key,e.repeat]);
  });
  const first=async ()=>(await read()).controls.find(row=>row.label==="One").ref;
  const box=await control.boundingBox();
  const click={op:"computer",action:"left_click",ref:await first(),shift:true,
    x:Math.round(box.x+4),y:Math.round(box.y+5)};
  assert.equal((await run("prepare",click)).ok,true);
  await control.evaluate(node=>node.style.marginLeft="180px");
  assert.equal((await run("apply",click)).ok,false);
  await control.evaluate(node=>node.style.marginLeft="0");
  assert.equal((await run("apply",{...click,ref:await first()})).ok,true);
  assert.equal((await run("apply",{op:"computer",action:"key",key:"ArrowDown",repeat:2,ref:await first()})).ok,true);
  assert.deepEqual(await page.evaluate(()=>window.actions),[[click.x,click.y,true],["ArrowDown",false],["ArrowDown",true]]);
  const old=await first();
  await run("read",{op:"text"});
  assert.equal((await run("apply",{op:"click",ref:old})).ok,false);
});

const signInForm = '<form method="post" action="/session"><input name=user autocomplete=username>' +
  '<input type=password autocomplete=current-password name=password><button>Sign in</button></form>';

test("YOLO projects sign-in controls, focuses for Chrome and enters one supplied value without submitting", async t => {
  const {page,run} = await fixture(t,"<title>PRIVATE</title>PRIVATE"+signInForm);
  await page.evaluate(() => history.pushState(null,"","/sign-in?PRIVATE"));
  const login = (phase,command) => run(phase,command,true);
  assert.equal((await run("read",{op:"read"})).ok,false);
  const read = async () => (await login("read",{op:"read"})).data;
  const first = await read();
  assert.deepEqual(first.controls.map(c=>c.kind),["username","password"]);
  assert.equal(first.signIn.step,"password");
  assert.ok(!JSON.stringify(first).includes("PRIVATE"));
  const focus = {op:"fill",ref:first.controls[1].ref,signIn:"chrome",origin};
  assert.equal((await login("apply",focus)).data.focused,true);
  assert.equal(await page.evaluate(()=>document.activeElement.type),"password");
  assert.equal((await login("apply",focus)).ok,false);
  const ref = (await read()).controls[1].ref;
  const typing = {op:"fill",ref,signIn:"password",origin,text:"PRIVATE"};
  for (const wrong of [{origin:"https://elsewhere.example"},{signIn:"username"},{signIn:"chrome"},
    {signIn:undefined},{text:"a\nb"},{op:"click"},{op:"computer"}]) {
    assert.equal((await login("prepare",{...typing,...wrong})).ok,false);
  }
  assert.equal((await run("apply",typing)).ok,false);
  assert.equal((await login("prepare",typing)).ok,true);
  assert.deepEqual(await login("apply",typing),{ok:true,data:{entered:true}});
  assert.equal(await page.locator("[type=password]").inputValue(),"PRIVATE");
  assert.equal((await login("apply",typing)).ok,false);
  for (const op of ["read","page","text","diagnose"]) {
    const view=await login("read",{op});
    assert.equal(view.data.signIn.step,"password");
    assert.ok(!JSON.stringify(view).includes("PRIVATE"));
  }
  for (const op of ["group","tables","javascript","screenshot","regions"]) {
    assert.equal((await login("read",{op})).ok,false);
  }
});

test("YOLO declines unsafe, ambiguous and secondary verification forms",async t=>{
  const {page,run}=await fixture(t,signInForm);
  const form = async html => {
    await page.locator("body").evaluate((el,markup)=>el.innerHTML=markup,html);
    return (await run("read",{op:"read"},true)).data;
  };
  for (const html of [
    signInForm.replace("/session","https://other.example/"),
    signInForm.replace("current-password","new-password"),
    signInForm.replace("button>","button formmethod=get>"),
    signInForm.replace("button>","button formaction='https://other.example'>"),
    signInForm.replace("<form","<form target=_blank"),
    signInForm + '<input type="password">',
    signInForm + '<input autocomplete="one-time-code">',
    signInForm + '<input autocomplete="cc-number">',
  ]) assert.deepEqual((await form(html)).controls,[]);
  const get = await form(signInForm.replace('method="post"','method="get"'));
  assert.equal(get.controls[1].canType,false);
  assert.equal((await run("prepare",{op:"fill",ref:get.controls[1].ref,origin,signIn:"password",text:"synthetic"},true)).ok,false);
  const first = await form(signInForm.replace(/<input type=password[^>]*>/,""));
  assert.equal(first.signIn.step,"username");
  assert.equal((await run("apply",{op:"fill",ref:first.controls[0].ref,origin,signIn:"username",text:"synthetic"},true)).ok,true);
});

test("YOLO rechecks the password field, form, visibility and focus handlers at dispatch",async t=>{
  const {page,run}=await fixture(t,signInForm);
  for (const mutation of [
    el=>el.replaceWith(el.cloneNode()),
    el=>el.form.action="/changed",
    el=>el.type="text",
    el=>el.readOnly=true,
    el=>el.setAttribute("aria-readonly","true"),
    el=>el.form.setAttribute("aria-disabled","true"),
    el=>el.maxLength=2,
    el=>el.form.insertAdjacentHTML("afterend",'<div style="position:fixed;inset:0"></div>'),
    el=>el.onfocus=()=>el.form.method="GET",
    el=>el.onfocus=()=>el.form.action="https://other.example/",
    el=>el.onfocus=()=>el.type="text",
  ]) {
    await page.locator("body").evaluate((el,html)=>el.innerHTML=html,signInForm);
    const fields=(await run("read",{op:"read"},true)).data.controls;
    const command={op:"fill",ref:fields[1].ref,origin,signIn:"password",text:"synthetic"};
    assert.equal((await run("prepare",command,true)).ok,true);
    await page.locator("[type=password]").evaluate(mutation);
    assert.equal((await run("apply",command,true)).ok,false);
    assert.equal(await page.locator("[name=password]").inputValue(),"");
  }
});

test("YOLO detects alternate sign-in steps without copying private labels or verification codes",async t=>{
  const {run,page}=await fixture(t,'<button>Continue with Google</button><a>Use a passkey</a>'+
    '<button>PRIVATE</button><a>Forgot password?</a>');
  await page.evaluate(()=>history.pushState(null,"","/login"));
  const read=async ()=>(await run("read",{op:"read"},true)).data;
  assert.deepEqual((await read()).signIn,{step:"handoff",options:["google","passkey","recovery"]});
  await page.locator("body").evaluate(el=>el.innerHTML='<input autocomplete=one-time-code value=PRIVATE>');
  const view=await read();
  assert.equal(view.signIn.step,"verification");
  assert.deepEqual(view.controls,[]);
  assert.ok(!JSON.stringify(view).includes("PRIVATE"));
  await page.locator("body").evaluate(el=>el.innerHTML='<input type=password autocomplete=current-password>');
  const field=(await read()).controls[0];
  assert.equal(field.canType,false);
  assert.equal((await run("apply",{op:"fill",ref:field.ref,origin,signIn:"chrome"},true)).data.focused,true);
});

test("simulated browser autofill reports only state and cannot be overwritten",async t=>{
  const {run,page}=await fixture(t,signInForm);
  await page.locator("[type=password]").evaluate(el=>{
    const matches=el.matches.bind(el);
    el.matches=selector=>selector===":autofill" || matches(selector);
    Object.defineProperty(el,"value",{get(){throw Error("unexpected value read");}});
  });
  const view=(await run("read",{op:"read"},true)).data;
  const password=view.controls[1];
  assert.equal(password.autofilled,true);
  assert.equal(password.canType,false);
  const fill={op:"fill",ref:password.ref,origin,signIn:"password",text:"synthetic"};
  assert.equal((await run("apply",fill,true)).ok,false);
  const focus=await run("apply",{op:"fill",ref:password.ref,origin,signIn:"chrome"},true);
  assert.deepEqual(focus.data,{focused:true,autofilled:true});
});

test("only the trusted background argument enables hidden page operations",async t=>{
  const {page,run}=await fixture(t,'<main>Example content</main><input type="search" aria-label="Find"><button>Go</button>');
  await page.evaluate(()=>Object.defineProperty(document,"visibilityState",{value:"hidden"}));
  assert.equal((await run("read",{op:"read",background:true},true)).ok,false);
  const background=(phase,command)=>page.evaluate(args=>window.testOperation(...args),[origin,"session",phase,command,false,true]);
  const text=await background("read",{op:"text",limit:5});
  assert.ok(text.data.snapshot);
  const result=await background("read",{op:"read"});
  const ref=result.data.controls.find(item=>item.label==="Find").ref;
  const command={op:"fill",ref,text:"draft"};
  assert.equal((await background("prepare",command)).ok,true);
  assert.equal((await run("apply",command)).ok,false);
  assert.equal((await background("apply",command)).ok,true);
  assert.equal(await page.locator("input").inputValue(),"draft");
});

test("inherited new-window targets cannot open a foreground tab",async t=>{
  const {read}=await fixture(t,'<base target="_blank"><a href="/next">New tab</a><a target="_self" href="/here">Same tab</a><form><button>Submit</button></form>');
  assert.deepEqual((await read()).controls.map(item=>item.label),["Same tab"]);
});

test("locate finds offscreen tooltip controls and menu actions without a second activation",async t=>{
  const {page,run}=await fixture(t,`<div style="height:200vh"></div>
    <div role="button" data-tooltip="More send options" aria-expanded="false" style="height:24px"></div>
    <div role="menu" hidden><div role="menuitem" aria-labelledby="verb object" style="height:24px"></div>
    <span id="verb">Schedule</span> <span id="object">send</span></div>`);
  await page.locator('[role=button]').evaluate(el=>{
    window.actions=[];
    el.onmousedown=e=>{
      window.actions.push(e.type);
      el.setAttribute("aria-expanded","true");
      document.querySelector('[role=menu]').hidden=false;
    };
    el.onclick=e=>window.actions.push(e.type);
    document.querySelector('[role=menuitem]').onclick=e=>window.actions.push(e.type);
  });
  const locate=async query=>(await run("read",{op:"locate",query})).data.controls[0];
  const more=await locate("More options");
  assert.equal(more?.expanded,false);
  assert.equal((await run("apply",{op:"computer",action:"left_click",ref:more.ref})).ok,true);
  assert.equal((await locate("More options")).expanded,true);
  const option=await locate("Schedule send");
  assert.equal(option.role,"menuitem");
  assert.ok((await run("apply",{op:"click",ref:option.ref})).ok);
  assert.deepEqual(await page.evaluate(()=>window.actions),["mousedown","click"]);
});

test("ARIA state, control names and disabled ancestors participate in review",async t=>{
  const {page,run,read}=await fixture(t,`<div role="tab" aria-selected="true">Inbox</div>
    <div role="switch" aria-checked="false">Mute</div>
    <div aria-disabled="true"><div role="menuitem">Unavailable</div></div>
    <button aria-pressed="mixed">Size</button><button aria-labelledby="hidden"></button>
    <div id="hidden" hidden>PRIVATE</div><div role="button" data-tooltip="Buy now"></div>`);
  const {controls}=await read();
  assert.deepEqual(controls.map(row=>row.label),["Inbox","Mute","Size"]);
  assert.equal(controls[0].selected,true);
  assert.equal(controls[1].checked,false);
  assert.equal(controls[2].pressed,"mixed");
  const click={op:"click",ref:controls[0].ref};
  assert.ok((await run("prepare",click)).ok);
  await page.locator('[role=tab]').evaluate(el=>el.setAttribute("aria-selected","false"));
  assert.equal((await run("apply",click)).ok,false);
});

test("draft text stays out of page, labels, group, tables, extraction and screenshot",async t=>{
  const {run}=await fixture(t,`<table><tr><td><div role="textbox" id="field">PRIVATE</div>
    <div role="searchbox">PRIVATE</div><span style="-webkit-text-security:disc">PRIVATE</span></td></tr></table>
    <button aria-labelledby="field">Try</button>`);
  for (const op of ["page","group","tables","text","read"]) {
    const view=await run("read",{op});
    assert.ok(view.ok);
    assert.doesNotMatch(JSON.stringify(view),/PRIVATE/);
  }
  assert.equal((await run("prepare",{op:"screenshot"})).ok,false);
});

test("named form controls cannot obscure the form action, method or target",async t=>{
  const {read,run,page}=await fixture(t,`<form action="/draft"><input name="target"><input name="action">
    <input name="method"><button>Save draft</button></form>`);
  const saveButton=async()=>(await read()).controls.find(c=>c.kind==="button");
  const button=await saveButton();
  assert.equal(button.label,"Save draft");
  await page.locator("button").evaluate(el=>el.value="new");
  assert.equal((await run("prepare",{op:"click",ref:button.ref})).ok,false);
  const saved=await saveButton();
  await page.locator("form").evaluate(el=>el.setAttribute("method","post"));
  assert.equal((await run("prepare",{op:"click",ref:saved.ref})).ok,false);
  await page.locator("form").evaluate(el=>el.setAttribute("action","https://outside.example/"));
  const outside=await read();
  assert.ok(outside.controls.every(c=>c.kind==="field" && c.context.includes("https://outside.example")));
  assert.deepEqual(outside.unavailable,[{kind:"button",label:"Save draft",reason:"external_form"}]);
});

test("a reused pane expires when its owner changes and scrolling rejects new protected fields",async t=>{
  const {moveViewport}=await import("../../extension/shared-tab/scroll.mjs");
  const {page,run}=await fixture(t,`<section data-thread-id="one"><main role="log">
    <p>Sample</p></main></section><div style="height:250vh"></div>`);
  const region=(await run("read",{op:"regions"})).data.panes[0].region;
  await page.locator("section").evaluate(el=>el.dataset.threadId="two");
  assert.equal((await run("viewport",{op:"text",region})).ok,false);
  const move=()=>page.evaluate(moveViewport,{origin,sessionKey:"session",command:{direction:"down"}});
  await run("read",{op:"read"});
  await page.locator("body").evaluate(el=>el.insertAdjacentHTML("afterbegin",'<input type="password">'));
  assert.equal((await move()).ok,false);
  await run("read",{op:"read"},true);
  assert.equal((await move()).ok,false);
  assert.equal(await page.evaluate(()=>scrollY),0);
});

test("sign-in reports a site clearing required input without returning the supplied value",async t=>{
  const {page,run}=await fixture(t,signInForm.replace("type=password","type=password required"));
  const {ref}=(await run("read",{op:"read"},true)).data.controls[1];
  await page.locator('[type=password]').evaluate(el=>el.oninput=()=>el.value="");
  const result=await run("apply",{op:"fill",signIn:"password",origin,ref,text:"PRIVATE"},true);
  assert.equal(result.ok,false);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
});

test("screenshot checks open shadow roots and visually rendered aria-hidden fields",async t=>{
  const {page,read,run}=await fixture(t,'<div id="host"></div>');
  await read();
  const prepare=()=>run("prepare",{op:"screenshot"});
  assert.equal((await prepare()).ok,true);
  await page.locator("#host").evaluate(el=>{
    el.attachShadow({mode:"open"}).innerHTML='<input value="PRIVATE" aria-hidden="true">';
  });
  assert.equal((await prepare()).ok,false);
});

test("nested menu controls cannot bypass an anchor target or qualify as a separate action",async t=>{
  const {run,read}=await fixture(t,`<base target="_blank">
    <a href="/other"><span role="menuitem">Inherited target</span></a>
    <a href="https://outside.example/" target="_self"><span role="tab">Outside</span></a>
    <a href="/here" target="_self"><span role="button">Local</span></a>
    <a href="/direct" target="_self" role="menuitem">Direct</a>`);
  const {controls}=await read();
  assert.deepEqual(controls.map(item=>[item.kind,item.label]),[["link","Local"],["link","Direct"]]);
  const reviewed=await run("prepare",{op:"click",ref:controls[0].ref});
  assert.equal(reviewed.data.destination,origin+"/here");
  assert.deepEqual((await run("read",{op:"locate",query:"Inherited"})).data.controls,[]);
});

test("nested label, submit and disclosure roles preserve the actual native control",async t=>{
  const {run,read,page}=await fixture(t,`<form action="/draft">
    <label><input type="checkbox" role="switch"><span role="checkbox">Updates</span></label>
    <label for="save" role="button">Another label</label>
    <button id="save" type="submit" aria-label="Save draft"><span role="option">Shortcut</span></button>
    <button formaction="https://outside.example/"><span role="menuitem">External draft</span></button></form>
    <details><summary><span role="tab">More</span></summary></details>
    <span role="menuitem">Standalone</span>`);
  const {controls}=await read();
  assert.deepEqual(controls.map(item=>item.label),["Updates","Save draft","More","Standalone"]);
  assert.equal(controls[0].kind,"checkbox");
  assert.equal((await run("prepare",{op:"click",ref:controls[2].ref})).data.disclosure,true);
  const command={op:"click",ref:controls[3].ref};
  assert.equal((await run("prepare",command)).ok,true);
  await page.locator("#save").evaluate(button=>{
    button.onclick=event=>{event.preventDefault();window.activated=true;};
    button.append(document.querySelector("body > [role=menuitem]"));
  });
  assert.equal((await run("apply",command)).ok,false);
  assert.equal(await page.evaluate(()=>Boolean(window.activated)),false);
});

test("background extraction as the first read pins a scrollable session without focus or animation frames",async t=>{
  const {moveViewport}=await import("../../extension/shared-tab/scroll.mjs");
  const {page}=await fixture(t,'<input id="keep"><div style="height:200vh">Start</div><button>Last row</button>');
  await page.evaluate(()=>{
    document.querySelector("#keep").focus();
    Object.defineProperty(document,"visibilityState",{value:"hidden"});
    window.requestAnimationFrame=()=>{throw Error("animation unavailable");};
  });
  const background=(key,phase,command)=>page.evaluate(args=>window.testOperation(...args),[origin,key,phase,command,false,true]);
  const move=(sessionKey,background=true)=>page.evaluate(moveViewport,{origin,sessionKey,background,command:{direction:"bottom"}});
  for (const op of ["text","tables","performance"]) {
    await page.evaluate(()=>scrollTo(0,0));
    assert.ok((await background(op,"read",{op,limit:5})).ok);
    assert.equal((await move(op,false)).ok,false);
    assert.equal((await move("other")).ok,false);
    const result=await move(op);
    assert.equal(result.data?.moved,true,op);
    const view=await background(op,"viewport",{op:"scroll"});
    assert.deepEqual(view.data.controls.map(row=>row.label),["Last row"]);
    const click={op:"click",ref:view.data.controls[0].ref};
    assert.ok((await background(op,"prepare",click)).ok);
    assert.ok((await background(op,"apply",click)).ok);
    assert.equal(await page.evaluate(()=>document.activeElement.id),"keep");
  }
});

test("background drafts notify controlled inputs and report microtask resets without a second edit",async t=>{
  const {page}=await fixture(t,'<input id="keep"><textarea aria-label="Draft"></textarea>');
  await page.evaluate(()=>{
    document.querySelector("#keep").focus();
    Object.defineProperty(document,"visibilityState",{value:"hidden"});
    window.calls=0;
    document.querySelector("textarea").oninput=e=>{
      window.calls++;
      if (!(e instanceof InputEvent) || !e.inputType) e.target.value="";
      if (window.calls===2) queueMicrotask(()=>e.target.value="");
    };
  });
  const run=(phase,command)=>page.evaluate(args=>window.testOperation(...args),[origin,"session",phase,command,false,true]);
  const fill=async text=>{
    const {ref}=(await run("read",{op:"read"})).data.controls.find(c=>c.label==="Draft");
    return run("apply",{op:"fill",ref,text});
  };
  assert.equal((await fill("first")).ok,true);
  assert.equal((await fill("second")).ok,false);
  assert.deepEqual(await page.evaluate(()=>[window.calls,document.activeElement.id]),[2,"keep"]);
  await page.locator("textarea").evaluate(el=>{
    const field=document.createElement("input");
    field.placeholder="Draft";
    field.oninput=()=>queueMicrotask(()=>{
      field.type="password";
      field.hidden=true;
      Object.defineProperty(field,"value",{get(){throw Error("unexpected value read");}});
    });
    el.replaceWith(field);
  });
  assert.equal((await fill("third")).ok,false);
});

test("a menu link advertises URL navigation and allows one explicit pointer gesture", async t => {
  const {page,run,read} = await fixture(t,`<a href="#create" onclick="event.preventDefault();document.title='opened'">Post</a>`);
  const [link] = (await read()).controls;
  assert.equal(link.activation,"navigate");
  assert.equal(link.sameDocument,true);
  const receipt = await run("apply",{op:"click",ref:link.ref});
  assert.equal(receipt.data.dispatch,"navigate");
  assert.notEqual(await page.title(),"opened");
  const [fresh] = (await read()).controls;
  const result = await run("apply",{op:"computer",action:"left_click",ref:fresh.ref});
  assert.equal(result.data.dispatch,"pointer");
  assert.equal(await page.title(),"opened");
});

test("locating upload finds a chooser button without granting hidden file access", async t => {
  const {run} = await fixture(t,`<input type=file style="display:none" aria-label="DO_NOT_REPORT">
    <button>Select From Computer</button><button>Choose colour</button>`);
  const data = (await run("read",{op:"locate",query:"upload"})).data;
  assert.equal(data.controls.length,1);
  const [button] = data.controls;
  assert.equal(button.kind,"button");
  assert.equal(button.uploadHint,"picker_button");
  assert.equal(data.unavailable[0].reason,"picker_button");
  assert.ok(!JSON.stringify(data).includes("DO_NOT_REPORT"));
  const refused = await run("prepare",{op:"upload",ref:button.ref});
  assert.equal(refused.ok,false);
  assert.match(refused.error,/kind.*upload/);
  const diagnostic = (await run("read",{op:"diagnose"})).data;
  assert.equal(diagnostic.fileInputs,1);
  assert.equal(diagnostic.fileInputsWithoutTarget,1);
  assert.ok(!JSON.stringify(diagnostic).includes("DO_NOT_REPORT"));
});

test("a visible label still exposes the actual file control and no picker warning", async t => {
  const {run} = await fixture(t,`<label for=media>Select From Computer</label>
    <input hidden type=file id=media><button>Choose files</button>`);
  const data = (await run("read",{op:"locate",query:"upload"})).data;
  const file = data.controls.find(c => c.kind === "upload");
  assert.ok(file);
  assert.ok(!data.unavailable?.some(row => row.reason === "picker_button"));
  assert.equal((await run("prepare",{op:"upload",ref:file.ref})).ok,true);
});

test("spinbutton reference clicks focus the segment, unless mouse-down cancels focus", async t => {
  const {page,run,read} = await fixture(t,`<input role="spinbutton" aria-label="Hours">
    <input role="spinbutton" aria-label="Minutes" onmousedown="event.preventDefault()">`);
  for (const index of [0,1]) {
    const field = (await read()).controls[index];
    assert.equal(field.role,"spinbutton");
    const result = await run("apply",{op:"computer",action:"left_click",ref:field.ref});
    assert.equal(result.ok,true);
    assert.equal(await page.evaluate(()=>document.activeElement.getAttribute("aria-label")),"Hours");
  }
});

test("spin steps scan once per event boundary and probes scan once", async t => {
  const {page,run,read} = await fixture(t,'<input value="00" role="spinbutton" aria-label="Minutes">');
  const [field] = (await read()).controls;
  await page.evaluate(() => {
    window.scans = 0;
    const query = document.querySelectorAll.bind(document);
    document.querySelectorAll = selector => {
      if (selector === "*") window.scans++;
      return query(selector);
    };
    document.querySelector("input").onkeydown = function () { this.value = String(+this.value + 1); };
  });
  assert.equal((await run("probe",{op:"guard"})).ok,true);
  assert.equal(await page.evaluate(() => window.scans),1);
  await page.evaluate(() => { window.scans = 0; });
  const result = await run("apply",{op:"fill",ref:field.ref,text:"59",spin:59});
  assert.equal(result.ok,true);
  // One entry guard, one after focus, then keydown and keyup per step.
  assert.equal(await page.evaluate(() => window.scans),2 + 2 * 59);
  assert.equal(await page.locator("input").inputValue(),"59");
});

test("spin stops immediately when a protected field appears during dispatch", async t => {
  for (const boundary of ["focus","keydown","keyup"]) {
    const {page,run,read} = await fixture(t,'<input value="00" role="spinbutton" aria-label="Minutes"><div></div>');
    const [field] = (await read()).controls;
    await page.evaluate(boundary => {
      const input = document.querySelector("input");
      const root = document.querySelector("div").attachShadow({mode:"open"});
      const showField = () => { root.innerHTML = '<input type="password">'; };
      window.keys = [];
      for (const type of ["focus","keydown","keyup"]) input.addEventListener(type, () => {
        window.keys.push(type);
        if (type === "keydown") input.value = String(+input.value + 1);
        if (type === boundary) {
          if (type === "keyup") queueMicrotask(showField);
          else showField();
        }
      });
    },boundary);
    const result = await run("apply",{op:"fill",ref:field.ref,text:"02",spin:2});
    assert.equal(result.ok,false);
    assert.match(result.error,/Spinbutton changed/);
    const events = ["focus","keydown","keyup"];
    assert.deepEqual(await page.evaluate(() => window.keys),events.slice(0,events.indexOf(boundary)+1));
  }
});

test("an oversized option list leaves room for a later action and drops the omitted ref", async t => {
  const options = Array.from({length:100},(_,i) => `<option>${i} ${"م".repeat(120)}</option>`).join("");
  const {page,read,run} = await fixture(t,
    `<meta charset="utf-8"><select aria-label="City">${options}</select><select aria-label="Region">${options}</select><button>Next</button>`);
  const view = await read();
  assert.ok(view.reasons.includes("byte_limit"));
  assert.ok(Buffer.byteLength(JSON.stringify(view)) <= 40 * 1024);
  assert.deepEqual(view.controls.map(c => c.label),["City","Next"]);
  const refs = await page.evaluate(() => [...globalThis.__codexSharedTab.references.keys()]);
  assert.deepEqual(refs,view.controls.map(c => c.ref));
  assert.equal((await run("prepare",{op:"click",ref:view.controls[1].ref})).ok,true);
});

test("a draft keeps its exact paragraphs, Persian spacing and punctuation during fill and form checks", async t => {
  const {page,run,read} = await fixture(t,
    '<div contenteditable aria-label="Caption" style="min-height:40px"></div>');
  const text = "One  frame.\n\nمی‌روم 👋";
  const editor = page.locator("[contenteditable]");
  const [field] = (await read()).controls;
  const {ref} = field;
  const result = await run("apply",{op:"fill",ref,text,keep:[ref]});
  assert.equal(result.ok,true);
  const check = () => run("probe",{op:"form",refs:[],expect:[{ref,text}]});
  assert.deepEqual((await check()).data.missed,[]);
  await editor.evaluate(el => { el.innerHTML = "<p>One  frame.</p><p><br></p><p>می‌روم 👋</p>"; });
  assert.deepEqual((await check()).data.missed,[]);
  await editor.evaluate(el => el.append(document.createElement("img")));
  assert.deepEqual((await check()).data.missed,[ref]);
  await editor.evaluate(el => el.lastChild.remove());
  // Two adjacent paragraphs look like a blank line when read via innerText.
  await editor.evaluate(el => el.children[1].remove());
  assert.deepEqual((await check()).data.missed,[ref]);
  for (const changed of [text.replace("\n\n","\n"),text.replace("  "," "),text.replace(".",","),
    text.replace("\u200c",""),text + "\n"]) {
    await editor.evaluate((el,value) => { el.innerText = value; },changed);
    const reply = await check();
    assert.deepEqual(reply.data.missed,[ref]);
    assert.doesNotMatch(JSON.stringify(reply),/frame|روم/);
  }
});

test("an editor that collapses a blank line reports failure without a second write", async t => {
  const {page,run,read} = await fixture(t,'<div contenteditable aria-label="Caption" style="min-height:40px"></div>');
  await page.locator("div").evaluate(el => {
    window.writes = 0;
    el.onbeforeinput = event => {
      event.preventDefault();
      window.writes++;
      el.innerText = event.data.replace("\n\n","\n");
    };
  });
  const result = await run("apply",{op:"fill",ref:(await read()).controls[0].ref,text:"PRIVATE\n\nSecond"});
  assert.equal(result.ok,false);
  assert.match(result.error,/changed the text/);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|Second/);
  assert.equal(await page.evaluate(() => window.writes),1);
});

test("fill and form checks allow cosmetic grouping while retaining signs, decimals and phone prefixes", async t => {
  const {page,run,read} = await fixture(t,'<input aria-label="Value">');
  const input = page.locator("input");
  for (const [mode,text,output,accepted] of [
    ["decimal","-1.25","1.25",false], ["decimal","1.25","125",false], ["decimal","1.25","12.5",false],
    ["decimal","1.25","1,25",false], ["numeric","+123","123",false], ["numeric","123","-123",false],
    ["numeric","1234","1 234",true], ["decimal","-1234.56","-1\u202f234.56",true],
    ["tel","+61255501234","+61 (2) 5550-1234",true], ["tel","+61255501234","61255501234",false],
    ["tel","0255501234","(02) 5550 1234",true], ["tel","0255501234","0255501235",false],
  ]) {
    await input.evaluate((el,{mode,output}) => {
      el.type = mode === "tel" ? "tel" : "text";
      el.inputMode = mode;
      el.oninput = () => { el.value = output; };
    },{mode,output});
    const {ref} = (await read()).controls[0];
    const result = await run("apply",{op:"fill",ref,text,keep:[ref]});
    assert.equal(result.ok,accepted,output);
    if (accepted) assert.equal(result.data.reformatted,true);
    const check = await run("probe",{op:"form",refs:[],expect:[{ref,text}]});
    assert.deepEqual(check.data.missed,accepted ? [] : [ref],output);
  }
});

test("an expired reference explains how a later read replaces controls", async t => {
  const {run,read} = await fixture(t,"<button>Search</button>");
  const [old] = (await read()).controls;
  await read();
  const stale = await run("prepare",{op:"click",ref:old.ref});
  assert.equal(stale.ok,false);
  assert.match(stale.error,/replaces/);
});

test("targeted link reads distinguish a covered menu item from a reachable one", async t => {
  const {page,run} = await fixture(t,`<a href="/other">Post</a>
    <div id="overlay" style="position:fixed;inset:0;background:white"></div>`);
  const inspect = async () => (await run("read",{op:"read",query:"Post"})).data.controls[0];
  const covered = await inspect();
  assert.equal(covered.pointerTarget,false);
  assert.equal(covered.sameDocument,undefined);
  await page.locator("#overlay").evaluate(el => el.remove());
  assert.equal((await inspect()).pointerTarget,true);
});

test("a reverted time segment suggests keys without repeating a write or moving to minutes", async t => {
  const {page,run,read} = await fixture(t,`<input value="00" role="spinbutton" aria-label="Hours"
    oninput="window.edits=(window.edits||0)+1; this.value='00'"
    onkeydown="if(event.key==='ArrowUp') this.value=String(Number(this.value)+1)">
    <input value="12" role="spinbutton" aria-label="Minutes">`);
  const fill = {op:"fill",ref:(await read()).controls[0].ref,text:"14"};
  const reply = await run("apply",fill);
  assert.equal(reply.ok,false);
  assert.match(reply.error,/spinbutton.*ArrowUp/);
  assert.equal(await page.evaluate(()=>window.edits),1);
  const arrow = {op:"computer",action:"key",key:"ArrowUp",repeat:14,ref:(await read()).controls[0].ref};
  assert.ok((await run("apply",arrow)).ok);
  assert.deepEqual(await page.locator("input").evaluateAll(nodes=>nodes.map(n=>n.value)),["14","12"]);
});
