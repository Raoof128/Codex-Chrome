// End-to-end check against public pages, separate from the offline test suite.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';

const client = new Client({ name: 'automatic-browser-public-check', version: '1' });
const command = fileURLToPath(new URL('../companion', import.meta.url));
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(name + ' failed: ' + result.content[0].text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result.structuredContent;
}

try {
  await client.connect(new StdioClientTransport({ command, args: ['browser-mcp'] }));
  const example = await call('browser_open', { url: 'https://www.iana.org/help/example-domains' });
  assert.match(example.title, /Example Domains/i);
  const reserved = example.links.find(link => /IANA-managed Reserved Domains/i.test(link.label));
  assert.ok(reserved, 'Expected the IANA-managed Reserved Domains link');
  const destination = await call('browser_follow', { ref: reserved.ref });
  assert.equal(destination.url, 'https://www.iana.org/domains/reserved');
  assert.match(destination.title, /Reserved Domains/i);
  assert.match(destination.text, /example\.org/i);
  const back = await call('browser_back');
  assert.equal(back.url, example.url);
  assert.equal(back.title, example.title);
  assert.deepEqual(await call('browser_close'), { closed: true });
  console.log('Passed public Chrome navigation: IANA Example Domains → Reserved Domains → back → close.');

  const python = await call('browser_open', { url: 'https://www.python.org/' });
  assert.equal(new URL(python.url).hostname, 'www.python.org');
  const form = python.searches.find(item => /search/i.test(item.label));
  assert.ok(form, 'Expected the Python.org site search form');
  const results = await call('browser_search', { ref: form.ref, query: 'asyncio' });
  const searchUrl = new URL(results.url);
  assert.equal(searchUrl.origin, 'https://www.python.org');
  assert.equal(searchUrl.pathname, '/search/');
  assert.equal(searchUrl.searchParams.get('q'), 'asyncio');

  // Following a result and verifying the version on the release page distinguishes
  // a real result set from a page that merely echoes the search string.
  const release = results.links.find(item => /^Python 3\.\d+\.\d+$/.test(item.label));
  assert.ok(release, 'Expected a versioned Python release among the search results');
  const detail = await call('browser_follow', { ref: release.ref });
  const version = release.label.slice('Python '.length);
  const expected = 'https://www.python.org/downloads/release/python-' + version.replaceAll('.', '') + '/';
  assert.equal(detail.url, expected);
  assert.ok(detail.title.includes(release.label), 'Release title should match its search result');
  assert.ok(detail.text.includes(release.label), 'Release content should include the same version');
  assert.deepEqual(await call('browser_close'), { closed: true });
  console.log('Passed public Chrome search: Python.org → asyncio results → verified release ' + version + ' → close.');
} finally {
  await client.close();
}
