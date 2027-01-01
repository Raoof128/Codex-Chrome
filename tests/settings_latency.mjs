// The caller already owns the inactive localhost fixture tab. Only the
// requests under test count. Setup, tab selection and DOM checks are untimed.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const settings = [
  {label:'Hours',spin:14}, {label:'Minutes',spin:0},
  {label:'Audience',option:'Friends'}, {label:'Also share',checked:false},
];
const round = n => Math.round(10*n)/10;

function summary(samples) {
  const median = key => samples.map(s => s[key]).sort((a,b) => a-b)[Math.floor(samples.length/2)];
  return {
    n:samples.length, calls:samples.reduce((n,s) => n+s.calls,0),
    medianMs:median('ms'), medianTextBytes:median('textBytes'), samples,
  };
}

function measure(start, replies) {
  const ms = round(performance.now()-start);
  let textBytes = 0;
  for (const {content} of replies) {
    for (const item of content) {
      assert.equal(item.type,'text');
      textBytes += Buffer.byteLength(item.text,'utf8');
    }
  }
  return {ms,calls:replies.length,textBytes};
}

async function setup(selected, mode) {
  await selected.evaluate(mode => {
    const partial = mode === 'partial';
    document.body.innerHTML = `
      <input role="spinbutton" aria-label="Hours" value="${partial?'14':'00'}" aria-valuemax="23">
      <input role="spinbutton" aria-label="Minutes" value="${partial?'00':'12'}" aria-valuemax="59">
      <select aria-label="Audience"><option>Just me</option><option>Friends</option></select>
      <input type="checkbox" aria-label="Also share" checked>`;
    const box = document.querySelector('input[type=checkbox]');
    if (mode === 'duplicate') box.after(box.cloneNode());
    if (mode === 'disabled') box.disabled = true;
    const audience = document.querySelector('select');
    audience.selectedIndex = partial ? 1 : 0;
    // Observe site events independently of what the tool receipt reports.
    for (const [i, el] of document.querySelectorAll('[role=spinbutton]').entries()) {
      el.onkeydown = event => {
        window.benchEvents.keys[i]++;
        const step = event.key === 'ArrowUp' ? 1 : -1;
        el.value = String(Number(el.value)+step).padStart(2,'0');
      };
    }
    audience.onchange = () => window.benchEvents.changes++;
    for (const el of document.querySelectorAll('[type=checkbox]'))
      el.onclick = () => window.benchEvents.clicks++;
  },mode);
}

export async function measureSettings({selected,sibling,call,success,version}) {
  const site = new URL(selected.url());
  assert.equal(site.protocol,'https:');
  assert.equal(site.hostname,'127.0.0.1');
  assert.equal(site.pathname,'/controls');
  const {serverVersion} = await success('tab_capabilities');
  const direct = serverVersion !== '0.15.3';
  const foreground = async () => assert.ok(await sibling.evaluate(() => !document.hidden));
  await foreground();

  async function trial(mode) {
    // Repeat the preceding successful request on the exact same DOM.
    if (mode !== 'repeat') await setup(selected,mode);
    await selected.evaluate(() => { window.benchEvents = {keys:[0,0],changes:0,clicks:0}; });
    const replies = [];
    const start = performance.now();
    let args;
    if (direct) {
      args = {expectOrigin:site.origin,settings};
    } else {
      const read = await call('tab_read');
      replies.push(read);
      assert.ok(!read.isError,read.content[0].text);
      const {origin,controls} = read.structuredContent;
      assert.equal(origin,site.origin);
      args = {fields:settings.map(({label,...value}) => {
        const rows = controls.filter(c => c.label === label);
        assert.equal(rows.length,1,label);
        return {ref:rows[0].ref,...value};
      })};
    }
    const reply = await call('tab_form',args);
    replies.push(reply);
    const timing = measure(start,replies);
    const {values,events} = await selected.evaluate(() => ({
      values:Array.from(document.querySelectorAll('input,select'),
        e => e.type === 'checkbox' ? e.checked : e.value),
      events:window.benchEvents,
    }));
    await foreground();
    if (mode === 'duplicate' || mode === 'disabled') {
      assert.ok(reply.isError,'Expected refusal for '+mode);
      assert.deepEqual(values,mode === 'duplicate' ? ['00','12','Just me',true,true] : ['00','12','Just me',true]);
      assert.deepEqual(events,{keys:[0,0],changes:0,clicks:0});
      return {refused:true,events};
    }
    assert.ok(!reply.isError,reply.content[0].text);
    const receipt = reply.structuredContent;
    assert.equal(receipt.status,'filled');
    assert.equal(receipt.done,settings.length);
    assert.equal(receipt.total,settings.length);
    assert.deepEqual(receipt.fields.map(f => f.label),settings.map(s => s.label));
    assert.deepEqual(values,['14','00','Friends',false]);
    assert.deepEqual(events,{
      keys:mode === 'all' ? [14,12] : [0,0],
      changes:mode === 'all' || !direct ? 1 : 0,
      clicks:mode === 'repeat' ? 0 : 1,
    });
    return {...timing,events};
  }

  async function delayedText(delayMs) {
    await selected.evaluate(() => { document.body.innerHTML = '<main></main>'; });
    const start = performance.now();
    const read = call('tab_read',{query:'Preview',timeoutMs:3000})
      .then(reply => ({reply,timing:measure(start,[reply])}));
    // Start the Node timer after issuing the request, avoiding background
    // renderer timer throttling. Record receipt independently of the timer.
    const reveal = delay(delayMs).then(async () => {
      await selected.evaluate(() => { document.querySelector('main').textContent = 'Preview'; });
      return round(performance.now()-start);
    });
    const [{reply,timing},actualMs] = await Promise.all([read,reveal]);
    assert.ok(!reply.isError,reply.content[0].text);
    assert.equal(reply.structuredContent.timedOut,false);
    assert.equal(reply.structuredContent.text,'Preview');
    await foreground();
    return {...timing,delayMs,actualMs};
  }

  const cases = {all:[],repeat:[],partial:[]};
  for (let i=0;i<=7;i++) {
    for (const [mode,samples] of Object.entries(cases)) {
      const sample = await trial(mode);
      if (i) samples.push(sample);
    }
  }
  const refusals = {};
  if (direct) {
    for (const mode of ['duplicate','disabled']) refusals[mode] = await trial(mode);
  }
  await delayedText(50);
  const reads = [];
  for (let i=0;i<9;i++) reads.push(await delayedText([50,160,395][i%3]));
  return {serverVersion,browser:version,route:direct?'settings':'read-and-form',
    all:summary(cases.all),partial:summary(cases.partial),repeat:summary(cases.repeat),
    delayedText:summary(reads),refusals};
}
