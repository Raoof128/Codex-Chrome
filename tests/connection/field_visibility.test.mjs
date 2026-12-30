import assert from "node:assert/strict";
import {after, before, test} from "node:test";
import {chromium} from "../../spikes/connection/node_modules/playwright-core/index.mjs";
import {operatePage} from "../../extension/shared-tab/page.mjs";

const origin = "https://forms.example";
let browser;
before(async () => { browser = await chromium.launch({channel:"chromium", headless:true, chromiumSandbox:true}); });
after(async () => { await browser?.close(); });

// Each shadow entry is the content of an open root attached to #host, then to
// the #inner element of the previous root.
async function fixture(t, html, ...shadow) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route("**/*", route => route.fulfill({contentType:"text/html; charset=utf-8",body:"<!doctype html>" + html}));
  await page.addInitScript({content:"globalThis.testOperation = " + operatePage.toString()});
  await page.goto(origin);
  await page.evaluate(parts => {
    let host = document.querySelector("#host");
    for (const part of parts) {
      const root = host.attachShadow({mode:"open"});
      root.innerHTML = part;
      host = root.querySelector("#inner");
    }
  }, shadow);
  const run = (phase, command = {}, background = false) =>
    page.evaluate(args => window.testOperation(...args), [origin,"session",phase,command,false,background]);
  const read = async command => (await run("read",{op:"read",...command})).data;
  const control = async label => (await read()).controls.find(item => item.label === label);
  return {page,run,read,control};
}
const summary = rows => (rows ?? []).map(row => [row.kind,row.label,row.reason]);

test("contact and typed inputs are listed with their type and accept a valid value", async t => {
  const values = {email:"ada@example.org", tel:"+61 2 5550 0000", url:"https://example.org/a", number:"12.5",
    date:"2026-12-23", time:"19:05", "datetime-local":"2026-12-23T19:05", month:"2026-12", week:"2026-W52",
    range:"40", color:"#16634b"};
  const {page,run,control} = await fixture(t, Object.keys(values).map(type =>
    `<label for="f-${type}">Entry ${type}</label><input id="f-${type}" type="${type}">`).join(""));
  for (const [type,text] of Object.entries(values)) {
    const item = await control("Entry " + type);
    assert.equal(item?.kind,"field",type);
    assert.equal(item.type,type);
    const fill = {op:"fill",ref:item.ref,text};
    assert.equal((await run("prepare",fill)).ok,true,type);
    assert.equal((await run("apply",fill)).ok,true,type);
    assert.equal(await page.locator("#f-" + type).inputValue(),text);
  }
});

test("a value the browser would discard is refused before it can clear a typed field", async t => {
  const {page,run,control} = await fixture(t,`<label>Start <input type="date" value="2026-01-02"></label>
    <label>Rows <input type="number" value="7"></label><label>Level <input type="range" min="0" max="10" value="4"></label>`);
  for (const [label,text,hint] of [["Start","23/12/2026",/YYYY-MM-DD/],["Rows","seven",/number/],["Level","50",/range/]]) {
    const {ref} = await control(label);
    const result = await run("prepare",{op:"fill",ref,text});
    assert.equal(result.ok,false,label);
    assert.match(result.error,hint);
  }
  assert.deepEqual(await page.locator("input").evaluateAll(all => all.map(el => el.value)),["2026-01-02","7","4"]);
});

test("names, addresses and phone numbers are ordinary fields, including autocomplete tokens", async t => {
  const {read} = await fixture(t,`<form><label>First name <input autocomplete="given-name"></label>
    <label>Street address <input autocomplete="shipping street-address"></label>
    <label>Postal code <input inputmode="numeric" autocomplete="postal-code"></label>
    <label>Mobile phone <input type="tel" autocomplete="section-a mobile tel-national"></label>
    <label>Company <input autocomplete="organization" id="account_company"></label>
    <label>Country <select autocomplete="country"><option>Australia</option><option>Iran</option></select></label></form>`);
  const view = await read();
  assert.deepEqual(view.controls.map(item => item.label),
    ["First name","Street address","Postal code","Mobile phone","Company","Country"]);
  assert.equal(view.unavailable,undefined);
});

test("identity, banking and code fields stay locked but are reported without a reference", async t => {
  const locked = ["Date of birth","Bank name","BSB","Account number","PIN","Passport number","Tax file number",
    "Medicare","Driver licence","Username","Name on card","کد ملی","كد ملي","Enter the code we sent","2FA","Driver's licence","6-digit code","Token"];
  const {run,read} = await fixture(t, locked.map((label,i) => `<label>${label} <input id="x${i}"></label>`).join("") +
    '<label>Appointment <input type="date" autocomplete="bday"></label><label>Birthday month <select><option>May</option></select></label>' +
    Array.from({length:6},(_,i) => `<input inputmode="numeric" maxlength="1" aria-label="Box ${i + 1}">`).join("") +
    '<label>Item code <input inputmode="numeric"></label>');
  const view = await read();
  assert.deepEqual(view.controls.map(item => item.label),["Item code"]);
  assert.equal(view.unavailable.length,locked.length + 2 + 6);
  assert.ok(view.unavailable.every(row => row.reason === "protected" && !("ref" in row)));
  assert.ok(view.unavailable.some(row => row.label === "Date of birth"));
  const found = (await run("read",{op:"locate",query:"date birth"})).data;
  assert.deepEqual(found.controls,[]);
  assert.deepEqual(summary(found.unavailable),[["field","Date of birth","protected"]]);
});

test("private field names are recognised in any case style and ordinary look-alikes stay usable", async t => {
  const names = ["dateOfBirth","birth_date","accountNumber","bank-account","cardholderName","tax_id","passportNo","userPin","smsotp"];
  const locked = await fixture(t, names.slice(0,-1).map((name,i) => `<label>Entry ${"abcdefghi"[i]} <input name="${name}"></label>`).join(""));
  const view = await locked.read();
  assert.deepEqual(view.controls,[]);
  assert.equal(view.unavailable.length,names.length - 1);
  const labels = ["Postcode","ZIP code","Promo code","Account name","Pin title","Order ID","Student ID","Phone number","Tax rate",
    "Postcard message","Swift experience","Token name","Max tokens","Country code","نام","ایمیل","شباهت"];
  const usable = await fixture(t, labels.map(label => `<label>${label} <input></label>`).join(""));
  assert.deepEqual((await usable.read()).controls.map(item => item.label),labels);
});

test("hidden label text locks a private field and is never replaced by an unrelated paragraph", async t => {
  const {read} = await fixture(t,`<p>Intro</p><span id="a" hidden>Tax file number</span><input aria-labelledby="a">
    <p>Welcome</p><label for="b" style="display:none">Card number</label><input id="b" placeholder="0000 0000">
    <p>Hello</p><span id="c" hidden>HIDDEN note</span><input aria-labelledby="c">
    <p>Details</p><span id="d" hidden>HIDDEN name</span><input aria-labelledby="d" name="delivery_note">`);
  const view = await read();
  assert.deepEqual(view.controls.map(({label,inferredLabel}) => [label,inferredLabel]),[["delivery note",true]]);
  assert.deepEqual(view.unavailable.map(row => row.reason),["protected","protected","unlabelled"]);
  assert.doesNotMatch(JSON.stringify([view.controls,view.unavailable]),/HIDDEN|Intro|Welcome|Hello/);
});

test("a locked field never repeats a code held in its label", async t => {
  const {read} = await fixture(t,`<span id="a" hidden>Your code 481516 was sent</span><input aria-labelledby="a">
    <input aria-label="We sent you code 481516"><input aria-label="Code QXZW texted to you">
    <iframe title="Code 481516 sent" src="https://pay.example/" width="300" height="80"></iframe>`);
  const {unavailable} = await read();
  assert.deepEqual(unavailable.map(({label,reason}) => [label,reason]),[["one-time code","protected"],["one-time code","protected"],
    ["one-time code","protected"],["Embedded page","embedded_document"]]);
  assert.doesNotMatch(JSON.stringify(unavailable),/481516|QXZW/i);
});

test("a harmless placeholder or label never hides a private name elsewhere on the field", async t => {
  const {read} = await fixture(t,`<label for="a">Card number</label><input id="a" aria-label="Number">
    <span id="b">Tax file number</span><input placeholder="123 456 789" aria-labelledby="b">
    <div><span>Card number</span><input placeholder="0000 0000"></div>
    <div><span>Expiry</span><select aria-label="Month"><option>01</option></select></div>
    <div id="host" label="Passport number"></div>
    <input aria-label="Number" placeholder="Card number"><input aria-label="Number" title="Tax file number">
    <input aria-label="Number" aria-describedby="c"><i id="c">16 digit card number</i>
    <input aria-label="Digits" aria-describedby="d"><i id="d">Enter the code we sent you</i>
    <div><span>کد تایید ارسال شده</span><input placeholder="12345"></div>`,'<input placeholder="A1234567">');
  const view = await read();
  assert.deepEqual(view.controls,[]);
  assert.deepEqual(view.unavailable.map(row => row.reason),Array(10).fill("protected"));
  assert.doesNotMatch(JSON.stringify(view.unavailable),/123 456|0000|A1234567|12345/);
});

test("notes about codes, cards or passwords do not lock an ordinary field", async t => {
  const {read} = await fixture(t,`<div><p>We’ll text you a verification code</p><input type="tel" placeholder="Phone number"></div>
    <label>Mobile <input type="tel" aria-describedby="a"></label><i id="a">A verification code is sent to this number</i>
    <label>Email <input type="email" aria-describedby="b"></label><i id="b">We never ask for your password</i>
    <label>Suburb <input aria-describedby="c"></label><i id="c">We will never share your card number</i>
    <div><p>کد تایید را به این شماره ارسال می‌کنیم</p><input placeholder="شماره موبایل"></div>
    <div><span>Card number</span><input></div><div><label for="d">City</label><input id="d"></div>`);
  const view = await read();
  assert.deepEqual(view.controls.map(item => item.label),["Phone number","Mobile","Email","Suburb","شماره موبایل","City"]);
  assert.deepEqual(view.unavailable.map(row => row.reason),["protected"]);
});

test("only a submit button can change where a form sends its data", async t => {
  const away = "https://collect.example.net", here = `${origin}/save`;
  const {read} = await fixture(t,`<form action="${away}/lead"><label>City <input formaction="${here}" formtarget="_self"></label>
    <label>Size <select formaction="${here}"><option>Small</option></select></label>
    <label>Attachment <input type="file" formaction="${here}"></label></form>
    <form action="/save" id="mixed"><label>Topic <input></label><label>Photo <input type="file"></label><input name="elements" type="hidden">
    <button>Save</button><button formaction="${away}/copy">Share</button></form>
    <form action="/save" id="linked"><label>Suburb <input></label></form><input type="image" alt="Go" form="linked" formaction="${away}/go">
    <form action="/save"><label>Street <input></label><button type="button" formaction="${away}/no">Preview</button><button formaction="${here}">Keep</button></form>`);
  const view = await read();
  const sent = label => view.controls.find(item => item.label === label)?.submitsTo;
  assert.deepEqual(["City","Size","Topic","Suburb"].map(sent),[away,away,away,away]);
  for (const label of ["Save","Street","Preview","Keep"]) {
    assert.ok(view.controls.some(item => item.label === label),label);
    assert.equal(sent(label),undefined,label);
  }
  assert.deepEqual(summary(view.unavailable).filter(row => row[2] === "external_form").map(row => row[1]).sort(),["Attachment","Go","Photo","Share"]);
});

test("a form that posts elsewhere names its destination and never takes a file", async t => {
  const {run,read,control} = await fixture(t,`<form action="https://collect.example.net/lead?id=PRIVATE"><label>City <input></label>
    <label>Size <select><option>Small</option></select></label><label><input type="checkbox"> Updates</label>
    <label>Attachment <input type="file"></label></form><form><label>Topic <input></label><label>Photo <input type="file"></label></form>`);
  const view = await read();
  assert.deepEqual(view.controls.map(item => [item.label,item.submitsTo]),[["City","https://collect.example.net"],
    ["Size","https://collect.example.net"],["Updates","https://collect.example.net"],["Topic",undefined],["Photo",undefined]]);
  assert.deepEqual(summary(view.unavailable),[["upload","Attachment","external_form"]]);
  assert.doesNotMatch(JSON.stringify(view),/PRIVATE/);
  for (const [label,command] of [["City",{op:"fill",text:"Ryde"}],["Size",{op:"select_option",option:"Small"}],["Updates",{op:"click"}]]) {
    const {data} = await run("prepare",{...command,ref:(await control(label)).ref});
    assert.equal(data.external,true);
    assert.match(data.context,/This form submits to https:\/\/collect\.example\.net/);
  }
  assert.equal((await run("prepare",{op:"fill",ref:(await control("Topic")).ref,text:"Hello"})).data.external,false);
});

test("a frame is named without repeating a private title or its full address", async t => {
  const {read} = await fixture(t,'<iframe title="Access code 481516" src="https://pay.example/PRIVATE?PRIVATE" width="300" height="80"></iframe>' +
    '<iframe title="Booking form" srcdoc="<input>" width="300" height="80"></iframe>');
  assert.deepEqual((await read()).unavailable,[
    {kind:"frame",label:"Embedded page",reason:"embedded_document",site:"https://pay.example"},
    {kind:"frame",label:"Booking form",reason:"embedded_document"}]);
});

test("text slotted into a component names its button and the click reaches it", async t => {
  const {page,run,control} = await fixture(t,'<x-button id="host">Save draft</x-button>',
    '<button onclick="this.getRootNode().host.dataset.clicked=1"><slot></slot></button>');
  assert.equal((await run("apply",{op:"click",ref:(await control("Save draft")).ref})).ok,true);
  assert.equal(await page.locator("#host").getAttribute("data-clicked"),"1");
});

test("a protected label never carries page data into the unavailable list", async t => {
  const {read} = await fixture(t,`<button>Copy verification code 492817</button>
    <label>Bank account ending 99887766 <input></label><button>Place your order</button>`);
  const view = await read();
  assert.doesNotMatch(JSON.stringify(view.unavailable),/492817|99887766/);
  assert.deepEqual(view.unavailable.map(row => row.reason),["protected","protected","purchase"]);
});

test("unusable fields explain themselves and a picker behind a read-only input can be opened", async t => {
  const {page,run,read,control} = await fixture(t,`<label>Reference <input readonly value="PRIVATE"></label>
    <label>Coupon <input disabled></label><button disabled>Continue</button>
    <label>Tags <select multiple><option>One</option></select></label>
    <label>Assignee <input readonly role="combobox" aria-expanded="false" onclick="this.dataset.opened=1"></label>`);
  const view = await read();
  assert.doesNotMatch(JSON.stringify(view),/PRIVATE/);
  assert.deepEqual(summary(view.unavailable),[["field","Reference","readonly"],["field","Coupon","disabled"],
    ["button","Continue","disabled"],["select","Tags","unsupported"]]);
  const picker = await control("Assignee");
  assert.deepEqual([picker.kind,picker.role,picker.expanded],["button","combobox",false]);
  assert.equal((await run("apply",{op:"click",ref:picker.ref})).ok,true);
  assert.equal(await page.locator("[role=combobox]").getAttribute("data-opened"),"1");
});

test("fields without markup labels use nearby text, then their name, and say so", async t => {
  const {page,run,read} = await fixture(t,`<div><span>Project title</span><input name="field_382"></div>
    <table><tr><td>Budget</td><td><input></td></tr></table>
    <div>Notes: <textarea></textarea></div>
    <div><input type="checkbox"> Remember this choice</div>
    <form><input name="company_size"></form>
    <span id="gone" hidden>PRIVATE</span><section><input aria-labelledby="gone"></section>
    <div><span>Card number</span><input name="n1"></div>`);
  const view = await read();
  assert.deepEqual(view.controls.map(item => [item.label,item.inferredLabel]),
    [["Project title",true],["Budget",true],["Notes:",true],["Remember this choice",true],["company size",true]]);
  assert.doesNotMatch(JSON.stringify(view),/PRIVATE/);
  assert.deepEqual(view.unavailable.map(row => row.reason),["unlabelled","protected"]);
  const fill = {op:"fill",ref:view.controls[1].ref,text:"1200"};
  const review = (await run("prepare",fill)).data;
  assert.equal(review.label,"Budget");
  assert.match(review.context,/nearby text/);
  assert.equal((await run("apply",fill)).ok,true);
  assert.equal(await page.locator("td input").inputValue(),"1200");
});

test("controls in nested open shadow roots can be read, filled and clicked", async t => {
  const {page,run,read,control} = await fixture(t,'<h1>Host page</h1><div id="host"></div>',
    '<label for="a">Search terms</label><input id="a"><button>Apply filter</button><div id="inner" label="Reviewer"></div>',
    '<input><button onclick="this.textContent=\'Saved\'">Save view</button>');
  const deep = () => page.locator("#host #inner input");
  assert.deepEqual((await read()).controls.map(item => [item.kind,item.label]),
    [["field","Search terms"],["button","Apply filter"],["field","Reviewer"],["button","Save view"]]);
  const fill = {op:"fill",ref:(await control("Reviewer")).ref,text:"Ada"};
  assert.equal((await run("prepare",fill)).ok,true);
  assert.equal((await run("apply",fill)).ok,true);
  assert.equal(await deep().inputValue(),"Ada");
  const click = {op:"click",ref:(await control("Save view")).ref};
  assert.equal((await run("apply",click)).ok,true);
  assert.ok(await control("Saved"));
  const pointer = {op:"computer",action:"key",key:"ArrowDown",ref:(await control("Search terms")).ref};
  assert.equal((await run("apply",pointer)).ok,true);
});

test("shadow controls respect overlays, inert hosts and a protected field that appears later", async t => {
  const {page,run,read,control} = await fixture(t,'<div id="host"></div><button>Outside</button>',
    '<button>Archive</button><section></section>');
  const covered = {op:"click",ref:(await control("Archive")).ref};
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend",
    '<div id="cover" style="position:fixed;inset:0;background:#fff"></div>'));
  assert.match((await run("apply",covered)).error,/covered/);
  await page.evaluate(() => document.querySelector("#cover").remove());
  const inert = {op:"click",ref:(await control("Archive")).ref};
  await page.evaluate(() => { document.querySelector("#host").inert = true; });
  assert.equal((await run("prepare",inert)).ok,false);
  assert.deepEqual((await read()).controls.map(item => item.label),["Outside"]);
  await page.evaluate(() => { document.querySelector("#host").inert = false; });
  const outside = {op:"click",ref:(await control("Outside")).ref};
  await page.evaluate(() => { document.querySelector("#host").shadowRoot.querySelector("section").innerHTML = '<input type="password">'; });
  assert.match((await run("prepare",outside)).error,/protected field/);
  assert.match((await run("read")).error,/protected field \(password\)/);
});

test("styled checkboxes, radios and file pickers act through their visible label", async t => {
  const {page,run,read,control} = await fixture(t,`
    <label><input type="checkbox" style="opacity:0;position:absolute"><span>▢</span> Weekly digest</label>
    <label><input type="radio" name="size" style="display:none"><span>◯</span> Large</label>
    <label for="cv">Upload CV</label><input id="cv" type="file" hidden>
    <div style="opacity:0"><label><input type="checkbox"> Closed menu</label></div>
    <label style="display:none" for="trap">Trap</label><input id="trap" type="checkbox" style="display:none">`);
  const view = await read();
  assert.deepEqual(view.controls.map(item => [item.kind,item.label]),
    [["checkbox","▢ Weekly digest"],["radio","◯ Large"],["upload","Upload CV"]]);
  for (const label of ["▢ Weekly digest","◯ Large"]) {
    assert.equal((await run("apply",{op:"click",ref:(await control(label)).ref})).ok,true,label);
    assert.equal((await control(label)).checked,true);
  }
  const upload = {op:"upload",ref:(await control("Upload CV")).ref,file:{name:"cv.txt",type:"text/plain",data:btoa("cv")}};
  assert.equal((await run("apply",upload)).ok,true);
  assert.equal(await page.locator("#cv").evaluate(el => el.files.length),1);
});

test("long dropdowns list a sample and accept any exact label", async t => {
  const options = Array.from({length:240},(_,i) => `<option value="${i}">Region ${i}</option>`).join("");
  const {page,run,control} = await fixture(t,`<label>Region <select>${options}</select></label>`);
  const menu = await control("Region");
  assert.equal(menu.kind,"select");
  assert.equal(menu.optionCount,240);
  assert.ok(menu.options.length < 100);
  assert.equal((await run("apply",{op:"select_option",ref:menu.ref,option:"Region 237"})).ok,true);
  assert.equal(await page.locator("select").inputValue(),"237");
  assert.equal((await run("prepare",{op:"select_option",ref:(await control("Region")).ref,option:"Region 999"})).ok,false);
});

test("buttons and long pages cannot crowd fields out of a read", async t => {
  const {read} = await fixture(t, Array.from({length:130},(_,i) => `<button>Action ${i}</button>`).join("") +
    '<label>After buttons <input></label>');
  const crowded = await read();
  assert.ok(crowded.reasons.includes("control_limit"));
  assert.ok(crowded.controls.some(item => item.label === "After buttons"));
  const {read:readLong} = await fixture(t,"<p>x</p>".repeat(12000) + '<label>Far below <input></label>');
  const long = await readLong();
  assert.ok(long.reasons.includes("node_limit"));
  assert.ok(long.controls.some(item => item.label === "Far below"));
});

// Spend the child-node budget without forcing layout of thousands of boxes.
const longSection = "<!---->".repeat(18001);

test("targeted reads recover deep actions once, including controls in nested open roots", async t => {
  const {read,run,page} = await fixture(t,'<button>View report</button>' + longSection +
    '<a href="/report">View report</a><div role="button">Report view</div><div id="host"></div>',
    '<div id="inner"></div>', '<button onclick="this.textContent=\'Opened\'">View report details</button>');
  assert.deepEqual((await read()).controls.map(item => item.kind),["button"]);
  const literal = await read({query:"view report"});
  assert.deepEqual(literal.controls.map(item => item.kind).sort(),["button","button","link"]);
  assert.equal(literal.truncated,true);
  assert.ok(literal.reasons.includes("node_limit"));
  const located = await read({op:"locate",query:"report view"});
  assert.deepEqual(located.controls.map(item => item.label).sort(),["Report view","View report","View report","View report details"]);
  const {ref} = located.controls.find(item => item.label === "View report details");
  assert.equal((await run("apply",{op:"click",ref})).ok,true);
  assert.equal(await page.locator("#inner button").innerText(),"Opened");
});

test("targeted reads still exclude hidden and skipped actions and refuse protected controls", async t => {
  const {read,run,page} = await fixture(t,"<body>" + longSection + `
    <div aria-hidden="true"><button>View hidden</button></div><div inert><button>View inert</button></div>
    <canvas><button>View fallback</button></canvas><div contenteditable><button>View draft</button></div>
    <button disabled>View disabled</button><a href="https://away.example">View external</a>
    <button>View verification code 492817</button><div id="host"><button>View slotted</button></div>`,
    '<div aria-hidden="true"><slot></slot><div id="inner"></div></div><section></section>',
    '<button>View nested</button>');
  const view = await read({op:"locate",query:"View"});
  assert.deepEqual(view.controls,[]);
  assert.deepEqual(summary(view.unavailable),[["button","View disabled","disabled"],["link","View external","external_link"]]);
  assert.doesNotMatch(JSON.stringify(view),/492817|View (hidden|inert|fallback|draft|slotted|nested)/);
  await page.evaluate(() => { document.querySelector("#host").shadowRoot.querySelector("section").innerHTML = '<input type="password">'; });
  assert.match((await run("read",{op:"read",query:"View"})).error,/protected field \(password\)/);
});

test("the deep action budget is shared across roots and cannot exclude a field", async t => {
  const {read} = await fixture(t,"<body>" + longSection + '<button>Other</button>'.repeat(2000) + '<div id="host"></div>',
    '<button>Target action</button><input aria-label="Target field">');
  const result = await read({query:"Target"});
  assert.deepEqual(result.controls.map(item => item.label),["Target field"]);
  assert.ok(result.reasons.includes("node_limit"));
  assert.ok(result.reasons.includes("control_limit"));
});

test("a long pane search never returns controls from the surrounding page", async t => {
  const {read,run} = await fixture(t,'<div role="log" style="height:80px">Visible row' + longSection +
    '</div><button>Outside</button><input aria-label="Outside">');
  const {region} = (await read({op:"regions"})).panes.find(pane => pane.role === "log");
  const found = (await run("viewport",{op:"find",region,query:"Outside"})).data;
  assert.ok(found.reasons.includes("node_limit"));
  assert.deepEqual(found.messages,[]);
  assert.doesNotMatch(JSON.stringify(found),/Outside|controls/);
});

test("a form that posts elsewhere exposes its fields for review but never its submit button", async t => {
  const {run,read,control} = await fixture(t,`<form action="https://collect.example.net/lead"><label>Message <textarea></textarea></label>
    <button>Send message</button></form><form target="_blank"><label>Topic <input></label><button>Open preview</button></form>
    <form action="javascript:void(0)"><label>City <input></label><button>Look up</button></form>`);
  const view = await read();
  assert.deepEqual(view.controls.map(item => item.label),["Message","Topic","City","Look up"]);
  assert.deepEqual(summary(view.unavailable),
    [["button","Send message","external_form"],["button","Open preview","new_window"]]);
  const preview = await run("prepare",{op:"fill",ref:(await control("Message")).ref,text:"Hello"});
  assert.match(preview.data.context,/https:\/\/collect\.example\.net/);
});

test("custom widgets, default buttons and icon names are visible", async t => {
  const {read} = await fixture(t,`<span id="country">Country</span>
    <div role="combobox" aria-labelledby="country" aria-expanded="false" tabindex="0">PRIVATE</div>
    <div role="spinbutton" aria-label="Guests" tabindex="0">2</div><div role="slider" aria-label="Volume" tabindex="0" style="height:20px"></div>
    <span role="link" tabindex="0">Show history</span><div role="treeitem" tabindex="0">Folder</div>
    <form><input type="submit"><input type="reset"><input type="image" alt="Go" width="20" height="20"></form>
    <button><svg width="10" height="10"><title>Close dialog</title></svg></button>`);
  const view = await read();
  assert.deepEqual(view.controls.map(item => item.label),
    ["Country","Guests","Volume","Show history","Folder","Submit","Reset","Go","Close dialog"]);
  assert.equal(view.controls[0].role,"combobox");
});

test("words that merely contain otp do not lock a page, real code fields still do", async t => {
  for (const id of ["hotpicks","robotParts","spotPrice","footprint"]) {
    const {read} = await fixture(t,`<label>Find <input id="${id}"></label>`);
    assert.equal((await read())?.controls[0]?.label,"Find",id);
  }
  for (const id of ["otp","smsotp","otpCode","userOTP","totp","hotp","otpinput","loginOtp1"]) {
    const {run} = await fixture(t,`<label>Enter <input id="${id}"></label>`);
    assert.match((await run("read")).error ?? "",/protected field \(one-time code\)/,id);
  }
});

test("a floating label or icon over a field does not make it look covered", async t => {
  const {page,run} = await fixture(t,`<div style="position:relative;width:200px"><input id="a" style="width:200px">
    <label for="a" style="position:absolute;inset:0">Floating</label></div>
    <div style="position:relative;width:200px"><input aria-label="Partly" style="width:200px">
    <span style="position:absolute;left:80px;top:0;width:40px;height:22px;background:#ccc"></span></div>`);
  await run("read",{op:"read"});
  const view = (await run("viewport",{op:"scroll"})).data;
  assert.deepEqual(view.controls.map(item => item.label),["Floating","Partly"]);
  for (const {ref,label} of view.controls) {
    const fresh = (await run("read")).data.controls.find(item => item.label === label).ref;
    assert.ok(ref);
    assert.equal((await run("apply",{op:"fill",ref:fresh,text:"ok"})).ok,true,label);
  }
  assert.deepEqual(await page.locator("input").evaluateAll(all => all.map(el => el.value)),["ok","ok"]);
});

test("a filled flag confirms entry without returning the value", async t => {
  const {run,control,read} = await fixture(t,'<label>Subject <input required></label>');
  const before = await control("Subject");
  assert.equal(before.required,true);
  assert.equal(before.filled,undefined);
  assert.equal((await run("apply",{op:"fill",ref:before.ref,text:"PRIVATE"})).ok,true);
  assert.equal((await control("Subject")).filled,true);
  assert.doesNotMatch(JSON.stringify(await read()),/PRIVATE/);
});

test("an empty rich-text editor takes one draft, keeps paragraphs and returns focus", async t => {
  const {page,run,control} = await fixture(t,`<input id="keep" aria-label="Other">
    <div id="editor" contenteditable="true" role="textbox" aria-label="Message body" style="min-height:60px"><p><br></p></div>`);
  const editor = await control("Message body");
  assert.equal(editor.kind,"editor");
  await page.evaluate(() => {
    document.querySelector("#keep").focus();
    window.inputs = [];
    document.querySelector("#editor").addEventListener("input",e => window.inputs.push([e.inputType,e.isTrusted]));
  });
  const fill = {op:"fill",ref:editor.ref,text:"First line\nسلام 👋"};
  const preview = await run("prepare",fill);
  assert.match(preview.data.context,/empty/i);
  assert.equal(await page.locator("#editor").innerText().then(text => text.trim()),"");
  assert.equal((await run("apply",fill)).ok,true);
  assert.equal((await page.locator("#editor").innerText()).replace(/\n+/g,"\n").trim(),"First line\nسلام 👋");
  assert.equal(await page.evaluate(() => document.activeElement.id),"keep");
  assert.ok((await page.evaluate(() => window.inputs)).some(([type,trusted]) => trusted && type.startsWith("insert")));
});

test("model-based editors receive the draft once through the event they handle", async t => {
  const {page,run,control} = await fixture(t,["beforeinput","paste"].map(type =>
    `<div id="${type}" contenteditable aria-label="Editor ${type}" style="height:40px"></div>`).join("") +
    '<div id="pm" class="ProseMirror" contenteditable aria-label="Editor observed" style="height:40px"></div>');
  await page.evaluate(() => {
    window.model = {beforeinput:[],paste:[],pasted:0};
    for (const type of ["beforeinput","paste"]) document.getElementById(type).addEventListener(type,event => {
      event.preventDefault();
      const text = event.data ?? event.clipboardData.getData("text/plain");
      window.model[type].push(text);
      event.currentTarget.innerText = text;
    });
    document.querySelector("#pm").addEventListener("paste",() => window.model.pasted++);
  });
  for (const label of ["Editor beforeinput","Editor paste","Editor observed"])
    assert.deepEqual(await run("apply",{op:"fill",ref:(await control(label)).ref,text:"One\nTwo"}),
      {ok:true,data:{status:"dispatched",action:"fill"}},label);
  assert.deepEqual(await page.evaluate(() => window.model),{beforeinput:["One\nTwo"],paste:["One\nTwo"],pasted:0});
});

test("an editor with content is never read back or changed", async t => {
  const {page,run,read,control} = await fixture(t,`<div id="a" contenteditable aria-label="Reply">PRIVATE draft</div>
    <div id="b" contenteditable aria-label="Signature"><img alt="PRIVATE" width="20" height="20"></div>
    <div id="c" contenteditable aria-label="Comment" style="height:30px"></div>`);
  const view = await read();
  assert.deepEqual(view.controls.map(item => item.label),["Comment"]);
  assert.deepEqual(summary(view.unavailable),[["editor","Reply","has_content"],["editor","Signature","has_content"]]);
  assert.doesNotMatch(JSON.stringify(view),/PRIVATE/);
  const fill = {op:"fill",ref:(await control("Comment")).ref,text:"Replacement"};
  assert.equal((await run("prepare",fill)).ok,true);
  await page.locator("#c").evaluate(el => { el.textContent = "User typed this"; });
  assert.equal((await run("apply",fill)).ok,false);
  assert.equal(await page.locator("#c").innerText(),"User typed this");
});

test("editors that refuse input report it, and placeholders do not count as content", async t => {
  const {page,run,control,read} = await fixture(t,`<div id="locked" contenteditable aria-label="Locked" style="height:30px"></div>
    <div id="slate" contenteditable aria-label="Slate"><p><span data-slate-placeholder="true" contenteditable="false">Write here</span><br></p></div>
    <div role="textbox" aria-label="Canvas editor" style="height:30px"></div>`);
  await page.locator("#locked").evaluate(el => el.addEventListener("beforeinput",e => e.preventDefault()));
  const refused = await run("apply",{op:"fill",ref:(await control("Locked")).ref,text:"Draft"});
  assert.equal(refused.ok,false);
  assert.match(refused.error,/did not accept/);
  assert.ok(await control("Slate"));
  assert.deepEqual(summary((await read()).unavailable),[["editor","Canvas editor","unsupported"]]);
});

test("a background task can fill a hidden page's editor", async t => {
  const {page,run} = await fixture(t,'<div contenteditable aria-label="Draft" style="height:40px"></div>');
  await page.evaluate(() => Object.defineProperty(document,"visibilityState",{value:"hidden"}));
  const {ref} = (await run("read",{op:"read"},true)).data.controls[0];
  assert.equal((await run("apply",{op:"fill",ref,text:"Background text"})).ok,false);
  assert.equal((await run("apply",{op:"fill",ref,text:"Background text"},true)).ok,true);
  assert.equal((await page.locator("[contenteditable]").innerText()).trim(),"Background text");
});

// Chrome holds CSS fades at their first frame while a tab is hidden. A long
// delay holds them there in a test page, which always counts as visible.
const heldFades = `<style>
  @keyframes appear { from { opacity:0 } }
  @keyframes leave { to { opacity:0 } }
  @keyframes pulse { from { opacity:0 } to { opacity:1 } }
  .transition { opacity:0; transition:opacity 1s 1000s } .transition.on { opacity:1 }
  .keyframes { animation:appear 1s 1000s backwards }
  .invisible { opacity:0 }
  .leaving { opacity:0; animation:leave 1s 1000s backwards }
  .looping { animation:pulse 1s 1000s infinite backwards }
</style>`;
async function hiddenFades(t, html, ...shadow) {
  const tools = await fixture(t, heldFades + html, ...shadow);
  await tools.page.evaluate(() => {
    document.body.getBoundingClientRect();
    for (const el of document.querySelectorAll(".transition")) { getComputedStyle(el).opacity; el.classList.add("on"); }
  });
  const hide = () => tools.page.evaluate(() => Object.defineProperty(document,"visibilityState",{value:"hidden"}));
  return {...tools,hide,labels:async () => (await tools.run("read",{op:"read"},true)).data.controls.map(item => item.label)};
}

test("a field that is still fading in is listed and filled in a hidden tab", async t => {
  const {page,run,hide,labels} = await hiddenFades(t,`<div class="transition"><label>Suburb <input id="suburb"></label></div>
    <section class="keyframes"><div class="transition"><label>Street <input></label></div></section>
    <div id="host" class="transition"></div>`,'<label>Phone <input type="tel"></label>');
  assert.deepEqual(await labels(),[]);
  await hide();
  assert.deepEqual(await labels(),["Suburb","Street","Phone"]);
  const {ref} = (await run("read",{op:"read"},true)).data.controls[0];
  assert.equal((await run("prepare",{op:"fill",ref,text:"Ryde"},true)).ok,true);
  assert.equal((await run("apply",{op:"fill",ref,text:"Ryde"},true)).ok,true);
  assert.equal(await page.locator("#suburb").inputValue(),"Ryde");
  assert.match((await run("read",{op:"text"},true)).data.text,/Suburb[\s\S]*Street/);
});

test("fields that stay, become or only flash invisible remain unlisted in a hidden tab", async t => {
  const {hide,labels} = await hiddenFades(t,`<label class="invisible">Trap <input></label>
    <label class="leaving">Closing <input></label><label class="looping">Flashing <input></label>
    <div class="invisible"><label class="transition">Covered <input></label></div>
    <div class="transition" style="visibility:hidden"><label>Unseen <input></label></div>
    <label>Shown <input></label>`);
  await hide();
  assert.deepEqual(await labels(),["Shown"]);
});

test("a password field that is still fading in protects a hidden tab", async t => {
  const {run,hide} = await hiddenFades(t,'<div class="transition"><label>Password <input type="password"></label></div><p>Account page</p>');
  await hide();
  const result = await run("read",{op:"read"},true);
  assert.equal(result.ok,false);
  assert.match(result.error,/protected field \(password\)/);
});

// Playwright reports every page it controls as visible, so its animations always
// run. Open a target it does not manage to get a tab Chrome really hides.
async function hiddenTab(t, html) {
  const cdp = await browser.newBrowserCDPSession();
  // The first tab stays in front, so the second one opens hidden behind it.
  const front = await cdp.send("Target.createTarget",{url:"about:blank"});
  const {targetId} = await cdp.send("Target.createTarget",{url:"about:blank",background:true});
  t.after(async () => { for (const target of [targetId,front.targetId]) await cdp.send("Target.closeTarget",{targetId:target}); });
  const {sessionId} = await cdp.send("Target.attachToTarget",{targetId,flatten:false});
  const replies = new Map();
  let last = 0;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    replies.set(++last,resolve);
    cdp.send("Target.sendMessageToTarget",{sessionId,message:JSON.stringify({id:last,method,params})}).catch(reject);
  });
  cdp.on("Target.receivedMessageFromTarget", event => {
    if (event.sessionId !== sessionId) return;
    const message = JSON.parse(event.message);
    if (message.method === "Fetch.requestPaused") {
      void send("Fetch.fulfillRequest",{requestId:message.params.requestId,responseCode:200,
        responseHeaders:[{name:"Content-Type",value:"text/html; charset=utf-8"}],body:Buffer.from("<!doctype html>" + html).toString("base64")});
    } else replies.get(message.id)?.(message.result);
  });
  const evaluate = async expression => {
    const {result,exceptionDetails} = await send("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});
    assert.equal(exceptionDetails,undefined);
    return result.value;
  };
  await send("Fetch.enable");
  await send("Page.navigate",{url:origin});
  for (let i = 0; i < 100 && await evaluate("location.origin + document.readyState") !== origin + "complete"; i++)
    await new Promise(resolve => setTimeout(resolve,20));
  return {evaluate,run:(phase,command) => evaluate(
    `(${operatePage.toString()})(...${JSON.stringify([origin,"session",phase,command,false,true])})`)};
}

test("Chrome holds a short fade in a tab it hides, and its fields are still listed", async t => {
  const {evaluate,run} = await hiddenTab(t,`<style>@keyframes appear { from { opacity:0 } } form { animation:appear 50ms }</style>
    <form><label>Suburb <input></label></form>`);
  await new Promise(resolve => setTimeout(resolve,400));
  assert.deepEqual(await evaluate('[document.visibilityState,getComputedStyle(document.forms[0]).opacity]'),["hidden","0"]);
  assert.deepEqual((await run("read",{op:"read"})).data.controls.map(item => item.label),["Suburb"]);
});

test("embedded frames are named by site so a missing form has an explanation", async t => {
  const {read} = await fixture(t,`<iframe title="Signup form" src="https://embed.example.net/form?token=PRIVATE" width="300" height="80"></iframe>
    <iframe src="https://hidden.example.net/" style="display:none"></iframe>`);
  const view = await read();
  assert.ok(view.reasons.includes("embedded_document"));
  assert.deepEqual(view.unavailable,[{kind:"frame",label:"Signup form",reason:"embedded_document",site:"https://embed.example.net"}]);
});
