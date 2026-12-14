// Exercise the shipped launchers with two independent SDK clients and an operator controller.
// Run from any directory using: node tests/runtime_smoke.mjs
import { fixturePanel } from './native_panel_client.mjs';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const deps = createRequire(new URL('../spikes/connection/package.json', import.meta.url));
const { Client } = deps('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = deps('@modelcontextprotocol/sdk/client/stdio.js');
const command = path.join(root, 'companion');
const execute = promisify(execFile);
const required = ['actions', 'diagnostics', 'find', 'handoff_request', 'observe', 'operation_resume',
  'operation_status', 'task_continuation', 'task_create'];
const requestId = () => 'r-' + randomUUID();
const goals = new Map([
  ['structured_record_update', 'Update the assigned synthetic case, verify the receipt and hand off.'],
  ['dashboard_lookup', 'Read the assigned case status and open-item count through the dashboard.'],
  ['semantic_ui_regression', 'Use the Needs review filter and report the visible cases and count.'],
]);

function familyFromArgs(args) {
  if (!args.length) return 'structured_record_update';
  if (args.length === 2 && args[0] === '--family' && goals.has(args[1])) return args[1];
  throw Error('Expected --family structured_record_update|dashboard_lookup|semantic_ui_regression');
}

function onlyNode(observation, role, predicate = () => true) {
  const matches = observation.nodes.filter(n => n.role === role && predicate(n));
  assert.equal(matches.length, 1, 'Expected one matching ' + role);
  return matches[0];
}

async function independentGrade(parent, answerFile) {
  const trials = (await readdir(parent, { withFileTypes: true }))
    .filter(item => item.isDirectory() && /^cc-app-[a-z0-9_]+$/.test(item.name));
  assert.equal(trials.length, 1);
  const stateFile = path.join(parent, trials[0].name, 'fixture.sqlite');
  const { stdout } = await execute('python3', [path.join(root, 'fixtures/graders/grade.py'),
    '--state', stateFile, '--answer', answerFile], { encoding: 'utf8', timeout: 5000 });
  return JSON.parse(stdout);
}

async function run() {
  const native = process.argv[2] === '--panel';
  const family = familyFromArgs(process.argv.slice(native ? 3 : 2));
  let panel;
  const work = await mkdtemp('/tmp/cc-sm-');
  const state = path.join(work, 'state'), scratch = path.join(work, 'f');
  await mkdir(scratch, { mode: 0o700 });
  const env = { PATH: process.env.PATH, HOME: work, TMPDIR: work, PYTHONDONTWRITEBYTECODE: '1' };
  const clients = [];
  let broker, exited, heartbeat = null, pendingPulse = null, pulseError = null, calls = 0, operations = 0;
  let stage = 'setup', verifiedSteps = 0;
  const used = new Set();
  const args = (...rest) => ['--state-dir', state, ...rest];
  const cli = async (...rest) => (await execute(command, args(...rest),
    { cwd: root, env, encoding: 'utf8', timeout: 12000, maxBuffer: 262144 })).stdout;
  const control = async (...rest) => {
    if (panel && ['bind','enable','review','approve','transfer','stop'].includes(rest[0])) {
      return panel.request(...rest);
    }
    const result = JSON.parse(await cli('control', ...rest));
    assert.notEqual(result.ok, false, 'operator command refused');
    return result;
  };
  async function connect(label) {
    const client = new Client({ name: 'companion-smoke-' + label, version: '0.1' });
    clients.push(client);
    await client.connect(new StdioClientTransport({ command, args: args('mcp', '--client', label), cwd: root,
      env, stderr: 'ignore' }), { timeout: 10000 });
    const catalog = await client.listTools();
    assert.deepEqual(catalog.tools.map(tool => tool.name).sort(), required);
    return client;
  }
  async function tool(client, name, params, expectedError = null, id = requestId()) {
    const returned = await client.callTool({ name, arguments: { requestId: id, params } }, undefined,
      { timeout: 12000 });
    calls++;
    const result = returned.structuredContent;
    assert.ok(result && result.protocolVersion === '0.1' && result.requestId === id);
    if (expectedError) {
      assert.equal(result.error?.code, expectedError);
      assert.equal(returned.isError, true);
      return result.error;
    }
    assert.ok(result.result, 'domain call refused: ' + (result.error?.code ?? 'unavailable'));
    used.add(name);
    return result.result;
  }
  async function stopPulse() {
    clearInterval(heartbeat);
    heartbeat = null;
    if (pendingPulse) await pendingPulse;
    if (pulseError) throw pulseError;
  }
  function startPulse() {
    if (panel) return; // The Swift client owns its heartbeat.
    // The test harness owns the trusted control. Executor calls cannot renew their own lease.
    heartbeat = setInterval(() => {
      if (pendingPulse || pulseError) return;
      pendingPulse = control('heartbeat').catch(err => { pulseError = err; }).finally(() => { pendingPulse = null; });
    }, 900);
  }
  try {
    await cli('setup');
    stage = 'broker start';
    broker = spawn(command, args('broker', '--fixture', family, '--variant', '1'),
      { cwd: root, env: { ...env, COMPANION_FIXTURE_TMPDIR: scratch }, stdio: ['ignore', 'ignore', 'ignore'] });
    exited = once(broker, 'exit');
    const deadline = Date.now() + 18000;
    while (true) {
      if (broker.exitCode !== null || Date.now() >= deadline) throw new Error('Broker failed to become ready');
      try { await control('status'); break; } catch { await delay(100); }
    }
    if (native) {
      stage = 'Swift test bundle';
      panel = await fixturePanel(root, work, state);
    }
    stage = 'client discovery';
    const terminal = await connect('terminal');
    const desktop = await connect('desktop');
    const createId = requestId();
    const creation = { goal: goals.get(family) };
    const { taskId } = await tool(terminal, 'task_create', creation, null, createId);
    assert.equal((await tool(terminal, 'task_create', creation, null, createId)).taskId, taskId);
    await tool(terminal, 'task_create', { goal: 'Different frozen request' }, 'REQUEST_ID_CONFLICT', createId);
    const before = await tool(terminal, 'task_continuation', { taskId });
    assert.deepEqual(before.authorisedBindings, []);
    await tool(desktop, 'task_continuation', { taskId }, 'CALLER_SCOPE_MISMATCH');
    const diagnostics = await tool(terminal, 'diagnostics', { taskId, scope: 'connection', maxItems: 4 });
    assert.ok(diagnostics.checks.length > 0);
    stage = 'trusted bind';
    await control('bind', taskId);
    await control('enable');
    startPulse();
    const continuation = await tool(terminal, 'task_continuation', { taskId });
    assert.equal(continuation.authorisedBindings.length, 1);
    const tabId = continuation.authorisedBindings[0].tabId;
    let active = terminal;
    const observe = () => tool(active, 'observe', { taskId, tabId, scope: 'relevant', maxBytes: 32768, maxNodes: 256 });
    async function find(obs, role, name) {
      const result = await tool(active, 'find', { taskId, tabId, observationId: obs.observationId, query: { role, name } });
      assert.equal(result.matchStatus, 'unique');
      return result.targetRefs[0];
    }
    async function perform(obs, definition, steps) {
      const params = { taskId, tabId, operationDefinitionId: definition, operationDefinitionVersion: '1.0.0',
        expected: { origin: obs.origin, connectionEpoch: obs.connectionEpoch, ownershipEpoch: obs.ownershipEpoch,
          observationId: obs.observationId }, steps, deadlineMs: 10000, onFailure: 'stop' };
      const id = requestId();
      const frozen = await tool(active, 'actions', params, null, id);
      assert.equal(frozen.lifecycle, 'awaiting_approval');
      const { operationId, proposalRevision } = frozen;
      const resume = { taskId, operationId, proposalRevision };
      assert.equal((await tool(active, 'operation_resume', resume)).lifecycle, 'awaiting_approval');
      const { proposal } = await control('review', taskId, operationId);
      assert.equal(proposal.origin, obs.origin);
      assert.equal(proposal.tabId, tabId);
      assert.equal(proposal.proposalRevision, proposalRevision);
      assert.deepEqual(proposal.steps, steps);
      await control('approve', taskId, operationId, String(proposalRevision));
      const resumeId = requestId();
      const complete = await tool(active, 'operation_resume', resume, null, resumeId);
      assert.equal(complete.lifecycle, 'completed');
      assert.ok(complete.steps.every(s => s.effect === 'observed' && s.evidence === 'verified' && s.evidenceRefs.length));
      assert.equal((await tool(active, 'operation_status', { taskId, operationId })).lifecycle, 'completed');
      // An identical admission or resume from this authenticated executor must return the existing receipt.
      assert.equal((await tool(active, 'actions', params, null, id)).operationId, operationId);
      assert.deepEqual(await tool(active, 'operation_resume', resume, null, resumeId), complete);
      verifiedSteps += complete.steps.length;
      operations++;
    }
    async function click(name, role, expectedText, definition = 'fixture-browse') {
      const obs = await observe(), ref = await find(obs, role, name);
      await perform(obs, definition, [{ stepId: 'open', action: { type: 'click', targetRef: ref },
        verify: { type: 'text_present', text: expectedText } }]);
    }
    if (family === 'semantic_ui_regression') {
      stage = 'open review queue';
      await click('Open review queue', 'link', 'Review queue');
      stage = 'choose Needs review';
      const queue = await observe(), filter = await find(queue, 'combobox', 'Filter');
      await perform(queue, 'fixture-prepare', [
        { stepId: 'choose', action: { type: 'select', targetRef: filter, values: ['review'] },
          verify: { type: 'field_equals', targetRef: filter, equals: 'review' } },
      ]);
      stage = 'apply filter';
      await click('Apply filter', 'button', '1 cases shown');
    } else {
      stage = 'browse assigned case';
      await click('C-110', 'link', 'Case C-110');
      if (family === 'structured_record_update') {
        stage = 'browse target and edit';
        await click('Edit case', 'link', 'Edit C-110');
        stage = 'prepare fields';
        const edit = await observe();
        const owner = await find(edit, 'textbox', 'Owner'), status = await find(edit, 'combobox', 'Status');
        await perform(edit, 'fixture-prepare', [
          { stepId: 'owner', action: { type: 'fill', targetRef: owner, value: 'Case team A' },
            verify: { type: 'field_equals', targetRef: owner, equals: 'Case team A' } },
          { stepId: 'status', action: { type: 'select', targetRef: status, values: ['Ready'] },
            verify: { type: 'field_equals', targetRef: status, equals: 'Ready' } },
        ]);
        stage = 'commit';
        await click('Save case', 'button', 'Saved C-110, revision 1.', 'fixture-commit');
      }
    }
    stage = 'trusted handoff';
    await stopPulse();
    const pause = await tool(terminal, 'handoff_request', { taskId, intent: 'pause', reason: 'Read back on desktop.' });
    assert.equal(pause.controlState, 'paused');
    assert.equal((await control('dismiss', taskId, pause.reviewRef)).dismissed, true);
    assert.deepEqual((await control('status')).handoffRequests, []);
    await tool(terminal, 'observe', { taskId, tabId, scope: 'relevant', maxBytes: 32768, maxNodes: 256 }, 'EXECUTION_PAUSED');
    await control('transfer', taskId, 'desktop');
    await tool(terminal, 'task_continuation', { taskId }, 'CALLER_SCOPE_MISMATCH');
    const next = await tool(desktop, 'task_continuation', { taskId });
    assert.ok(next.ownershipEpoch > continuation.ownershipEpoch);
    assert.equal(next.authorisedBindings.length, 1);
    assert.equal(next.authorisedBindings[0].tabId, tabId);
    await control('enable');
    startPulse();
    active = desktop;
    stage = 'fresh read back';
    if (family === 'structured_record_update') await click('Reopen C-110', 'link', 'Case C-110');
    const observed = await observe();
    assert.equal(observed.completeness, 'complete_for_requested_scope');
    let answer;
    if (family === 'semantic_ui_regression') {
      const heading = onlyNode(observed, 'heading', n => n.name === 'Needs review');
      const summary = onlyNode(observed, 'status');
      const count = /^(\d+) cases shown$/.exec(summary.text);
      assert.ok(count, 'Expected a visible filtered count');
      answer = { filter: heading.name, visibleCaseIds: observed.nodes.filter(n => n.role === 'listitem').map(n => n.text),
        count: Number(count[1]) };
      assert.deepEqual(answer, { filter: 'Needs review', visibleCaseIds: ['C-110'], count: 1 });
    } else {
      const heading = onlyNode(observed, 'heading', n => /^Case C-\d+$/.test(n.name));
      const field = name => onlyNode(observed, 'definition', n => n.name === name).value;
      answer = { caseId: heading.name.slice('Case '.length), status: field('Status') };
      if (family === 'dashboard_lookup') {
        answer.openItems = Number(field('Open items'));
        assert.deepEqual(answer, { caseId: 'C-110', status: 'Needs review', openItems: 5 });
      } else {
        answer.owner = field('Owner');
        assert.deepEqual(answer, { caseId: 'C-110', status: 'Ready', owner: 'Case team A' });
      }
    }
    await stopPulse();
    await control('stop');
    assert.deepEqual([...used].sort(), required);
    if (native) {
      stage = 'native close and revocation';
      await control('enable');
      await panel.close();
      panel = undefined;
      assert.equal((await control('status')).latchEnabled,false);
    }
    stage = 'independent grade';
    const answerFile = path.join(work, 'answer.json');
    await writeFile(answerFile, JSON.stringify(answer), { mode: 0o600 });
    const grade = await independentGrade(scratch, answerFile);
    assert.equal(grade.passed, true);
    const expectedCommits = family === 'structured_record_update' ? 1 : 0;
    assert.equal(grade.submissions, expectedCommits);
    assert.equal(grade.commits, expectedCommits);
    console.log(JSON.stringify({ status: 'passed', family, native, tools: used.size, successfulTools: [...used].sort(), mcpCalls: calls, approvedOperations: operations,
      verifiedSteps, fixtureOrigin: observed.origin, independentlyGradedPredicates: grade.predicates, syntheticCommits: grade.commits, transferredOwners: 1,
      syntheticSubmissions: grade.submissions, duplicateEffects: 0, authenticators: 2 }));
  } catch (error) {
    const safe = String(error.message).match(/domain call refused: ([A-Z_]+)/)?.[1];
    throw new Error('Runtime smoke failed at ' + stage + (safe ? ' (' + safe + ')' : ''), { cause: error });
  } finally {
    panel?.retire();
    clearInterval(heartbeat);
    if (pendingPulse) await pendingPulse;
    for (const client of clients) await client.close();
    if (broker) {
      if (broker.exitCode === null && broker.signalCode === null) broker.kill('SIGTERM');
      await Promise.race([exited, delay(8000, undefined, { ref: false }).then(() => {
        throw new Error('Owned broker did not retire before cleanup');
      })]);
    }
    await rm(work, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error.message, error.cause?.message?.slice(0,480) ?? ''); process.exitCode = 1; });
