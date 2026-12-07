// A real wire client, two enrolled principals and one browser-free broker generation.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../spikes/connection/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const python = path.join(root, '.venv/bin/python');
const names = ['task_create', 'task_continuation', 'observe', 'find', 'actions', 'operation_status',
  'operation_resume', 'handoff_request', 'diagnostics'].sort();

test('official MCP client uses the authenticated Companion entry point', { timeout: 45000 }, async () => {
  const state = await mkdtemp('/tmp/cc-sdk-');
  const args = ['-B', '-m', 'packages.companion.cli', '--state-dir', state];
  let broker, closed;
  const clients = [];
  try {
    execFileSync(python, [...args, 'setup'], { cwd: root, stdio: 'pipe', timeout: 10000 });
    broker = spawn(python, [...args, 'broker'], { cwd: root, stdio: 'ignore' });
    closed = once(broker, 'exit');
    for (let i = 0; i < 100; i++) {
      if (broker.exitCode !== null) throw Error('Test broker failed to start');
      if (await stat(path.join(state, 'executor.sock')).then(s => s.isSocket(), () => false)) break;
      await delay(50);
    }
    for (const principal of ['terminal', 'desktop']) {
      const client = new Client({ name: 'companion-smoke', version: '1' });
      clients.push(client);
      await client.connect(new StdioClientTransport({ command: python, cwd: root,
        args: ['-B', '-m', 'packages.companion.mcp', '--state-dir', state, '--credential-file',
          path.join(state, 'identity', principal + '.pem')], stderr: 'ignore' }));
      assert.equal(client.getServerVersion().name, 'codex-chrome-companion');
      await client.ping();
      assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), names);
    }
    async function call(client, name, requestId, params) {
      const result = await client.callTool({ name, arguments: { requestId, params } })
        .catch(error => { throw new Error(`Tool ${name} failed for ${requestId}: ${error.code}`); });
      assert.equal(JSON.parse(result.content[0].text).requestId, requestId);
      assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
      return result.structuredContent;
    }
    const create = { goal: 'Read the synthetic case dashboard' };
    const first = await call(clients[0], 'task_create', 'create', create);
    assert.equal(first.result.browserEffect, 'none_dispatched');
    const taskId = first.result.taskId;
    assert.deepEqual(await call(clients[0], 'task_create', 'create', create), first);
    const conflict = await call(clients[0], 'task_create', 'create', { goal: 'Different goal' });
    assert.equal(conflict.error.code, 'REQUEST_ID_CONFLICT');
    const continuation = await call(clients[0], 'task_continuation', 'cont', { taskId });
    assert.equal(continuation.result.taskId, taskId);
    const diag = await call(clients[0], 'diagnostics', 'diag', { taskId, scope: 'connection', maxItems: 2 });
    assert.equal(diag.result.checks.length, 2);
    const forbidden = await call(clients[1], 'task_continuation', 'other-cont', { taskId });
    assert.equal(forbidden.error.code, 'CALLER_SCOPE_MISMATCH');
  } finally {
    await Promise.allSettled(clients.map(c => c.close()));
    if (broker && broker.exitCode === null && broker.signalCode === null) broker.kill('SIGTERM');
    if (closed) await closed;
    await rm(state, { recursive: true, force: true });
  }
});
