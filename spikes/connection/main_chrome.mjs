import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, readlink } from 'node:fs/promises';
import { hostname, userInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { publicURL } from './automatic_network.mjs';

const execute = promisify(execFile);
const BUNDLE = '/Applications/Google Chrome.app';
const CHROME = path.join(BUNDLE, 'Contents/MacOS/Google Chrome');
const INSPECTOR = fileURLToPath(new URL('./main_chrome_focus.js', import.meta.url));
const REFUSED = 'Could not identify the main Chrome window. Check that stable Google Chrome is installed in Applications and try again.';

// Check local process ownership of the precise Unix socket that Chromium bound.
// lsof's macOS Unix socket name lookup uses the original spelling of the bound
// path; canonicalizing /var to /private/var here loses a real positive match.
async function socketOwner(pid, socket) {
  const info = await lstat(socket);
  if (!info.isSocket() || info.uid !== process.getuid()) return false;
  const { stdout } = await execute('/usr/sbin/lsof', ['-nP', '-a', '-p', String(pid), '-Fp', socket], {
    encoding: 'utf8', timeout: 2500, maxBuffer: 1024, cwd: '/',
  });
  const rows = stdout.trim().split('\n');
  return rows[0] === `p${pid}` && rows.slice(1).some(row => /^f\d+$/.test(row)) &&
    rows.slice(1).every(row => /^f\d+$/.test(row));
}

// Read only two pieces of Chrome's process-coordination metadata. Never open
// any profile, history, preference, cookie, tab, or singleton socket itself.
export async function readMainBinding(directory, localHost = hostname()) {
  const lock = path.join(directory, 'SingletonLock');
  let before;
  try { before = await lstat(lock, { bigint: true }); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!before.isSymbolicLink() || before.uid !== BigInt(process.getuid())) throw new Error(REFUSED);
  const target = await readlink(lock);
  const parts = /^([^/\x00-\x20]+)-(\d{1,10})$/.exec(target);
  const pid = Number(parts?.[2]);
  if (parts?.[1] !== localHost || !Number.isInteger(pid) || pid <= 1 || pid > 0x7fffffff) throw new Error(REFUSED);
  try { process.kill(pid, 0); }
  catch (error) {
    // An orphaned lock is left exactly as Chrome found it. Its normal startup
    // handles recovery. Only ESRCH positively identifies an absent local PID.
    if (error.code === 'ESRCH') return null;
    throw error;
  }
  const socketLink = path.join(directory, 'SingletonSocket');
  const linkInfo = await lstat(socketLink);
  if (!linkInfo.isSymbolicLink() || linkInfo.uid !== process.getuid()) throw new Error(REFUSED);
  const socket = await readlink(socketLink);
  if (!path.isAbsolute(socket) || path.basename(socket) !== 'SingletonSocket' || !await socketOwner(pid, socket)) throw new Error(REFUSED);
  const after = await lstat(lock, { bigint: true });
  if (before.dev !== after.dev || before.ino !== after.ino || before.ctimeNs !== after.ctimeNs || await readlink(lock) !== target) throw new Error(REFUSED);
  return { pid, lock, target, inode: String(after.ino), identity: `${after.dev}:${after.ino}:${after.ctimeNs}:${target}` };
}

async function appKit(mode, binding) {
  const { stdout } = await execute('/usr/bin/osascript', ['-l', 'JavaScript', INSPECTOR, mode, String(binding.pid),
    binding.lock, binding.target, binding.inode, BUNDLE, CHROME], { encoding: 'utf8', timeout: 4000, maxBuffer: 1024, cwd: '/' });
  return stdout.trim();
}

async function launch(directory, url, window) {
  const args = [`--user-data-dir=${directory}`];
  if (window) args.push('--new-window');
  if (url || window) args.push(url || 'about:blank');
  const { homedir, username } = userInfo();
  // The GUI instance is user-owned after launch. It must survive a short-lived
  // MCP stdio client, and receive no credentials from that client's environment.
  const child = spawn(CHROME, args, { cwd: '/', detached: true, stdio: 'ignore',
    env: { HOME: homedir, USER: username, LOGNAME: username, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

const DECISION = fileURLToPath(new URL('./main_chrome_decision.js', import.meta.url));

async function confirmMain(request, signal) {
  const child = execute('/usr/bin/osascript', ['-l', 'JavaScript', DECISION],
    { encoding: 'utf8', timeout: 30000, maxBuffer: 1024, cwd: '/', signal });
  child.child.stdin.on('error', () => child.child.kill());
  child.child.stdin.end(JSON.stringify(request));
  return (await child).stdout.trim();
}

const macOS = {
  confirmMain,
  platform: process.platform,
  directory: () => path.join(userInfo().homedir, 'Library/Application Support/Google/Chrome'),
  binding: readMainBinding,
  appKit,
  launch,
};

// The system adapter is injected in tests so cold/open/window request coverage
// never opens Chrome with the user's real profile.
export function mainChromeLauncher(overrides = {}) {
  const system = { ...macOS, ...overrides };
  return async function openMainChrome(args = {}, signal) {
    if (system.platform !== 'darwin') throw new Error('Opening the main Chrome requires macOS.');
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !['url','userIntent'].includes(key)))
      throw new Error('Supply only an optional public HTTPS URL and user intent.');
    const direct = Object.hasOwn(args, 'userIntent');
    if (direct && !['use_main_chrome', 'chrome_yolo'].includes(args.userIntent))
      throw new Error('Invalid main Chrome request.');
    let url;
    if (Object.hasOwn(args, 'url')) {
      try {
        if (typeof args.url !== 'string' || args.url.length > 2048) throw new Error();
        url = publicURL(args.url).href;
        if (url.length > 2048) throw new Error();
      } catch { throw new Error('Choose an HTTPS URL with a public hostname and no credentials.'); }
    }
    // A direct request applies only to this call. Keep the default dialog
    // for ordinary launches and never pass intent to the Chrome process.
    if (system.chromeYolo !== true && !direct) {
      const request = Object.freeze({ id: randomUUID(), destination: url ?? null });
      let decision;
      try { decision = await system.confirmMain(request, signal); }
      catch { decision = null; }
      if (decision !== request.id || signal?.aborted)
        throw new Error('Regular Chrome was not opened. A matching Allow once decision is required.');
    }
    signal?.throwIfAborted();
    try {
      const directory = system.directory();
      const initial = await system.binding(directory);
      signal?.throwIfAborted();
      if (initial) {
        const result = await system.appKit(url ? 'inspect' : 'focus', initial);
        if (!['matched', 'focused', 'no_window'].includes(result)) throw new Error();
        const current = await system.binding(directory);
        if (current?.identity !== initial.identity) throw new Error();
        if (!url && result === 'focused') return { browser: 'main', action: 'focused' };
        if ((!url && result !== 'no_window') || (url && result !== 'matched')) throw new Error();
      }
      signal?.throwIfAborted();
      await system.launch(directory, url, Boolean(initial && !url));
      const action = url ? 'url_requested' : initial ? 'window_requested' : 'launch_requested';
      return { browser: 'main', action };
    } catch { throw new Error(REFUSED); }
  };
}

export const openMainChrome = mainChromeLauncher({ chromeYolo: process.env.CODEX_CHROME_YOLO === '1' });
