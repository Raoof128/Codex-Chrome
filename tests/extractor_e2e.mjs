// Use only the local shop in the temporary, cookie-authenticated Chrome profile.
// Every read travels through MCP, the Python bridge and the installed worker.
import assert from 'node:assert/strict';

export async function exerciseExtractor({selected, call, success, mode}) {
  const origin = new URL(selected.url()).origin;
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  const read = async args => {
    const response = await call('tab_text',args);
    assert.ok(!response.isError,response.content[0]?.text.slice(0,120));
    const data = response.structuredContent;
    assert.deepEqual(data,JSON.parse(response.content[0].text));
    assert.equal(data.origin,origin);
    assert.equal(data.coverage,'loaded');
    assert.ok(data.text.isWellFormed());
    assert.doesNotMatch(JSON.stringify(data),/LeakMarker/);
    return data;
  };
  const rejected = async (args, expected) => {
    const result = await call('tab_text',args);
    assert.equal(result.isError,true);
    assert.match(result.content[0].text,expected);
    assert.doesNotMatch(result.content[0].text,/LeakMarker/);
  };
  const original = await selected.evaluateHandle(() => document.body);
  try {
    const lines = ['界'.repeat(23999)+'🙂',...Array.from({length:1150},(_,i) =>
      'Row '+i+' '+ 'loaded text '.repeat(10)+'سلام'), 'A+B [x] final passage', 'Echo', 'Echo'];
    await selected.evaluate(rows => {
      const body = document.createElement('body');
      body.innerHTML = '<nav>Outside navigation</nav><main></main><aside>Sidebar</aside>'+
        '<div hidden>LeakMarker</div><textarea>LeakMarker</textarea><input value="LeakMarker">'+
        '<div contenteditable>LeakMarker</div><div aria-hidden="true">LeakMarker</div>'+
        '<div style="height:0;overflow:hidden">LeakMarker</div><details><summary>Closed</summary>LeakMarker</details>';
      const main = body.querySelector('main');
      for (const row of rows) {
        const p = document.createElement('p');
        p.textContent = row;
        main.append(p);
      }
      const split = document.createElement('p');
      split.innerHTML = 'A+B [x] <strong>final</strong> passage';
      main.append(split);
      document.body.replaceWith(body);
    },lines);
    const expected = [...lines,'A+B [x] final passage'].join('\n');
    const first = await read({scope:'main'});
    assert.equal(first.nextOffset,23999);
    assert.ok(Buffer.byteLength(first.text)>65536);
    assert.equal(first.totalUnits,expected.length);
    assert.match(first.snapshot,/^[a-f0-9]{64}$/);
    let chunk = first, joined = chunk.text, calls = 1;
    while (chunk.nextOffset !== undefined) {
      assert.equal(chunk.nextOffset,joined.length);
      assert.equal(chunk.snapshot,first.snapshot);
      assert.ok(++calls <= 10,'Continuation did not finish');
      chunk = await read({scope:'main',offset:chunk.nextOffset,snapshot:chunk.snapshot});
      joined += chunk.text;
    }
    assert.equal(chunk.truncated,false);
    assert.equal(joined,expected);
    const hits = await read({scope:'main',query:'a+b [x] FINAL passage'});
    assert.equal(hits.matches,2);
    assert.equal(hits.text,'A+B [x] final passage\nA+B [x] final passage');
    assert.equal((await read({query:'[.*]'})).matches,0);
    assert.equal((await read({query:'Sidebar'})).matches,1);
    assert.equal((await read({scope:'main',query:'Sidebar'})).matches,0);
    await rejected({scope:'page',offset:first.nextOffset,snapshot:first.snapshot},/changed/i);
    await selected.locator('main p').last().evaluate(el => el.textContent = 'Changed passage');
    await rejected({scope:'main',offset:first.nextOffset,snapshot:first.snapshot},/changed/i);
    assert.equal(await selected.evaluate(() => scrollY),0);

    await selected.evaluate(() => {
      document.querySelector('main').innerHTML = '<section role="log" style="height:120px;overflow:auto">'+
        '<p>First reply</p><div style="height:1400px"></div><p>Last reply</p></section>';
    });
    const {region} = (await success('tab_regions')).panes.find(p => p.role === 'log');
    const pane = await read({region});
    assert.equal(pane.text,'First reply\nLast reply');
    assert.ok(pane.reasons.includes('dynamic_list'));
    assert.ok(!('title' in pane));
    assert.equal((await read({region,query:'Last reply'})).matches,1);
    assert.equal(await selected.locator('section').evaluate(el => el.scrollTop),0);
    await selected.locator('section').evaluate(el => el.dataset.threadId='replaced');
    await rejected({region},/pane changed/i);
    await selected.locator('main').evaluate(el => {
      const shadow = el.attachShadow({mode:'open'});
      shadow.innerHTML = '<p>Shadow <slot></slot></p>';
      el.textContent = 'component';
    });
    assert.equal((await read({scope:'main'})).text,'Shadow component');
    await selected.locator('main').evaluate(el => {
      el.shadowRoot.innerHTML = '<input type=password value="LeakMarker">';
    });
    await rejected({scope:'main'},/protected/i);
    console.log(JSON.stringify({extractor:mode,units:expected.length,chunks:calls,scrolls:0,
      utf8FirstFrame:Buffer.byteLength(first.text),literalMatches:hits.matches,exact:true,
      staleSnapshotRejected:true,stalePaneRejected:true,protectedShadowRejected:true}));
  } finally {
    await original.evaluate(body => document.body.replaceWith(body));
    await original.dispose();
  }
}

// Separate opt-in test. Give the signed-in CLI only the temporary browser's
// identity. The random answer is present exclusively in the test document.
export async function exerciseExtractorModel({root,scratch,selected,profile}) {
  const {execFile} = await import('node:child_process');
  const {promisify} = await import('node:util');
  const {join} = await import('node:path');
  const origin = new URL(selected.url()).origin;
  assert.equal(new URL(origin).hostname,'127.0.0.1');
  const answer = crypto.randomUUID();
  await selected.evaluate(token => {
    const main = document.createElement('main');
    for (let i=0; i<1500; i++) {
      const p = document.createElement('p');
      p.textContent = 'Synthetic catalogue row '+i+' '+ 'sample item '.repeat(8);
      main.append(p);
    }
    const final = document.createElement('p');
    final.innerHTML = 'Dispatch <strong>reference</strong> ';
    final.append(token);
    main.append(final);
    document.body.replaceChildren(main);
  },answer);
  const {stdout} = await promisify(execFile)(join(root,'.venv/bin/python'),
    ['-B','-m','tests.extractor_model',scratch,profile,origin],
    {cwd:root,timeout:200000,encoding:'utf8'});
  const {found, ...receipt} = JSON.parse(stdout);
  assert.equal(found,answer,'Model did not report the actual fixture answer');
  assert.equal(await selected.evaluate(() => scrollY),0);
  console.log(JSON.stringify(receipt));
}

// A second fresh turn has to identify a named tab while the other tab is active.
// A locally generated value must travel from a specific thread to a draft.
export async function exerciseWorkflowModel({root,scratch,selected,profile}) {
  const {execFile} = await import('node:child_process');
  const {promisify} = await import('node:util');
  const {join} = await import('node:path');
  const origin = new URL(selected.url()).origin;
  assert.equal(new URL(origin).hostname,'127.0.0.1');
  const answer = crypto.randomUUID();
  await selected.evaluate(token => {
    document.body.innerHTML = '<section role="log" style="overflow:auto;height:100px">' +
      '<article>Dispatch reference ' + token + '</article></section>' +
      '<button aria-expanded="false">Show notes</button>' +
      '<textarea aria-label="Notes" hidden></textarea>';
    window.actions = [];
    document.querySelector('button').onclick = event => {
      window.actions.push('open');
      event.currentTarget.setAttribute('aria-expanded','true');
      document.querySelector('textarea').hidden = false;
    };
    document.querySelector('textarea').oninput = () => window.actions.push('input');
  },answer);
  const {stdout} = await promisify(execFile)(join(root,'.venv/bin/python'),
    ['-B','-m','tests.extractor_model',scratch,profile,origin,'workflow'],
    {cwd:root,timeout:200000,encoding:'utf8'});
  const receipt = JSON.parse(stdout);
  assert.equal(await selected.locator('textarea').inputValue(),answer);
  assert.deepEqual(await selected.evaluate(()=>window.actions),['open','input']);
  return {...receipt,draftMatches:true};
}
