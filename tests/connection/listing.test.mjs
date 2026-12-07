import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDashboardSnapshot, checkListing } from '../../spikes/connection/listing.mjs';
import { readSelectedDashboard } from '../../spikes/connection/selected_tab.mjs';

const url = 'http://127.0.0.1:12345/';
const dashboard = `- 0: (current) [Case dashboard](${url})`;
const queue = `- 1: [Review queue](${url}queue)`;
const parse = text => checkListing([{ type: 'text', text }], url);

test('accepts exactly the requested synthetic tab, including repeated metadata', () => {
  assert.ok(parse('### Result\n' + dashboard).onlyRequestedTab);
  const repeated = parse(`### Result\n${dashboard}\n### Open tabs\n${dashboard}\n### Page\n- Page URL: ${url}`);
  assert.ok(repeated.onlyRequestedTab);
  assert.equal(repeated.selectedTabCount, 1);
});

test('rejects unexpected entries and conflicting metadata', () => {
  const second = parse(`### Result\n${dashboard}\n${queue}`);
  assert.equal(second.onlyRequestedTab, false);
  assert.ok(second.unselectedQueueListed);
  assert.equal(parse(`### Result\n${dashboard}\n### Open tabs\n${queue}`).onlyRequestedTab, false);
  assert.equal(parse(`### Result\n${dashboard}\n### Page\n- Page URL: ${url}queue`).onlyRequestedTab, false);
});

test('fails closed on ambiguous, malformed or unknown output', () => {
  for (const body of ['', '### Result\n' + queue, `### Result\n${dashboard}\ninvalid`,
                      `### Result\n${dashboard}\n### Result\n${dashboard}`,
                      `### Result\n${dashboard}\n### Unknown\nextra`]) {
    assert.equal(parse(body).onlyRequestedTab, false);
  }
  assert.equal(checkListing([{ type: 'image' }], url).onlyRequestedTab, false);
});

test('requires every repeated page URL and title to agree unambiguously', () => {
  const start = `### Result\n${dashboard}\n### Page\n- Page URL: ${url}`;
  for (const suffix of [`\n- Page URL: ${url}`, `\n- Page URL: ${url}queue`,
                        '\n- Page Title: Review queue', '\nanother metadata line']) {
    assert.equal(parse(start + suffix).onlyRequestedTab, false);
  }
  const valid = start + '\n- Page Title: Case dashboard';
  assert.equal(parse(valid.replaceAll('\n', '\r\n')).onlyRequestedTab, true);
});

test('reports only recognised whole rows and keeps hidden destinations out of receipts', () => {
  const privateText = 'private-synthetic-value';
  const body = `### Result\ndiagnostic [Case dashboard](${url})\n- 0: [${privateText}](https://example.test/)`;
  const report = parse(body);
  assert.equal(report.fixtureDashboardListed, false);
  assert.equal(report.onlyRequestedTab, false);
  assert.equal(report.selectedTabCount, 1);
  assert.deepEqual(report.tabClasses, ['unrecognised_row', 'outside_fixture']);
  assert.equal(JSON.stringify(report).includes(privateText), false);
  assert.equal(checkListing(undefined, url).onlyRequestedTab, false);
  assert.equal(checkListing([{ type: 'text' }], url).onlyRequestedTab, false);
});

const block = text => [{ type: 'text', text }];
const page = `### Page\n- Page URL: ${url}\n- Page Title: Case dashboard`;
const roles = '- main [ref=e1]:\n  - heading "Case dashboard" [level=1] [ref=e2]\n'
  + '  - link "Open review queue" [ref=e3] [cursor=pointer]:\n    - /url: /queue';
const snapshotText = [page, '### Snapshot', '```yaml', roles, '```'].join('\n');

test('accepts the selected dashboard from a single fixture snapshot', () => {
  assert.equal(checkDashboardSnapshot(block(snapshotText), url), true);
});

test('rejects snapshot evidence from conflicting metadata, prose or multiple documents', () => {
  const bodies = [
    snapshotText.replace('Case dashboard\n###', 'Review queue\n###'),
    snapshotText.replace('### Snapshot', `- Page URL: ${url}queue\n### Snapshot`),
    snapshotText.replace('### Snapshot', `### Open tabs\n${dashboard}\n${queue}\n### Snapshot`),
    snapshotText.replace('### Snapshot', '### Result'),
    snapshotText.replace('  - link "Open review queue"', '  - paragraph: link "Open review queue"'),
    snapshotText.replace('  - heading "Case dashboard"', '  - paragraph: heading "Case dashboard"'),
    snapshotText.replace('  - link', '  - heading "Case dashboard" [level=1]\n  - link'),
    snapshotText.replace('yaml\n', 'text\n'),
  ];
  for (const body of bodies) assert.equal(checkDashboardSnapshot(block(body), url), false);
  assert.equal(checkDashboardSnapshot([...block(snapshotText), ...block(snapshotText)], url), false);
});

test('rejects alternate fixture URLs at the shared entry point', async () => {
  for (const bad of [url + 'queue', url + '#fixture', 'http://127.0.0.1:70000/', 'https://example.test/']) {
    assert.equal(checkListing(block(`### Result\n- 0: (current) [Case dashboard](${bad})`), bad).onlyRequestedTab, false);
    const client = { callTool: () => assert.fail('unexpected tool call for invalid fixture') };
    await assert.rejects(readSelectedDashboard(client, bad, {}), /Invalid fixture URL/);
  }
});

test('a listing refusal or error makes zero snapshot calls', async () => {
  const badListings = [
    { content: block(`### Result\n${dashboard}\n${queue}`) },
    { content: block(`### Result\n${dashboard}\n${page}\n- Page Title: Review queue`) },
    { content: block(`### Result\n${dashboard}`), isError: true },
    { content: block(`### Result\n${dashboard}`), structuredContent: {} },
    { content: [] },
  ];
  for (const listing of badListings) {
    const calls = [];
    const client = { callTool: async request => { calls.push(request); return listing; } };
    const report = {};
    await assert.rejects(readSelectedDashboard(client, url, report));
    assert.deepEqual(calls, [{ name: 'browser_tabs', arguments: { action: 'list' } }]);
    assert.equal(report.stage, 'human_tab_selection');
    assert.equal(report.verifiedDashboard, undefined);
  }
});

test('the supervised entry point reads exactly once after an accepted listing', async () => {
  for (const expected of [true, false]) {
    const calls = [];
    const replies = [
      { content: block(`### Result\n${dashboard}`) },
      { content: block(expected ? snapshotText : snapshotText.replace(url, url + 'queue')) },
    ];
    const client = { callTool: async request => { calls.push(request); return replies.shift(); } };
    const report = {};
    if (expected) await readSelectedDashboard(client, url, report);
    else await assert.rejects(readSelectedDashboard(client, url, report));
    assert.equal(report.verifiedDashboard, expected);
    assert.deepEqual(calls, [
      { name: 'browser_tabs', arguments: { action: 'list' } },
      { name: 'browser_snapshot', arguments: {} },
    ]);
  }
});
