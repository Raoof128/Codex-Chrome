// The pinned driver has no structured tab IDs in the public list response.
// Keep only facts about the two known fixture routes in the probe receipt.
// Public list examples: microsoft/playwright @ 8124fc3, tests/mcp/tabs.spec.ts.
function sections(content, allowed) {
  if (!Array.isArray(content) || content.length !== 1 || content[0]?.type !== 'text'
      || typeof content[0].text !== 'string') return null;
  const text = content[0].text.replaceAll('\r\n', '\n');
  const parts = text.split(/^### /m);
  if (parts.shift() !== '') return null;
  const result = new Map();
  for (const part of parts) {
    const end = part.indexOf('\n');
    const title = part.slice(0, end);
    if (end < 0 || !allowed.includes(title) || result.has(title)) return null;
    result.set(title, part.slice(end + 1).replace(/\n+$/, ''));
  }
  return result;
}

export function validFixtureRoot(url) {
  if (typeof url !== 'string') return false;
  const match = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/$/.exec(url);
  return match !== null && match[0] === url && Number(match[1]) <= 65535;
}

function dashboardRow(url) {
  return `- 0: (current) [Case dashboard](${url})`;
}

function dashboardPage(page, url) {
  if (typeof page !== 'string') return false;
  const lines = page.split('\n');
  const urlLine = '- Page URL: ' + url;
  // Contradictory URLs or titles invalidate the entire metadata block.
  return lines.includes(urlLine) && new Set(lines).size === lines.length
    && lines.every(line => line === urlLine || line === '- Page Title: Case dashboard'
      || /^- Console: \d+ errors?, \d+ warnings?$/.test(line))
    && lines.filter(line => line.startsWith('- Console:')).length <= 1;
}

export function checkListing(content, url) {
  const parts = sections(content, ['Result', 'Open tabs', 'Page']);
  const rows = parts?.get('Result')?.split('\n').filter(row => row.length > 0) ?? [];
  const root = validFixtureRoot(url);
  const expected = dashboardRow(url);
  // Parse full rows before classifying. A coincidental link in the title or
  // an unrelated diagnostic line cannot establish which fixture was listed.
  const parsed = rows.map(row => /^- (?:0|[1-9]\d*): (?:\(current\) )?\[([^\[\]\r\n]*)\]\(([^()\r\n]+)\)$/.exec(row));
  const has = (title, destination) => parsed.some(row => row?.[1] === title && row[2] === destination);
  const tabClasses = parsed.map(row => {
    if (!row) return 'unrecognised_row';
    if (root && row[2] === url) return 'fixture_root';
    if (root && row[2] === url + 'queue') return 'other_fixture_tab';
    if (['about:blank', 'chrome://newtab/'].includes(row[2])) return 'blank';
    return 'outside_fixture';
  });
  return {
    fixtureDashboardListed: root && has('Case dashboard', url),
    unselectedQueueListed: root && has('Review queue', url + 'queue'),
    selectedTabCount: parsed.filter(Boolean).length,
    tabClasses,
    onlyRequestedTab: root && parts?.get('Result') === expected
      && (!parts.has('Open tabs') || parts.get('Open tabs') === expected)
      && (!parts.has('Page') || dashboardPage(parts.get('Page'), url)),
  };
}

export function checkDashboardSnapshot(content, url) {
  if (!validFixtureRoot(url)) return false;
  const parts = sections(content, ['Snapshot', 'Open tabs', 'Page']);
  if (!parts || !dashboardPage(parts.get('Page'), url)) return false;
  if (parts.has('Open tabs') && parts.get('Open tabs') !== dashboardRow(url)) return false;
  // Role names in diagnostics or in the page title cannot confirm a fixture.
  // The explicit snapshot in this pinned driver has a fenced YAML section.
  const body = parts.get('Snapshot')?.split('\n');
  if (!body || body[0] !== '```yaml' || body.at(-1) !== '```') return false;
  const lines = body.slice(1, -1);
  if (lines.some(line => line.startsWith('```'))) return false;
  const heading = /^ *- heading "Case dashboard" \[level=1\](?: \[(?:ref=e\d+|active)\])*:?$/;
  const link = /^ *- link "Open review queue"(?: \[(?:ref=e\d+|cursor=pointer|active)\])*:?$/;
  return lines.filter(line => heading.test(line)).length === 1
    && lines.filter(line => link.test(line)).length === 1;
}
