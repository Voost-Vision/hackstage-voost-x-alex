import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import test from 'node:test';
import { phoneUrl } from '../drone-phone.mjs';

const ip = '100.80.0.7';
const name = 'demo-1.lab.ts.net';
const url = `https://${name}:8843/drone-copy.html`;
const html = '<link rel="stylesheet" href="./drone-copy.css"><script src="/drone-copy.js"></script>';

function simulation(address = ip, body = html) {
  const calls = { status: [], https: [] };
  const self = { DNSName: `${name}.`, TailscaleIPs: ['::1', address] };
  const page = {
    statusCode: 200, complete: true,
    socket: { authorized: true, remoteAddress: address },
  };
  const io = {
    networkInterfaces: () => ({ tunnel: [{ family: 'IPv4', internal: false, address }] }),
    async run(...args) {
      calls.status.push(args);
      return { stdout: JSON.stringify({ Self: self }) };
    },
    get(options, receive) {
      calls.https.push(options);
      const request = new EventEmitter();
      const response = Object.assign(Readable.from([body.slice(0, -16), body.slice(-16)]), page);
      queueMicrotask(() => receive(response));
      return request;
    },
  };
  return { calls, self, page, io };
}

test('telefonul primește URL-ul MagicDNS verificat printr-un singur GET direct la IP-ul laptopului', async () => {
  const { io, calls } = simulation();
  assert.equal(await phoneUrl(ip, undefined, io), url);
  assert.equal(calls.status.length, 1);
  const [[program, args, options]] = calls.status;
  assert.equal(program, 'tailscale');
  assert.deepEqual(args, ['status', '--json']);
  assert.equal(options.windowsHide, true);
  assert.ok(!options.shell);
  assert.equal(calls.https.length, 1);
  const [request] = calls.https;
  assert.equal(request.hostname, ip);
  assert.equal(request.localAddress, ip);
  assert.equal(request.port, 8843);
  assert.equal(request.path, '/drone-copy.html');
  assert.equal(request.servername, name);
  assert.deepEqual(request.headers, { Host: `${name}:8843` });
  assert.equal(request.rejectUnauthorized, true);
  assert.equal(request.checkServerIdentity, undefined);
  assert.equal(request.agent, false);
  assert.equal(request.auth, undefined);
  assert.equal(request.signal, options.signal);
});

test('loopback, adresele din afara 100.64.0.0/10 și apelurile anulate nu fac nicio verificare', async () => {
  const { io, calls } = simulation();
  let reads = 0;
  io.networkInterfaces = () => { reads++; return {}; };
  for (const address of ['127.0.0.1', '100.63.255.255', '100.128.0.0', '101.80.0.7',
    '100.80.0.256', '100.080.0.7', '100.80.0.7:8843', '::ffff:100.80.0.7', null, 1]) {
    assert.equal(await phoneUrl(address, undefined, io), '');
  }
  assert.equal(await phoneUrl(ip, AbortSignal.abort(), io), '');
  assert.equal(reads, 0);
  assert.deepEqual(calls, { status: [], https: [] });
});

test('acceptă ambele capete ale intervalului Tailscale dacă interfața este locală', async () => {
  for (const address of ['100.64.0.0', '100.127.255.255']) {
    assert.equal(await phoneUrl(address, undefined, simulation(address).io), url);
  }
});

test('adresa trebuie să existe pe o interfață IPv4 locală diferită de loopback', async () => {
  for (const change of [{ address: '100.80.0.8' }, { internal: true }, { family: 'IPv6' }]) {
    const { io, calls } = simulation();
    io.networkInterfaces = () => ({ tunnel: [{ family: 'IPv4', internal: false, address: ip, ...change }] });
    assert.equal(await phoneUrl(ip, undefined, io), '');
    assert.deepEqual(calls, { status: [], https: [] });
  }
});

test('numele este citit la fiecare cerere din Self și se acceptă cu sau fără punct terminal', async () => {
  const { io, self, calls } = simulation();
  assert.equal(await phoneUrl(ip, undefined, io), url);
  self.DNSName = 'STATION-2.test-lab.ts.net';
  assert.equal(await phoneUrl(ip, undefined, io), 'https://station-2.test-lab.ts.net:8843/drone-copy.html');
  assert.equal(calls.https.at(-1).servername, 'station-2.test-lab.ts.net');
});

test('nu probează un nume care nu este MagicDNS sau care conține alte părți de URL', async () => {
  for (const invalid of [null, 123, '', '.lab.ts.net', 'lab.ts.net', 'a.b.c.ts.net', 'a.lab.ts.net..',
    '-a.lab.ts.net', 'a-.lab.ts.net', 'a.b_.ts.net', 'x'.repeat(64) + '.lab.ts.net',
    'station.lab.ts.net.example', 'https://a.lab.ts.net', 'a@b.lab.ts.net', 'a.lab.ts.net:8843',
    'a.lab.ts.net/path', 'a.lab.ts.net\n', 'a.lab.ts.net?x=1']) {
    const { io, self, calls } = simulation();
    self.DNSName = invalid;
    assert.equal(await phoneUrl(ip, undefined, io), '');
    assert.equal(calls.https.length, 0);
  }
});

test('IP-ul apare în lista Self, fără a-l prelua din Peer sau din alte câmpuri', async () => {
  const { io, calls, self } = simulation();
  for (const Self of [null, {}, { ...self, TailscaleIPs: '100.80.0.7' }, { ...self, TailscaleIPs: ['100.80.0.8'] }]) {
    io.run = async () => ({ stdout: JSON.stringify({ Self, TailscaleIPs: [ip], Peer: { other: self } }) });
    assert.equal(await phoneUrl(ip, undefined, io), '');
  }
  assert.equal(calls.https.length, 0);
});

test('absența comenzii sau un răspuns invalid opresc verificarea fără HTTPS', async () => {
  const { io, calls } = simulation();
  io.run = async () => { throw new Error('ENOENT'); };
  assert.equal(await phoneUrl(ip, undefined, io), '');
  io.run = async () => ({ stdout: '{' });
  assert.equal(await phoneUrl(ip, undefined, io), '');
  assert.equal(calls.https.length, 0);
});

test('respinge certificatele nevalidate, alt IP, paginile incomplete și orice status diferit de 200', async () => {
  for (const change of [
    { socket: { authorized: false, remoteAddress: ip } },
    { socket: { authorized: true, remoteAddress: '100.80.0.8' } },
    { complete: false }, { statusCode: 404 }, { statusCode: 401 },
    { statusCode: 302, headers: { location: '/elsewhere' } },
  ]) {
    const { io, page, calls } = simulation();
    Object.assign(page, change);
    assert.equal(await phoneUrl(ip, undefined, io), '');
    assert.equal(calls.https.length, 1);
  }
});

test('ambele resurse ale paginii sunt obligatorii, inclusiv când HTML-ul vine în fragmente', async () => {
  for (const body of ['', 'drone-copy.js', 'drone-copy.css', html.replace('.js', '.json'),
    html.replace('.css', '.css.bak'), html + 'x'.repeat(256 * 1024)]) {
    const { io } = simulation(ip, body);
    assert.equal(await phoneUrl(ip, undefined, io), '');
  }
  assert.equal(await phoneUrl(ip, undefined, simulation(ip, html.replace('.js', '.js?v=2')).io), url);
});

test('un server oprit sau o eroare TLS lasă linkul gol', async () => {
  const { io } = simulation();
  io.get = () => {
    const request = new EventEmitter();
    queueMicrotask(() => request.emit('error', new Error('ECONNREFUSED')));
    return request;
  };
  assert.equal(await phoneUrl(ip, undefined, io), '');
  io.get = () => { throw new Error('TLS'); };
  assert.equal(await phoneUrl(ip, undefined, io), '');
});

test('o citire întreruptă după ambele resurse nu confirmă pagina', async () => {
  const { io, page } = simulation();
  io.get = (options, receive) => {
    async function* interrupted() {
      yield html;
      throw new Error('ECONNRESET');
    }
    receive(Object.assign(Readable.from(interrupted()), page));
    return new EventEmitter();
  };
  assert.equal(await phoneUrl(ip, undefined, io), '');
});

test('anularea în timpul comenzii ignoră inclusiv rezultatul sosit târziu', async () => {
  const { io, self, calls } = simulation();
  const controller = new AbortController();
  const command = Promise.withResolvers();
  io.run = () => command.promise;
  const pending = phoneUrl(ip, controller.signal, io);
  controller.abort();
  command.resolve({ stdout: JSON.stringify({ Self: self }) });
  assert.equal(await pending, '');
  assert.equal(calls.https.length, 0);
});

test('la anularea ferestrei se oprește și descărcarea în curs', async () => {
  const { io } = simulation();
  const controller = new AbortController();
  const started = Promise.withResolvers();
  io.get = options => {
    started.resolve(options.signal);
    return new EventEmitter();
  };
  const pending = phoneUrl(ip, controller.signal, io);
  const signal = await started.promise;
  controller.abort();
  assert.equal(signal.aborted, true);
  assert.equal(await pending, '');
});

test('termenul de 3 secunde include și o comandă fără răspuns', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { io, calls } = simulation();
  let active;
  io.run = (file, args, options) => {
    active = options.signal;
    return new Promise(() => {});
  };
  const pending = phoneUrl(ip, undefined, io);
  t.mock.timers.tick(3000);
  assert.equal(active.aborted, true);
  assert.equal(await pending, '');
  assert.equal(calls.https.length, 0);
});

test('cererea HTTPS nu primește alte 3 secunde după comandă', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { io } = simulation();
  const started = Promise.withResolvers();
  io.get = options => {
    started.resolve(options.signal);
    return new EventEmitter();
  };
  const pending = phoneUrl(ip, undefined, io);
  t.mock.timers.tick(1200);
  const signal = await started.promise;
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1800);
  assert.equal(signal.aborted, true);
  assert.equal(await pending, '');
});
