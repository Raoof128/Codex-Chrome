import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { checkFixtureService } from '../../spikes/connection/selected_tab.mjs';

test('preflight accepts only the current local fixture instance before pairing', async () => {
  const id = 'a'.repeat(32);
  let requests = 0;
  const server = createServer((req, res) => {
    requests++;
    assert.equal(req.method, 'HEAD');
    assert.equal(req.url, '/.well-known/companion-fixture');
    assert.ok(!JSON.stringify(req.headers).includes(id));
    if (requests === 3) res.writeHead(302, { Location: '/elsewhere' }).end();
    else if (requests === 4) res.writeHead(204, { 'X-Companion-Fixture': [id, id] }).end();
    else res.writeHead(204, { 'X-Companion-Fixture': id }).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  try {
    await checkFixtureService(url, id);
    await assert.rejects(checkFixtureService(url, 'b'.repeat(32)), /does not match/);
    await assert.rejects(checkFixtureService(url, id), /does not match/);
    await assert.rejects(checkFixtureService(url, id), /does not match/);
    await assert.rejects(checkFixtureService(url, undefined), /started or restored/);
    assert.equal(requests, 4);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  await assert.rejects(checkFixtureService(url, id), /unavailable/);
});
