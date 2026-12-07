// Measure MCP version negotiation on the disposable host fixture's stdio transport.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const origin = args.at(-3);
const output = args.at(-1);
const fixtureArgs = ['--browser', 'chrome', '--isolated', '--headless', '--sandbox', '--no-webmcp',
  '--snapshot-mode', 'none', '--image-responses', 'omit', '--codegen', 'none', '--timeout-navigation',
  '8000', '--allowed-origins', origin, '--output-dir', output];
if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) ||
    !/^\/tmp\/cc-read-[a-z0-9_]+\/outputs$/.test(output) ||
    args.length !== fixtureArgs.length || args.some((arg, index) => arg !== fixtureArgs[index])) {
  throw Error('Expected disposable browser fixture configuration');
}
const server = spawn(process.execPath, [path.join(here, 'node_modules/@playwright/mcp/cli.js'), ...args],
  { stdio: ['pipe', 'pipe', 'ignore'] });
const handshake = {};
let initializeId;
let complete = false;
const revision = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

function observe(message, outbound) {
  if (outbound && message.method === 'initialize') {
    if (!revision(message.params?.protocolVersion)) throw Error('Invalid proposed MCP version');
    initializeId = message.id;
    handshake.proposed = message.params.protocolVersion;
  } else if (!outbound && initializeId !== undefined && message.id === initializeId) {
    if (!revision(message.result?.protocolVersion)) throw Error('Invalid selected MCP version');
    handshake.selected = message.result.protocolVersion;
  } else if (outbound && message.method === 'notifications/initialized') {
    if (!handshake.selected) throw Error('MCP acknowledgement preceded version selection');
    handshake.clientAcknowledged = true;
    // Persist only the two public revision strings and the acknowledgement. No payload log exists.
    writeFileSync('handshake-' + randomUUID() + '.json', JSON.stringify(handshake),
      { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    complete = true;
  }
}

function monitor(outbound) {
  let pending = Buffer.alloc(0);
  return new Transform({
    transform(chunk, encoding, callback) {
      try {
        if (!complete) {
          pending = Buffer.concat([pending, chunk]);
          let end;
          while (!complete && (end = pending.indexOf(10)) >= 0) {
            if (end > 65536) throw Error('MCP initialization frame exceeds fixture cap');
            observe(JSON.parse(pending.subarray(0, end).toString('utf8')), outbound);
            pending = pending.subarray(end + 1);
          }
          if (complete) pending = Buffer.alloc(0);
          if (pending.length > 65536) throw Error('Incomplete MCP initialization frame');
        }
        callback(null, chunk);
      } catch (error) {
        callback(error);
      }
    },
  });
}

function abort() {
  server.kill('SIGTERM');
  process.exitCode = 1;
  process.stdin.destroy();
}

const upstream = monitor(true);
const downstream = monitor(false);
for (const stream of [upstream, downstream, server.stdin, server.stdout]) stream.on('error', abort);
process.stdin.pipe(upstream).pipe(server.stdin);
server.stdout.pipe(downstream).pipe(process.stdout);
process.once('SIGTERM', abort);
server.on('error', abort);
server.on('close', code => {
  process.stdin.destroy();
  process.exitCode ||= code ?? 1;
});
