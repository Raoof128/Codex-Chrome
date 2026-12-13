import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { createServer } from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { Transform } from 'node:stream';

const MAX_CLIENTS = 32;
const MAX_CONNECTIONS = 1024;
const HANDSHAKE_MS = 8000;
const IDLE_MS = 60_000;
const TUNNEL_MS = 120_000;
const TUNNEL_BYTES = 32 * 1024 * 1024;
const SESSION_BYTES = 256 * 1024 * 1024;
const HEADER_LIMIT = 8192;
const RESERVED_NAMES = new Set([
  'alt', 'arpa', 'corp', 'example', 'home', 'internal', 'intranet', 'invalid',
  'lan', 'local', 'localdomain', 'localhost', 'localnet', 'onion', 'test',
]);
const DOCUMENTATION_SITES = new Set(['example.com', 'example.net', 'example.org']);

// IANA IPv4 Special-Purpose Address Registry, multicast, and Azure's platform VIP.
// Entire special-purpose prefixes are excluded, including their anycast exceptions.
const reservedAddresses = new net.BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['168.63.129.16', 32], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.31.196.0', 24],
  ['192.52.193.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) reservedAddresses.addSubnet(network, prefix, 'ipv4');

function denied() {
  return new TypeError('A public HTTPS hostname on port 443 is required');
}

function publicHostname(asciiName) {
  const name = asciiName.toLowerCase().replace(/\.$/, '');
  const labels = name.split('.');
  const top = labels.at(-1);
  const secondLevel = labels.slice(-2).join('.');
  if (name.length > 253 || labels.length < 2 || net.isIP(name)
      || !labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
      || !/^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(top)
      || RESERVED_NAMES.has(top)
      || (DOCUMENTATION_SITES.has(secondLevel) && name !== secondLevel)) throw denied();
  return name;
}

export function publicURL(value) {
  // Validate the original authority too. URL normalizes empty userinfo, odd port
  // spellings, and backslashes before an application can inspect its fields.
  if (typeof value !== 'string' || value.length > 8192 || /[\s\x00-\x1f\x7f\\]/u.test(value))
    throw denied();
  const authority = /^https:\/\/([^/?#]+)/iu.exec(value)?.[1];
  if (!authority || !/^[^@:%\[\]]+(?::443)?$/u.test(authority)) throw denied();
  let url;
  try {
    url = new URL(value);
  } catch {
    throw denied();
  }
  url.hostname = publicHostname(url.hostname);
  return url;
}

function pinnedAddress(records) {
  if (!Array.isArray(records) || records.length === 0 || records.length > 64) throw denied();
  const localNetworks = new net.BlockList();
  // Publicly numbered interfaces can also be directly attached to this device.
  for (const entry of Object.values(os.networkInterfaces()).flat()) {
    if (entry.family !== 'IPv4') continue;
    if (!entry.cidr) throw denied();
    const [address, bits] = entry.cidr.split('/');
    localNetworks.addSubnet(address, Number(bits), 'ipv4');
  }
  for (const address of records) {
    if (typeof address !== 'string' || !net.isIPv4(address)
        || reservedAddresses.check(address, 'ipv4') || localNetworks.check(address, 'ipv4'))
      throw denied();
  }
  return records[0];
}

function connectHost(req) {
  const authority = /^([a-z0-9.-]+):443$/i.exec(req.url);
  const headers = req.headersDistinct;
  if (!authority || headers.host?.length !== 1 || headers.host[0].toLowerCase() !== req.url.toLowerCase()
      || headers['content-length'] || headers['transfer-encoding'] || headers.authorization
      || headers.upgrade || headers.expect) throw denied();
  return publicHostname(authority[1]);
}

function refuse(client) {
  if (client.destroyed || client.writableEnded) return;
  client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  client.destroySoon();
}

function authenticated(req, expected) {
  const values = req.headersDistinct['proxy-authorization'];
  if (values?.length !== 1) return false;
  const value = Buffer.from(values[0]);
  return value.length === expected.length && timingSafeEqual(value, expected);
}

function challenge(client) {
  if (client.destroyed || client.writableEnded) return;
  client.end('HTTP/1.1 407 Proxy Authentication Required\r\n'
    + 'Proxy-Authenticate: Basic realm="Companion"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  client.destroySoon();
}

export async function startPublicProxy({ connectionLimit = MAX_CONNECTIONS, burst = 64, now = () => performance.now() } = {}) {
  if (!Number.isInteger(connectionLimit) || connectionLimit < 1 || connectionLimit > MAX_CONNECTIONS ||
      !Number.isInteger(burst) || burst < 1 || burst > 64) throw new RangeError('Invalid proxy budget');
  // Bound new unauthenticated handshakes separately from the lifetime
  // allowance. Each successful authentication returns its temporary token.
  let tokens = burst, last = now();
  function admitHandshake() {
    const current = now();
    tokens = Math.min(burst, tokens + Math.max(0, current - last) * 0.032);
    last = current;
    if (tokens < 1) return false;
    tokens--;
    return true;
  }
  const username = 'companion';
  const password = randomBytes(32).toString('base64url');
  const expected = Buffer.from('Basic ' + Buffer.from(username + ':' + password).toString('base64'));
  const clients = new Set();
  const upstreams = new Set();
  let accepted = 0;
  let transferred = 0;
  let stopping = false;
  let closePromise;
  const server = createServer({
    maxHeaderSize: HEADER_LIMIT, headersTimeout: HANDSHAKE_MS, requestTimeout: HANDSHAKE_MS,
    connectionsCheckingInterval: 1000, keepAliveTimeout: 1000,
  }, (_req, res) => {
    res.writeHead(405, { Allow: 'CONNECT', Connection: 'close', 'Content-Length': '0' });
    res.end();
  });
  server.maxConnections = MAX_CLIENTS;
  // maxHeaderSize already bounds memory. Keep every parsed header so a duplicate
  // behind many small headers cannot disappear from headersDistinct.
  server.maxHeadersCount = 0;
  server.maxRequestsPerSocket = 1;
  server.on('connection', client => {
    if (stopping || !admitHandshake()) return client.destroy();
    clients.add(client);
    client.on('error', () => client.destroy());
    client.once('close', () => clients.delete(client));
  });
  server.on('clientError', (_error, client) => client.destroy());
  server.on('upgrade', (_req, client) => refuse(client));
  server.on('connect', async (req, client, head) => {
    if (stopping || !clients.has(client) || head.length > HEADER_LIMIT) return refuse(client);
    if (!authenticated(req, expected)) return challenge(client);
    tokens = Math.min(burst, tokens + 1);
    if (accepted >= connectionLimit) return refuse(client);
    accepted++;
    let upstream;
    let resolver;
    let established = false;
    let lifetime;
    let tunnelBytes = 0;
    const meters = [];
    const early = head.length ? [head] : [];
    let earlyBytes = head.length;
    // Consume a bounded early ClientHello and notice disconnects during DNS or
    // TCP setup. A paused upgrade socket would otherwise hide the peer's FIN.
    function bufferEarly(chunk) {
      earlyBytes += chunk.length;
      if (earlyBytes > HEADER_LIMIT) return client.destroy();
      early.push(chunk);
    }
    client.on('data', bufferEarly);
    client.once('end', () => { if (!established) client.destroy(); });
    client.resume();
    const deadline = setTimeout(() => client.destroy(), HANDSHAKE_MS);
    client.once('close', () => {
      clearTimeout(deadline);
      clearTimeout(lifetime);
      resolver?.cancel();
      upstream?.destroy();
      for (const meter of meters) meter.destroy();
    });
    function charge(bytes) {
      if (bytes > TUNNEL_BYTES - tunnelBytes || bytes > SESSION_BYTES - transferred) return false;
      tunnelBytes += bytes;
      transferred += bytes;
      return true;
    }
    function limitedPipe(source, target) {
      const meter = new Transform({
        transform(chunk, _encoding, next) {
          if (charge(chunk.length)) return next(null, chunk);
          client.destroy();
          upstream.destroy();
          next();
        },
      });
      meters.push(meter);
      source.pipe(meter).pipe(target);
    }
    try {
      const host = connectHost(req);
      resolver = new Resolver({ timeout: 2000, tries: 2 });
      // Use an absolute DNS name. Validate every answer and dial the selected
      // numeric address, so connection setup cannot resolve the name a second time.
      const records = await resolver.resolve4(host + '.');
      resolver = undefined;
      if (stopping || client.destroyed) return;
      if (transferred >= SESSION_BYTES) return refuse(client);
      const address = pinnedAddress(records);
      upstream = net.createConnection({ host: address, port: 443, family: 4 });
      upstreams.add(upstream);
      upstream.once('error', () => established ? client.destroy() : refuse(client));
      upstream.once('close', () => {
        upstreams.delete(upstream);
        if (established) client.end();
        else refuse(client);
      });
      upstream.once('connect', () => {
        if (stopping || client.destroyed) return upstream.destroy();
        client.pause();
        client.off('data', bufferEarly);
        if (!charge(earlyBytes)) {
          upstream.destroy();
          return refuse(client);
        }
        established = true;
        clearTimeout(deadline);
        lifetime = setTimeout(() => client.destroy(), TUNNEL_MS);
        client.setTimeout(IDLE_MS, () => client.destroy());
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        for (const chunk of early) upstream.write(chunk);
        early.length = 0;
        limitedPipe(upstream, client);
        limitedPipe(client, upstream);
      });
    } catch {
      refuse(client);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: 0, backlog: MAX_CLIENTS }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  function close() {
    if (!closePromise) {
      stopping = true;
      // Node's HTTP closeAllConnections omits upgraded CONNECT sockets.
      const listenerClosed = new Promise(resolve => server.close(resolve));
      const socketsClosed = [...clients, ...upstreams].map(socket => new Promise(resolve => {
        socket.once('close', resolve);
        socket.destroy();
      }));
      closePromise = Promise.all([listenerClosed, ...socketsClosed]).then(() => undefined);
    }
    return closePromise;
  }
  server.on('error', () => { void close(); });
  return { server: 'http://127.0.0.1:' + server.address().port, username, password, close };
}
