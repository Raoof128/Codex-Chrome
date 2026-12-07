// A controlled comparison of two documents that have the same title and URL.
// Both tabs belong to this disposable harness and contain only synthetic text.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { checkDashboardSnapshot, checkListing } from './listing.mjs';
import { readSelectedDashboard } from './selected_tab.mjs';

const cli = fileURLToPath(new URL('./node_modules/@playwright/mcp/cli.js', import.meta.url));

async function run() {
  const work = await mkdtemp('/tmp/cc-identity-');
  const documents = [];
  const server = createServer((request, response) => {
    const expectedHost = '127.0.0.1:' + server.address().port;
    if (request.headers.host !== expectedHost || request.url !== '/' || request.method !== 'GET') {
      response.writeHead(404).end();
      return;
    }
    // The server-side ledger is the test oracle. A view ID distinguishes renderings
    // of this controlled page; it has no authority outside this fixture.
    const id = randomUUID();
    documents.push(id);
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'",
      'X-Content-Type-Options': 'nosniff' });
    response.end(`<!doctype html><title>Case dashboard</title><main><h1>Case dashboard</h1>
      <h2>Fixture document ${id}</h2><a href="/queue">Open review queue</a></main>`);
  });
  const client = new Client({ name: 'controlled-document-identity', version: '0.1' });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const url = origin + '/';
    const transport = new StdioClientTransport({
      command: process.execPath, cwd: work, stderr: 'ignore',
      env: { PATH: process.env.PATH, HOME: work, TMPDIR: work },
      args: [cli, '--browser', 'chrome', '--isolated', '--headless', '--sandbox',
        '--no-webmcp', '--codegen', 'none', '--image-responses', 'omit',
        '--output-dir', work, '--allowed-origins', origin],
    });
    await client.connect(transport);
    const call = async (name, args) => {
      const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 15000 });
      if (response.isError || !response.content.every(part => part.type === 'text')) {
        throw Error('Driver did not return the expected synthetic text');
      }
      return response.content;
    };
    const listing = async () => checkListing(await call('browser_tabs', { action: 'list' }), url);
    const readCurrentDocument = async () => {
      const content = await call('browser_snapshot', {});
      assert.ok(checkDashboardSnapshot(content, url), 'Expected strict dashboard snapshot');
      const text = content.map(part => part.text).join('\n');
      const matches = [...text.matchAll(/heading "Fixture document ([a-f0-9-]{36})"/g)];
      assert.equal(matches.length, 1, 'Expected one document marker in the accessibility snapshot');
      assert.ok(text.includes(`- Page URL: ${url}\n`), 'Expected fixture URL');
      return { marker: matches[0][1], shape: {
        textBlocks: content.length, sections: [...text.matchAll(/^### (.+)$/gm)].map(m => m[1]),
        fences: [...text.matchAll(/^```([a-z]+)$/gm)].map(m => m[1]),
        pageMetadata: [...text.matchAll(/^- (Page [A-Za-z]+): /gm)].map(m => m[1]),
      } };
    };

    await call('browser_navigate', { url });
    const firstListing = await listing();
    assert.equal(firstListing.onlyRequestedTab, true, 'Healthy single-tab listing must pass');
    const supervised = {};
    await readSelectedDashboard(client, url, supervised);
    assert.equal(supervised.verifiedDashboard, true);
    const first = await readCurrentDocument();
    assert.equal(documents.length, 1);
    assert.equal(first.marker, documents[0]);
    assert.equal((await readCurrentDocument()).marker, first.marker, 'Same document must retain its marker');

    await call('browser_tabs', { action: 'new', url });
    const two = await listing();
    assert.equal(two.selectedTabCount, 2);
    assert.equal(two.onlyRequestedTab, false, 'Two identical tabs must fail the single-tab check');
    // Remove only the initial harness-owned page. The survivor inherits its ordinal.
    await call('browser_tabs', { action: 'close', index: 0 });
    assert.equal((await listing()).onlyRequestedTab, true);
    const replacement = await readCurrentDocument();
    assert.equal(documents.length, 2);
    assert.equal(replacement.marker, documents[1]);
    assert.notEqual(replacement.marker, first.marker, 'Old binding must reject replacement');
    return { status: 'passed', completedAt: new Date().toISOString(), server: client.getServerVersion(),
      environment: 'fresh isolated sandboxed Chrome, fixture-only, Playwright MCP stdio',
      actualSelectionReaderAcceptedFixture: true, singleDashboardAccepted: true, twoIdenticalTabsRejected: true, originalReadStable: true,
      replacementPassedTitleUrlAndOrdinal: true, replacementFailedOriginalDocumentMatch: true,
      independentlyIssuedDocuments: documents.length, snapshotFormat: first.shape,
      existingProfileTested: false, grantsIssued: 0 };
  } finally {
    try { await client.close(); } finally {
      server.closeAllConnections();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await rm(work, { recursive: true, force: true });
    }
  }
}

run().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
  console.error('Fixture identity check failed:', error.message);
  process.exitCode = 1;
});
