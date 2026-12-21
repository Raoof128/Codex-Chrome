// Probe an owned, isolated local Chrome. No attach or user-browser mode exists here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { RetirementSlot } from './retirement-slot.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const holdDeadline = 1500;
const retirementDeadline = 7500;
const browserPath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

class WireObserver extends StdioClientTransport {
  constructor(params, label, records, elapsed) {
    super(params);
    this.record = (type, data) => records.push({ type, generation: label, ms: elapsed(), ...data });
  }

  async send(message, options) {
    if (message.method === 'tools/call') this.record('dispatch', { name: message.params.name });
    await super.send(message, options);
    if (message.method === 'notifications/cancelled') this.record('cancel_sent', {});
  }
}

function processTable() {
  // Read executable names and process relationships only. Do not collect command lines or environments.
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,pgid=,comm='],
    { encoding: 'utf8', timeout: 1000, maxBuffer: 4 * 1024 * 1024 });
  return rows.split('\n').flatMap(line => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    return m ? [{ pid: +m[1], parent: +m[2], group: +m[3], exe: m[4] }] : [];
  });
}

function processObserver(pid) {
  const pids = new Set([pid]), ownedGroups = new Set();
  let sawBrowser = false;
  function sample() {
    const rows = processTable();
    let size;
    do {
      size = pids.size;
      for (const row of rows) {
        if (!pids.has(row.pid) && !pids.has(row.parent) && !ownedGroups.has(row.group)) continue;
        pids.add(row.pid);
        // A private group is only accepted when its leader was already observed in our process tree.
        if (row.pid === row.group) ownedGroups.add(row.group);
        if (row.exe === browserPath) sawBrowser = true;
      }
    } while (size !== pids.size);
    return rows.filter(row => pids.has(row.pid)).length;
  }
  return { sample, get sawBrowser() { return sawBrowser; }, get count() { return pids.size; } };
}

async function closeAndObserve(client, observer) {
  assert.ok(observer.sawBrowser, 'Missing owned browser process');
  const start = performance.now();
  await client.close();
  let consecutiveEmpty = 0;
  while (performance.now() - start < retirementDeadline) {
    consecutiveEmpty = observer.sample() === 0 ? consecutiveEmpty + 1 : 0;
    if (consecutiveEmpty === 2) return true;
    await delay(50);
  }
  return false;
}

async function main() {
  assert.equal(process.platform, 'darwin');
  const working = await mkdtemp('/tmp/cc-retire-');
  const evidenceBase = path.resolve(here, '../../evidence/connection');
  await mkdir(evidenceBase, { recursive: true });
  const evidence = await mkdtemp(path.join(evidenceBase, 'retirement-'));
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  const events = [];
  const mark = (type, extra = {}) => events.push({ type, ms: elapsed(), ...extra });
  const report = { scope: 'sandboxed owned headless Chrome; read-only HTTP fixture',
    startedAt: new Date().toISOString(), holdDeadlineMs: holdDeadline,
    retirementDeadlineMs: retirementDeadline, status: 'failed', events };
  let holdSeenResolve;
  const holdSeen = new Promise(resolve => { holdSeenResolve = resolve; });
  const sockets = new Set();
  let holdRequests = 0, holdResponses = 0;
  const server = createServer((req, res) => {
    if (req.headers.host !== server.address().address + ':' + server.address().port ||
        req.method !== 'GET' || !['/', '/hold'].includes(req.url)) {
      res.writeHead(404); res.end(); return;
    }
    if (req.url === '/hold') {
      holdRequests++;
      mark('fixture_received_pending_read');
      holdSeenResolve();
      // No headers or body are sent. The endpoint has no mutating operations.
      const guard = setTimeout(() => {
        holdResponses++;
        res.writeHead(504); res.end();
        mark('fixture_watchdog_fired');
      }, 15000);
      res.once('close', () => { clearTimeout(guard); mark('fixture_read_connection_closed'); });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'" });
    res.end('<!doctype html><title>Retirement fixture</title><main><h1>Retirement fixture</h1></main>');
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  const clients = [];
  let stage = 'environment';
  try {
    report.versions = { node: process.version,
      chrome: execFileSync(browserPath, ['--version'], { encoding: 'utf8' }).trim(),
      macOS: execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim() };
    for (const name of ['@modelcontextprotocol/sdk', '@playwright/mcp', 'playwright-core']) {
      report.versions[name] = JSON.parse(await readFile(path.join(here, 'node_modules', name,
        'package.json'), 'utf8')).version;
    }
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    async function generation(label) {
      const dir = path.join(working, label);
      await mkdir(dir);
      const transport = new WireObserver({
        command: process.execPath, cwd: dir, env: { HOME: dir, TMPDIR: dir, PATH: process.env.PATH },
        stderr: 'ignore', args: [path.join(here, 'node_modules/@playwright/mcp/cli.js'),
          '--browser', 'chrome', '--isolated', '--headless', '--sandbox', '--no-webmcp',
          '--allowed-origins', origin, '--codegen', 'none', '--snapshot-mode', 'none',
          '--image-responses', 'omit', '--output-dir', dir, '--timeout-navigation', '12000'],
      }, label, events, elapsed);
      const client = new Client({ name: 'fixture-retirement-probe', version: '0.1.0' });
      clients.push(client);
      await client.connect(transport, { timeout: 6000 });
      assert.ok(transport.pid > 1);
      const slot = new RetirementSlot();
      const observe = processObserver(transport.pid);
      const navigate = (route, timeout) => slot.read(async () => {
        const result = await client.callTool({ name: 'browser_navigate', arguments: { url: origin + route } },
          undefined, { timeout });
        assert.equal(result.isError ?? false, false);
        return result.content.some(part => part.type === 'text' && part.text.includes('Retirement fixture'));
      });
      return { slot, observe, client, navigate };
    }
    stage = 'warmup';
    const old = await generation('old');
    assert.equal(await old.navigate('/', 8000), true);
    old.observe.sample();
    assert.ok(old.observe.sawBrowser);
    stage = 'pending_read';
    const sent = performance.now();
    const pending = old.navigate('/hold', holdDeadline).then(
      () => ({ timedOut: false }), error => ({ timedOut: error.code === ErrorCode.RequestTimeout }));
    await Promise.race([holdSeen, pending.then(() => { throw new Error('Read did not reach fixture'); })]);
    const rejectSecond = async (label) => {
      const before = events.filter(e => e.type === 'dispatch').length;
      await assert.rejects(old.navigate('/', 1000), /Slot unavailable/);
      assert.equal(events.filter(e => e.type === 'dispatch').length, before);
      mark('dispatch_refused_locally', { phase: label, oldGenerationToolCalls: before });
    };
    await rejectSecond('in_flight');
    assert.equal((await pending).timedOut, true);
    report.observedDeadlineMs = Math.round(performance.now() - sent);
    assert.ok(report.observedDeadlineMs >= holdDeadline - 100 && report.observedDeadlineMs < holdDeadline + 2000);
    assert.equal(holdResponses, 0);
    assert.equal(old.slot.phase, 'quarantined');
    mark('client_deadline_reported');
    await rejectSecond('quarantined');
    assert.ok(old.observe.sample() >= 2);
    stage = 'retire_old';
    const retiring = old.slot.retire(() => closeAndObserve(old.client, old.observe));
    await rejectSecond('retiring');
    await retiring;
    await rejectSecond('retired');
    assert.equal(holdRequests, 1);
    assert.equal(holdResponses, 0);
    assert.ok(events.some(e => e.type === 'fixture_read_connection_closed'));
    assert.ok(events.some(e => e.type === 'cancel_sent' && e.generation === 'old'));
    report.observedOldProcesses = old.observe.count;
    mark('confirmed_local_exit', { consecutiveEmptySamples: 2 });
    stage = 'replacement_read';
    const replacement = await generation('replacement');
    assert.equal(await replacement.navigate('/', 8000), true);
    mark('replacement_fixture_read_verified');
    replacement.observe.sample();
    stage = 'retire_replacement';
    await replacement.slot.retire(() => closeAndObserve(replacement.client, replacement.observe));
    assert.equal(events.filter(e => e.type === 'dispatch' && e.generation === 'old').length, 2);
    assert.equal(events.filter(e => e.type === 'dispatch' && e.generation === 'replacement').length, 1);
    report.status = 'passed';
  } catch {
    report.failedStage = stage;
    process.exitCode = 1;
  } finally {
    for (const client of clients) {
      try { await client.close(); }
      catch {
        report.status = 'failed';
        report.failedStage ??= 'client_cleanup';
        process.exitCode = 1;
      }
    }
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    report.holdRequests = holdRequests;
    report.holdResponses = holdResponses;
    report.endedAt = new Date().toISOString();
    await writeFile(path.join(evidence, 'receipt.json'), JSON.stringify(report, null, 2) + '\n');
    // The work directory contains only this probe's disposable local driver data.
    if (report.status === 'passed') await rm(working, { recursive: true });
    console.log(report.status, report.failedStage ?? '', path.relative(path.resolve(here, '../..'), evidence));
  }
}

main().catch(() => { console.error('Retirement experiment setup failed'); process.exitCode = 2; });
