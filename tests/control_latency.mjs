// Run only inside shared_tab_smoke.mjs --options --latency. Measure the MCP
// client round trip, including the fixture's delay. No model is involved.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const round = value => Math.round(value * 10) / 10;

function summary(samples) {
  const ms = samples.map(s => s.ms).sort((a,b) => a-b);
  return {
    n: ms.length, calls: samples.reduce((total,s) => total+s.calls,0),
    medianMs: ms[Math.floor(ms.length/2)], minMs: ms[0], maxMs: ms.at(-1), samples,
  };
}

function control(view, label) {
  const matches = view.controls.filter(c => c.label === label);
  assert.equal(matches.length,1,label);
  assert.ok(matches[0].ref,label);
  return matches[0];
}

export async function measureControls({selected, sibling, call, success, version}) {
  const site = new URL(selected.url());
  assert.equal(site.protocol,'https:');
  assert.equal(site.hostname,'127.0.0.1');
  assert.equal(site.pathname,'/controls');
  const {serverVersion} = await success('tab_capabilities');
  const modern = serverVersion !== '0.15.2';
  const siblingActive = async () => assert.ok(await sibling.evaluate(() => !document.hidden));

  // A hidden tab can throttle its own timers. Schedule the delay in Node, but
  // start it only when the real click handler runs. Retain the observed delay.
  let delayMs;
  await selected.exposeFunction('waitForFixturePanel', () => delay(delayMs));
  async function panel(combined, ms) {
    delayMs = ms;
    await selected.evaluate(() => {
      document.body.innerHTML = '<button type="button">Open panel</button>';
      const opener = document.querySelector('button');
      opener.dataset.clicks = '0';
      opener.onclick = async () => {
        opener.dataset.clicks = String(Number(opener.dataset.clicks)+1);
        const start = performance.now();
        await window.waitForFixturePanel();
        const next = document.createElement('button');
        next.textContent = 'Next step';
        document.body.append(next);
        next.dataset.elapsed = String(performance.now()-start);
      };
    });
    const ref = control(await success('tab_read'),'Open panel').ref;
    let calls = 0;
    const send = (name, args) => { calls++; return success(name,args); };
    const start = performance.now();
    const click = await send('tab_click',combined
      ? {ref,after:'read',waitFor:'Next step',timeoutMs:3000} : {ref});
    const view = combined ? click.results[1] : await send('tab_read',{query:'Next step',timeoutMs:3000});
    const elapsed = performance.now()-start;
    assert.equal((combined ? click.results[0] : click).status,'dispatched');
    if (combined) assert.equal(view.controlState,'ready');
    else assert.equal(view.timedOut,false);
    assert.equal(calls,combined ? 1 : 2);
    const next = control(view,'Next step');
    assert.equal(next.kind,'button');
    assert.notEqual(next.ref,ref);
    const actualMs = await selected.evaluate(() => {
      const [opener, button] = document.querySelectorAll('button');
      if (opener.dataset.clicks !== '1' || button?.textContent !== 'Next step' ||
          button.disabled || !button.getClientRects().length) return null;
      return Number(button.dataset.elapsed);
    });
    assert.ok(Number.isFinite(actualMs));
    await siblingActive();
    return {delayMs,actualMs:round(actualMs),ms:round(elapsed),calls};
  }

  async function form() {
    await selected.evaluate(() => {
      document.body.innerHTML = '<input aria-label="Title"><label><input type="checkbox">Highlight</label>';
    });
    const before = await success('tab_read');
    const fields = [{ref:control(before,'Title').ref,text:'Trial'}, {ref:control(before,'Highlight').ref,checked:true}];
    const start = performance.now();
    const reply = await call('tab_form',{fields,after:'both'});
    const elapsed = performance.now()-start;
    assert.ok(!reply.isError,reply.content[0]?.text);
    const [receipt,view] = reply.content.filter(c => c.type==='text').map(c => JSON.parse(c.text).result);
    assert.equal(receipt.status,'filled');
    assert.equal(receipt.done,2);
    assert.equal(reply.content.filter(c => c.type==='image' && c.data?.length).length,1);
    assert.equal(control(view,'Highlight').checked,true);
    assert.notEqual(control(view,'Title').ref,fields[0].ref);
    assert.notEqual(control(view,'Highlight').ref,fields[1].ref);
    assert.deepEqual(await selected.evaluate(() => Array.from(document.querySelectorAll('input'),
      e => e.type === 'checkbox' ? e.checked : e.value)),['Trial',true]);
    await siblingActive();
    return {ms:round(elapsed),calls:1};
  }

  // Discard one warm-up per path. Alternate order within pairs so each
  // delay is exercised on both paths under comparable load.
  const separate = [], combined = [], forms = [];
  await panel(false,50);
  if (modern) await panel(true,50);
  for (let i=0;i<9;i++) {
    const ms = [50,160,395][i%3];
    if (modern && i%2) combined.push(await panel(true,ms));
    separate.push(await panel(false,ms));
    if (modern && !(i%2)) combined.push(await panel(true,ms));
  }
  await form();
  for (let i=0;i<5;i++) forms.push(await form());
  console.log(JSON.stringify({controlLatency:{serverVersion,browser:version,
    separate:summary(separate), ...(modern ? {combined:summary(combined)} : {}), form:summary(forms)}}));
}
