import assert from 'node:assert/strict';
import { Resolver } from 'node:dns/promises';
import { once } from 'node:events';
import net from 'node:net';
import os from 'node:os';
import test from 'node:test';
import { publicURL, startPublicProxy } from '../../spikes/connection/automatic_network.mjs';

// All DNS and outbound connection attempts are observable test doubles. Only the
// proxy listener, its loopback clients, and the synthetic service use real sockets.
async function proxyFor(t) {
  const proxy = await startPublicProxy();
  t.after(() => proxy.close());
  assert.match(proxy.server, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
  return proxy;
}

async function clientFor(proxy) {
  const socket = new net.Socket();
  socket.connect(Number(new URL(proxy.server).port), '127.0.0.1');
  await once(socket, 'connect');
  return socket;
}

function request(authority, extras = [], host = authority) {
  return ['CONNECT ' + authority + ' HTTP/1.1', 'Host: ' + host, ...extras, '', ''].join('\r\n');
}

function authorized(proxy, message) {
  const token = Buffer.from(proxy.username + ':' + proxy.password).toString('base64');
  return message.replace('\r\n', '\r\nProxy-Authorization: Basic ' + token + '\r\n');
}

async function exchange(proxy, message, withAuth = true) {
  const socket = await clientFor(proxy);
  let response = '';
  socket.on('data', chunk => { response += chunk.toString(); });
  const closed = once(socket, 'close');
  socket.write(withAuth && message.startsWith('CONNECT ') ? authorized(proxy, message) : message);
  await closed;
  return response;
}

function refuseOutbound(t) {
  return t.mock.method(net, 'createConnection', () => {
    throw new Error('Unexpected outbound connection');
  });
}

async function localService(t, handler) {
  const service = net.createServer(handler);
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  t.after(() => new Promise(resolve => service.close(resolve)));
  return service.address().port;
}

function directToFixture(t, port) {
  return t.mock.method(net, 'createConnection', options => {
    assert.deepEqual(options, { host: '8.8.8.8', port: 443, family: 4 });
    return new net.Socket().connect(port, '127.0.0.1');
  });
}

test('public HTTPS URLs normalize DNS case, default port, absolute names and IDNs', () => {
  assert.equal(publicURL('HTTPS://WWW.MOZILLA.ORG.:443/a?q=b#c').href,
    'https://www.mozilla.org/a?q=b#c');
  assert.equal(publicURL('https://bücher.de/a%20b').hostname, 'xn--bcher-kva.de');
  assert.equal(publicURL('https://a.localhosted.com/').hostname, 'a.localhosted.com');
  for (const host of ['example.com', 'example.net', 'example.org'])
    assert.equal(publicURL('https://' + host).hostname, host);
});

test('URL checks reject local, special, IP, ambiguous authority, and credential inputs', () => {
  for (const candidate of [
    null, {}, new URL('https://mozilla.org'), 'mozilla.org', 'file:///test', 'http://mozilla.org/',
    'https:///mozilla.org', 'https://mozilla.org:8443', 'https://mozilla.org:0443',
    'https://mozilla.org:', ' https://mozilla.org', 'https://mozi\nlla.org',
    'https://@mozilla.org', 'https://a:b@mozilla.org', 'https://mozilla.org\\@google.com',
    'https://mozilla%2eorg', 'https://intranet', 'https://foo.localhost.',
    'https://foo.example.com', 'https://x.ｅｘａｍｐｌｅ．ｎｅｔ',
    'https://printer.home.arpa', 'https://foo.local', 'https://name.internal', 'https://x.corp',
    'https://x.test', 'https://x.invalid', 'https://x.example', 'https://x.onion',
    'https://companion.test', 'https://x.alt', 'https://x.lan', 'https://x.localdomain',
    'https://1.1.1.1', 'https://127.1.', 'https://2130706433', 'https://0x7f000001',
    'https://0177.1', 'https://[::1]', 'https://[::ffff:127.0.0.1]',
    'https://double..dot.org', 'https://a-.org', 'https://x.org..', 'https://x.123',
    'https://' + 'x'.repeat(64) + '.org', 'https://mozilla.org/' + 'q'.repeat(8192),
  ]) assert.throws(() => publicURL(candidate), TypeError, String(candidate));
});

test('only the launching session can open CONNECT and authentication failures cause no lookup', async t => {
  const dns = t.mock.method(Resolver.prototype, 'resolve4', async () => []);
  const outbound = refuseOutbound(t);
  const first = await proxyFor(t);
  const second = await proxyFor(t);
  assert.notEqual(first.password, second.password);
  const valid = request('example.com:443');
  for (const invalid of [valid, authorized(first, valid), authorized(second, authorized(second, valid))]) {
    const response = await exchange(second, invalid, false);
    assert.match(response, /^HTTP\/1\.1 407 /);
    assert.match(response, /Proxy-Authenticate: Basic /);
    assert.ok(!response.includes(second.password));
  }
  assert.equal(dns.mock.callCount(), 0);
  assert.match(await exchange(second, valid), /^HTTP\/1\.1 403 /);
  assert.equal(dns.mock.callCount(), 1);
  assert.equal(outbound.mock.callCount(), 0);
});

test('HTTP forwarding and malformed or special CONNECT authorities never resolve or dial', async t => {
  const dns = t.mock.method(Resolver.prototype, 'resolve4', async () => []);
  const outbound = refuseOutbound(t);
  const proxy = await proxyFor(t);
  const plain = await exchange(proxy, 'GET http://mozilla.org/ HTTP/1.1\r\nHost: mozilla.org\r\n\r\n');
  assert.match(plain, /^HTTP\/1\.1 405 /);
  for (const value of [
    request('127.0.0.1:443'), request('0x7f000001:443'), request('[::1]:443'), request('localhost:443'),
    request('companion.test:443'), request('a.example.net:443'), request('mozilla.org:80'),
    request('mozilla.org:0443'), request('mozilla.org'), request('a@mozilla.org:443'),
    request('mozilla.org:443/path'), request('mozilla.org:443', [], 'different.org:443'),
    request('mozilla.org:443', ['Host: mozilla.org:443']),
    request('mozilla.org:443', ['Content-Length: 12']), request('mozilla.org:443', ['Upgrade: h2c']),
    request('mozilla.org:443', ['Proxy-Authorization: Basic fake']),
  ]) {
    assert.doesNotMatch(await exchange(proxy, value), /^HTTP\/1\.1 2/, value);
  }
  assert.equal(dns.mock.callCount(), 0);
  assert.equal(outbound.mock.callCount(), 0);
});

test('all DNS answers must be public IPv4 and off every directly attached subnet', async t => {
  const bad = [
    '0.2.3.4', '10.4.5.6', '100.127.255.255', '127.9.8.7', '168.63.129.16', '169.254.169.254',
    '172.31.255.255', '192.0.0.9', '192.0.2.1', '192.31.196.1', '192.52.193.1',
    '192.88.99.3', '192.168.1.1', '192.175.48.4', '198.19.255.255', '198.51.100.1',
    '203.0.113.1', '239.255.255.255', '240.0.0.0', '255.255.255.255',
    '::ffff:8.8.8.8', '::1', '01.02.03.04', '8.8.8.8\0', '11.12.13.98', 'bad', {},
  ];
  t.mock.method(os, 'networkInterfaces', () => ({
    demo: [{ family: 'IPv4', cidr: '11.12.13.24/24' }],
  }));
  let answers;
  t.mock.method(Resolver.prototype, 'resolve4', async host => {
    assert.equal(host, 'www.mozilla.org.');
    return answers;
  });
  const outbound = refuseOutbound(t);
  const proxy = await proxyFor(t);
  for (answers of [[], null, ...bad.map(item => ['8.8.8.8', item]), ['127.0.0.1', '8.8.8.8'],
    Array(65).fill('8.8.8.8')]) {
    assert.match(await exchange(proxy, request('www.mozilla.org:443')), /^HTTP\/1\.1 403 /);
  }
  assert.equal(outbound.mock.callCount(), 0);
});

test('one fully vetted answer is pinned; early data and later bytes traverse the tunnel', async t => {
  const dns = t.mock.method(Resolver.prototype, 'resolve4', async () => ['8.8.8.8', '9.9.9.9']);
  const port = await localService(t, socket => socket.pipe(socket));
  const outbound = directToFixture(t, port);
  const proxy = await proxyFor(t);
  const client = await clientFor(proxy);
  const received = [];
  let sentLater = false;
  const completed = new Promise(resolve => {
    client.on('data', chunk => {
      received.push(chunk);
      const text = Buffer.concat(received).toString();
      if (!sentLater && text.includes('early')) {
        sentLater = true;
        client.write('later');
      }
      if (text.endsWith('earlylater')) resolve(text);
    });
  });
  client.write(authorized(proxy, request('WWW.MOZILLA.ORG.:443')) + 'early');
  try {
    assert.equal(await completed, 'HTTP/1.1 200 Connection Established\r\n\r\nearlylater');
  } finally {
    const closed = once(client, 'close');
    await Promise.all([proxy.close(), proxy.close(), closed]);
  }
  assert.equal(dns.mock.callCount(), 1);
  assert.equal(dns.mock.calls[0].arguments[0], 'www.mozilla.org.');
  assert.equal(outbound.mock.callCount(), 1);
});

test('DNS failure and a failed pinned dial refuse without any alternate connection', async t => {
  const dns = t.mock.method(Resolver.prototype, 'resolve4', async () => { throw new Error('DNS failed'); });
  const outbound = refuseOutbound(t);
  const proxy = await proxyFor(t);
  assert.match(await exchange(proxy, request('mozilla.org:443')), /^HTTP\/1\.1 403 /);
  assert.equal(outbound.mock.callCount(), 0);
  dns.mock.mockImplementation(async () => ['8.8.8.8', '9.9.9.9']);
  assert.match(await exchange(proxy, request('mozilla.org:443')), /^HTTP\/1\.1 403 /);
  assert.equal(outbound.mock.callCount(), 1);
  assert.equal(outbound.mock.calls[0].arguments[0].host, '8.8.8.8');
});

test('shutdown cancels pending DNS, suppresses late resolution, and closes the listener', async t => {
  const started = Promise.withResolvers();
  const pending = Promise.withResolvers();
  t.mock.method(Resolver.prototype, 'resolve4', () => {
    started.resolve();
    return pending.promise;
  });
  const cancelled = t.mock.method(Resolver.prototype, 'cancel', () => {});
  const outbound = refuseOutbound(t);
  const proxy = await proxyFor(t);
  const client = await clientFor(proxy);
  const closed = once(client, 'close');
  client.write(authorized(proxy, request('mozilla.org:443')));
  await started.promise;
  await Promise.all([proxy.close(), closed]);
  pending.resolve(['8.8.8.8']);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancelled.mock.callCount(), 1);
  assert.equal(outbound.mock.callCount(), 0);
  await assert.rejects(clientFor(proxy), { code: 'ECONNREFUSED' });
});

test('client disconnect while DNS is pending cancels without dialing', async t => {
  const started = Promise.withResolvers();
  const cancelled = Promise.withResolvers();
  const pending = Promise.withResolvers();
  t.mock.method(Resolver.prototype, 'resolve4', () => {
    started.resolve();
    return pending.promise;
  });
  t.mock.method(Resolver.prototype, 'cancel', () => cancelled.resolve());
  const outbound = refuseOutbound(t);
  const proxy = await proxyFor(t);
  const client = await clientFor(proxy);
  client.write(authorized(proxy, request('mozilla.org:443')));
  await started.promise;
  client.destroy();
  await cancelled.promise;
  pending.resolve(['8.8.8.8']);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(outbound.mock.callCount(), 0);
});

test('shutdown destroys a pinned upstream socket before its handshake can complete', async t => {
  t.mock.method(Resolver.prototype, 'resolve4', async () => ['8.8.8.8']);
  const pending = Promise.withResolvers();
  const mockSocket = new net.Socket();
  t.mock.method(net, 'createConnection', () => {
    pending.resolve();
    return mockSocket;
  });
  const proxy = await proxyFor(t);
  const client = await clientFor(proxy);
  const closed = once(client, 'close');
  client.write(authorized(proxy, request('mozilla.org:443')));
  await pending.promise;
  await Promise.all([proxy.close(), closed]);
  assert.ok(mockSocket.destroyed);
});

test('a tunnel exceeding its byte allowance is closed before extra bytes reach the client', async t => {
  t.mock.method(Resolver.prototype, 'resolve4', async () => ['8.8.8.8']);
  const chunk = Buffer.alloc(256 * 1024);
  const port = await localService(t, socket => {
    socket.on('error', () => {});
    let chunks = 0;
    function send() {
      while (chunks < 132 && !socket.destroyed) {
        chunks++;
        if (!socket.write(chunk)) return;
      }
      socket.end();
    }
    socket.on('drain', send);
    send();
  });
  directToFixture(t, port);
  const proxy = await proxyFor(t);
  const client = await clientFor(proxy);
  let received = 0;
  client.on('data', data => { received += data.length; });
  const closed = once(client, 'close');
  client.write(authorized(proxy, request('mozilla.org:443')));
  await closed;
  const payload = received - Buffer.byteLength('HTTP/1.1 200 Connection Established\r\n\r\n');
  assert.ok(payload > 0 && payload <= 32 * 1024 * 1024);
});

test('concurrent unparsed sockets are bounded and shutdown drains all clients', async t => {
  const outbound = refuseOutbound(t);
  const proxy = await proxyFor(t);
  const clients = [];
  for (let i = 0; i < 32; i++) clients.push(await clientFor(proxy));
  // Systems reset or close a socket dropped at the accept limit.
  const extra = await exchange(proxy, 'X').catch(error => {
    assert.equal(error.code, 'ECONNRESET');
    return '';
  });
  assert.equal(extra, '');
  const closed = clients.map(client => once(client, 'close'));
  await Promise.all([proxy.close(), ...closed]);
  assert.equal(outbound.mock.callCount(), 0);
});

test('rejected handshakes replenish separately from the authenticated lifetime budget', async t => {
  let clock = 0;
  const dns = t.mock.method(Resolver.prototype, 'resolve4', async () => []);
  refuseOutbound(t);
  const proxy = await startPublicProxy({connectionLimit:1, burst:1, now:() => clock});
  t.after(() => proxy.close());
  const message = request('example.com:443');
  assert.match(await exchange(proxy, message, false), /^HTTP\/1\.1 407 /);
  const limited = await exchange(proxy, message, false).catch(error => {
    assert.equal(error.code, 'ECONNRESET');
    return '';
  });
  assert.equal(limited, '');
  clock += 1000;
  assert.match(await exchange(proxy, message), /^HTTP\/1\.1 403 /);
  assert.equal(dns.mock.callCount(), 1);
  assert.match(await exchange(proxy, message), /^HTTP\/1\.1 403 /);
  assert.equal(dns.mock.callCount(), 1);
});
