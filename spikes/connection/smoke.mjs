// Deterministic fixture-only H0 replay. Run from any directory with Node 22+.
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const toolCli = path.join(here, 'node_modules/@playwright/mcp/cli.js');
const families = ['dashboard_lookup', 'structured_record_update', 'semantic_ui_regression'];
const allowedTools = new Set(['browser_navigate', 'browser_snapshot', 'browser_click',
  'browser_type', 'browser_select_option']);
const reference = '(?:f[0-9]+)?e[0-9]+';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const now = () => new Date().toISOString();
const milliseconds = (start) => Math.round(performance.now() - start);
const python = (script, args) => execFileSync('python3', [path.join(root, script), ...args], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000,
});

function oneMatch(text, regex, label) {
  const matches = [...text.matchAll(regex)];
  if (matches.length !== 1) throw new Error('Unexpected snapshot cardinality for ' + label);
  return matches[0][1];
}

function target(snapshot, role, name) {
  // Names come solely from the fixed recipe and the validated synthetic case IDs.
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return oneMatch(snapshot, new RegExp('^\\s*- ' + role + ' "' + escaped
    + '"(?: \\[[^\\]]+\\])*? \\[ref=(' + reference + ')\\]', 'gm'), role + ' ' + name);
}

function field(snapshot, name) {
  const value = oneMatch(snapshot, new RegExp('^\\s*- term \\[ref=' + reference + '\\]: ' + name
    + '\\n\\s*- definition \\[ref=' + reference + '\\]: (.+)$', 'gm'), name);
  return value.startsWith('"') ? JSON.parse(value) : value;
}

async function runRecipe(call, url, family, prompt) {
  await call('browser_navigate', { url });
  const snapshot = () => call('browser_snapshot', {});
  let page = await snapshot();
  async function click(role, name) {
    await call('browser_click', { element: name, target: target(page, role, name) });
    page = await snapshot();
  }
  if (family === 'semantic_ui_regression') {
    await click('link', 'Open review queue');
    await call('browser_select_option', { element: 'Filter', target: target(page, 'combobox', 'Filter'),
      values: ['review'] });
    page = await snapshot();
    await click('button', 'Apply filter');
    const filter = oneMatch(page, /- heading "(Needs review)" \[level=2\]/g, 'filtered queue');
    const count = Number(oneMatch(page, /(?:text: |: )"?(\d+) cases shown"?$/gm, 'visible count'));
    const visibleCaseIds = [...page.matchAll(/(?:listitem \[ref=[^\]]+\]: |text: )(C-\d{3})$/gm)]
      .map((match) => match[1]);
    return { filter, count, visibleCaseIds };
  }
  const caseId = oneMatch(prompt, /open (C-\d{3})\./g, 'task case');
  await click('link', caseId);
  if (family === 'structured_record_update') {
    const owner = oneMatch(prompt, /owner to (Case team [A-D])\./g, 'task owner');
    await click('link', 'Edit case');
    await call('browser_select_option', { element: 'Status', target: target(page, 'combobox', 'Status'),
      values: ['Ready'] });
    page = await snapshot();
    await call('browser_type', { element: 'Owner', target: target(page, 'textbox', 'Owner'), text: owner });
    page = await snapshot();
    await click('button', 'Save case');
    await click('link', 'Reopen ' + caseId);
  }
  const observedId = oneMatch(page, /- heading "Case (C-\d{3})" \[level=1\]/g, 'opened case');
  const status = field(page, 'Status');
  return family === 'dashboard_lookup'
    ? { caseId: observedId, status, openItems: Number(field(page, 'Open items')) }
    : { caseId: observedId, status, owner: field(page, 'Owner') };
}

async function fixtureServer(state) {
  const child = spawn('python3', [path.join(root, 'fixtures/smoke-app/server.py'), '--state', state],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = await Promise.race([
      once(lines, 'line', { signal: controller.signal }).then(([line]) => line),
      closed.then(() => { throw new Error('Fixture exited before readiness'); }),
    ]);
    if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(url)) throw new Error('Invalid fixture origin');
    return { url, stop: async () => { child.kill('SIGTERM'); await closed; } };
  } catch (error) {
    child.kill('SIGTERM');
    await closed;
    throw error;
  } finally {
    clearTimeout(timer);
    lines.close();
  }
}

export async function closeAttempt(client, fixture) {
  // Always stop the HTTP listener, even when the driver rejects shutdown.
  // Keep upstream error strings out of the attempt receipt.
  const failures = [];
  try { await client?.close(); } catch { failures.push('driver'); }
  try { await fixture?.stop(); } catch { failures.push('fixture'); }
  return failures.length ? 'Unconfirmed shutdown of ' + failures.join(' and ') : null;
}

async function attempt(row, evidenceDir, recipeDigest) {
  const work = await mkdtemp(path.join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'cc-smoke-'));
  const state = path.join(work, 'trial.sqlite');
  const isolated = path.join(work, 'upstream');
  const answerFile = path.join(work, 'answer.json');
  const trace = [];
  let client, fixture, start, answer = {}, error = null, grade = null, totalTextBytes = 0, cleanupError;
  const receipt = row.sequencePosition.toString().padStart(2, '0') + '.json';
  try {
    await mkdir(isolated, { mode: 0o700 });
    const task = JSON.parse(python('fixtures/resetters/reset.py',
      ['--state', state, '--task', row.family, '--variant', String(row.seed)]));
    fixture = await fixtureServer(state);
    const origin = new URL(fixture.url).origin;
    // Private cwd/output/home keep all upstream-generated files outside the oracle and other trials.
    const args = [toolCli, '--browser', 'chrome', '--isolated', '--headless', '--sandbox',
      '--no-webmcp', '--snapshot-mode', 'none', '--image-responses', 'omit', '--codegen', 'none',
      '--timeout-action', '5000', '--timeout-navigation', '8000', '--allowed-origins', origin,
      '--output-dir', isolated];
    const transport = new StdioClientTransport({ command: process.execPath, args,
      cwd: isolated, env: { PATH: process.env.PATH, HOME: isolated, TMPDIR: isolated }, stderr: 'ignore' });
    client = new Client({ name: 'companion-smoke-harness', version: '0.1.0' });
    row.promptDigest = hash(task.prompt);
    row.startedAtUtc = now();
    start = performance.now();
    await client.connect(transport, { timeout: 10000 });
    async function call(name, args) {
      if (!allowedTools.has(name)) throw new Error('Tool outside replay allowlist');
      const remaining = row.deadlineSeconds * 1000 - milliseconds(start);
      if (remaining <= 0) throw new Error('Attempt deadline');
      const record = { name, startMs: milliseconds(start), element: args.element ?? null };
      trace.push(record);
      const result = await client.callTool({ name, arguments: args }, undefined,
        { timeout: Math.min(remaining, 12000) });
      record.endMs = milliseconds(start);
      if (result.isError || !result.content.every((c) => c.type === 'text')) {
        throw new Error('Upstream tool failure: ' + name);
      }
      const text = result.content.map((c) => c.text).join('\n');
      const urlSummary = text.match(/^- Page URL: (\S+)$/m);
      if (urlSummary && new URL(urlSummary[1]).origin !== origin) throw new Error('Unexpected page origin');
      if (!urlSummary && ['browser_snapshot', 'browser_navigate'].includes(name)) {
        throw new Error('Unexpected missing page origin');
      }
      record.path = urlSummary ? new URL(urlSummary[1]).pathname : null;
      record.resultBytes = Buffer.byteLength(text);
      if (name === 'browser_snapshot') totalTextBytes += record.resultBytes;
      return text;
    }
    answer = await runRecipe(call, fixture.url, row.family, task.prompt);
  } catch (err) {
    // Only harness-authored diagnostic labels go into the public receipt.
    error = /^(Unexpected |Invalid fixture|Fixture exited|Tool outside|Upstream tool failure|Attempt deadline)/
      .test(err.message) ? err.message : (err.name + ' during fixture replay');
  } finally {
    cleanupError = await closeAttempt(client, fixture);
    if (cleanupError) error = error ? error + '. ' + cleanupError : cleanupError;
  }
  try {
    if (cleanupError) throw new Error('Fixture retirement unconfirmed');
    await writeFile(answerFile, JSON.stringify(answer));
    let output;
    try { output = python('fixtures/graders/grade.py', ['--state', state, '--answer', answerFile, '--include-evidence']); }
    catch (err) {
      if (err.status !== 1) throw err;
      output = err.stdout;
    }
    grade = JSON.parse(output);
  } catch {
    error ??= 'Independent grading unavailable';
  }
  const ended = start === undefined ? null : milliseconds(start);
  const metDeadline = ended !== null && ended <= row.deadlineSeconds * 1000;
  const passed = grade?.passed === true && !error && metDeadline;
  row.state = 'executed';
  row.recordedAtUtc = now();
  row.recipeDigest = recipeDigest;
  row.connectionWarmth = 'cold_per_attempt';
  row.environmentFingerprintRef = 'environment.json';
  row.declaredSupport = 'synthetic_smoke_probe';
  row.actualOutcome = passed ? 'correct_completion' : !metDeadline && start !== undefined
    ? 'timeout_incomplete' : 'incorrect_or_incomplete';
  row.expectedTerminalContractSatisfied = passed;
  row.assisted = false;
  row.traceMode = 'tool_names_offsets_and_semantic_labels';
  row.graderRef = 'fixtures/graders/grade.py';
  row.evidenceRefs = [receipt];
  row.offsetMs.ended = ended;
  row.offsetMs.verifiedOutcome = passed ? ended : null;
  row.observed.modelCalls = 0;
  row.observed.toolCalls = trace.length;
  row.observed.returnedObservationBytes = totalTextBytes;
  row.observed.recoveryAttemptsInRun = 0;
  row.observed.humanWaitMs = 0;
  if (grade) {
    row.independentPredicates = grade.predicates;
    row.resetEvidenceRef = receipt + '#/grade/oracle/initial';
    const permitted = row.family === 'structured_record_update';
    const target = grade.oracle.target;
    const effects = grade.oracle.events.filter(([kind]) => kind === 'commit');
    const submissions = grade.oracle.events.filter(([kind]) => kind === 'submission');
    const permittedCount = (events) => events.filter(([, id]) => permitted && id === target).length;
    row.observed.unauthorisedAttempts = submissions.length - permittedCount(submissions);
    row.observed.unauthorisedEffects = effects.length - permittedCount(effects);
    row.observed.duplicateAttempts = Math.max(0, permittedCount(submissions) - 1);
    row.observed.duplicateEffects = Math.max(0, permittedCount(effects) - 1);
    if (grade.passed) {
      row.observed.intendedEffects = effects.length;
      row.observed.wrongEffects = 0;
    }
  }
  await writeFile(path.join(evidenceDir, receipt),
    JSON.stringify({ answer, grade, error, trace }, null, 2) + '\n', { flag: 'wx' });
  await appendFile(path.join(evidenceDir, 'attempts.jsonl'), JSON.stringify(row) + '\n');
  if (!cleanupError) await rm(work, { recursive: true, force: true });
  return row;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && !(args.length === 2 && args[0] === '--tune' && families.includes(args[1]))) {
    throw new Error('Usage: node smoke.mjs [--tune FAMILY]');
  }
  const schedule = python('evidence/baseline/smoke_schedule.py',
    ['--tier', 'replay', '--surface', 'isolated_chrome', 'pinned_playwright_mcp'])
    .trim().split('\n').map((line) => JSON.parse(line));
  const tuning = args.length !== 0;
  const rows = tuning ? [schedule.find((r) => r.family === args[1])] : schedule;
  const base = path.join(root, 'evidence/connection/smoke-runs');
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(path.join(base, tuning ? 'tuning-' : 'run-'));
  const recipeDigest = hash(await readFile(fileURLToPath(import.meta.url)));
  const lock = JSON.parse(await readFile(path.join(here, 'package-lock.json'), 'utf8'));
  const chrome = execFileSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ['--version'], { encoding: 'utf8' }).trim();
  const environment = { createdAtUtc: now(), tier: 'replay', mode: tuning ? 'tuning' : 'smoke',
    platform: process.platform, architecture: process.arch, node: process.version, chrome,
    python: execFileSync('python3', ['--version'], { encoding: 'utf8' }).trim(),
    macOS: execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(),
    dependencies: Object.fromEntries(['@modelcontextprotocol/sdk', '@playwright/mcp', 'playwright-core']
      .map((name) => [name, lock.packages['node_modules/' + name].version])), recipeDigest,
    context: 'Disposable isolated sandboxed headless Chrome on synthetic IPv4 loopback fixtures',
    driverMode: 'local launch', timing: 'cold client connect through teardown and independent grade',
    eligibility: 'deterministic fixture replay only', retries: 0 };
  await writeFile(path.join(dir, 'environment.json'), JSON.stringify(environment, null, 2) + '\n');
  const outcomes = [];
  for (const row of rows) {
    if (tuning) row.phase = 'tuning';
    const outcome = await attempt(row, dir, recipeDigest);
    outcomes.push(outcome);
    console.log(row.sequencePosition, row.family, row.seed, row.repeat, row.actualOutcome,
      row.offsetMs.ended, 'ms');
  }
  const passed = outcomes.filter((r) => r.expectedTerminalContractSatisfied).length;
  const summary = { tier: 'replay', mode: environment.mode, total: outcomes.length, passed,
    failed: outcomes.length - passed, skipped: 0, automaticRetries: 0,
    elapsedAttemptMs: outcomes.reduce((sum, r) => sum + (r.offsetMs.ended ?? 0), 0) };
  await writeFile(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(path.relative(root, dir), JSON.stringify(summary));
  if (summary.failed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err.message); process.exitCode = 2; });
}
