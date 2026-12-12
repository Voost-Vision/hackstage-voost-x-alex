import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const key = '0123456789abcdef'.repeat(2);
const address = 'rtmp://100.64.0.1:19350/live/' + key;
const html = readFileSync(new URL('../drone-copy.html', import.meta.url), 'utf8');
const js = readFileSync(new URL('../drone-copy.js', import.meta.url), 'utf8');

function target() {
  const events = new Map();
  return {
    addEventListener(type, handler) { events.set(type, handler); },
    fire(type) { return events.get(type)?.(); }
  };
}

function openPage(hash, options = {}) {
  const elements = {};
  for (const [tag, id] of html.matchAll(/<[^>]*\sid="([^"]+)"[^>]*>/g)) {
    elements[id] = {
      ...target(), hidden: /\shidden\b/.test(tag), value: '', textContent: '', dataset: {},
      setAttribute(name, value) { this[name] = value; },
      focus() { this.focused = true; },
      select() { this.selected = this.value; }
    };
  }
  const writes = [], replacements = [];
  const window = target();
  const document = {...target(), getElementById: id => elements[id]};
  const location = {hash, search: '?url=' + address};
  const history = {
    replaceState(state, title, path) {
      replacements.push([state, title, path]);
      location.hash = '';
      location.search = '';
    }
  };
  const navigator = {clipboard: {writeText: async text => { writes.push(text); }}};
  runInNewContext(js, {window, document, location, history, navigator, ...options});
  if (!options.history) assert.deepEqual(replacements, [[null, '', '/drone-copy.html']]);
  document.fire('DOMContentLoaded');
  return {...elements, window, document, location, writes, replacements};
}

test('Șterge fragmentul înainte de încărcarea paginii și copiază doar la apăsare', async () => {
  const page = openPage('#' + address);
  assert.equal(page.actions.hidden, false);
  assert.deepEqual(page.writes, []);
  assert.equal(JSON.stringify(page).includes(key), false);
  const copied = page.copy.fire('click');
  assert.deepEqual(page.writes, [address]);
  await copied;
  assert.match(page.status.textContent, /copiată/i);
  assert.equal(page.address.value, '');
  assert.ok(!page.status.textContent.includes(key));
});

test('Acceptă ambele capete ale intervalului Tailscale 100.64.0.0/10', async () => {
  for (const host of ['100.64.0.0', '100.99.8.234', '100.100.100.100', '100.127.255.255']) {
    const url = address.replace('100.64.0.1', host);
    const page = openPage('#' + url);
    await page.copy.fire('click');
    assert.deepEqual(page.writes, [url]);
  }
});

test('Respinge și elimină orice alt fragment fără afișare sau copiere', async () => {
  const invalid = [
    '', '#', '#' + encodeURIComponent(address), '#' + address + '/', '#' + address + '\n',
    '#' + address + '?x', '#' + address + '#', '# ' + address, '#' + address.slice(0, -1),
    '#' + address + 'a', '#' + address.replace(key, key.toUpperCase()), '#' + address.replace(key, 'z'.repeat(32)),
    '#' + address.replace('rtmp:', 'https:'), '#' + address.replace('rtmp:', 'RTMP:'),
    '#' + address.replace(':19350', ''), '#' + address.replace(':19350', ':1935'),
    '#' + address.replace('/live/', '/LIVE/'), '#' + address.replace('/live/', '/a/../live/'),
    ...['host.invalid', '127.0.0.1', '100.63.255.255', '100.128.0.0', '101.64.0.0',
      '100.64.256.0', '100.64.0.256', '100.064.0.1', '100.64.00.1', '100.64.0.01',
      '100.64.0.1.invalid', '100.64.0.1@host.invalid', 'user@100.64.0.1', '[::1]']
      .map(host => '#' + address.replace('100.64.0.1', host))
  ];
  for (const hash of invalid) {
    const page = openPage(hash);
    assert.ok(page.actions.hidden);
    assert.match(page.status.textContent, /scanează/i);
    await page.copy.fire('click');
    page.reveal.fire('click');
    assert.deepEqual(page.writes, []);
    assert.equal(page.address.value, '');
    assert.ok(page.manual.hidden);
    assert.ok(!page.status.textContent.includes(key));
  }
});

test('Un refuz sau lipsa clipboardului nu afișează cheia fără cererea operatorului', async () => {
  for (const navigator of [{}, {clipboard: {async writeText() { throw Error(address); }}}]) {
    const page = openPage('#' + address, {navigator});
    await page.copy.fire('click');
    assert.match(page.status.textContent, /manual/i);
    assert.ok(!page.status.textContent.includes(key));
    assert.ok(page.manual.hidden);
    assert.equal(page.address.value, '');

    page.reveal.fire('click');
    assert.equal(page.manual.hidden, false);
    assert.equal(page.reveal['aria-expanded'], 'true');
    assert.ok(page.address.focused);
    assert.equal(page.address.selected, address);
    page.reveal.fire('click');
    assert.ok(page.manual.hidden);
    assert.equal(page.reveal['aria-expanded'], 'false');
    assert.equal(page.address.value, '');
  }
});

test('Dacă istoricul nu poate fi curățat, păstrează comenzile inactive', async () => {
  const page = openPage('#' + address, {history: {replaceState() { throw Error(address); }}});
  assert.ok(page.actions.hidden);
  assert.match(page.status.textContent, /închide/i);
  assert.ok(!page.status.textContent.includes(key));
  await page.copy.fire('click');
  page.reveal.fire('click');
  assert.deepEqual(page.writes, []);
  assert.equal(page.address.value, '');
});

test('Ascunde la trecerea în fundal și uită adresa la părăsirea paginii', async () => {
  const page = openPage('#' + address);
  page.reveal.fire('click');
  assert.equal(page.address.value, address);
  page.document.hidden = true;
  page.document.fire('visibilitychange');
  assert.ok(page.manual.hidden);
  assert.equal(page.address.value, '');
  page.document.hidden = false;
  page.document.fire('visibilitychange');
  page.reveal.fire('click');
  assert.equal(page.address.value, address);
  page.window.fire('pagehide');
  assert.equal(page.address.value, '');
  assert.ok(page.actions.hidden);
  await page.copy.fire('click');
  assert.deepEqual(page.writes, []);
});

test('O rescanare în aceeași filă invalidează cheia și confirmarea anterioară', async () => {
  const next = address.replace(key, 'a'.repeat(32));
  const pending = Promise.withResolvers();
  const writes = [];
  const page = openPage('#' + address, {navigator: {clipboard: {
    writeText(text) { writes.push(text); return pending.promise; }
  }}});
  const first = page.copy.fire('click');
  page.reveal.fire('click');
  page.location.hash = '#' + next;
  page.window.fire('hashchange');
  assert.equal(page.location.hash, '');
  assert.equal(page.address.value, '');
  assert.ok(page.manual.hidden);
  pending.resolve();
  await first;
  assert.doesNotMatch(page.status.textContent, /copiată/i);
  await page.copy.fire('click');
  assert.deepEqual(writes, [address, next]);
  page.location.hash = '#greșit';
  page.window.fire('hashchange');
  assert.equal(page.location.hash, '');
  assert.ok(page.actions.hidden);
  await page.copy.fire('click');
  assert.deepEqual(writes, [address, next]);
});

test('Pagina în română are resurse locale, comenzi accesibile și nicio sursă de date externă', () => {
  const css = readFileSync(new URL('../drone-copy.css', import.meta.url), 'utf8');
  assert.match(html, /<html lang="ro">/);
  assert.match(html, /<script src="drone-copy\.js"><\/script>[\s\S]*<link rel="stylesheet" href="drone-copy\.css">/);
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /<style\b|\s(?:style|on\w+)=|https?:|rtmp:|<form\b|<video\b/i);
  assert.doesNotMatch(css, /@import|url\(/i);
  assert.doesNotMatch(js, /\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|mediaDevices|getUserMedia)\b/);
  assert.doesNotMatch(js, /\b(localStorage|sessionStorage|indexedDB|cookie|caches|console|innerHTML|readText)\b/);
  assert.doesNotMatch(js, /location\.(?!hash\b)/);
  assert.match(html, /id="status" role="status"/);
  assert.match(html, /id="actions" hidden/);
  assert.match(html, /<button id="copy" type="button"/);
  assert.match(html, /<button id="reveal"[^>]+aria-expanded="false" aria-controls="manual"/);
  assert.match(html, /id="manual" hidden/);
  assert.match(html, /<label for="address">[^<]+<\/label>/);
  assert.match(html, /<textarea id="address"[^>]+readonly autocomplete="off"[^>]*><\/textarea>/);
  assert.match(css, /:focus-visible/);
  const text = html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
  assert.match(text, /GO FLY › … › Transmisie › Live Streaming Platforms › RTMP/);
  assert.match(text, /Lipește adresa.*pornește transmisia din DJI Fly.*Pe laptop.*[Îî]ncepe analiza/);
  assert.match(text, /Cheia este privată.*repornești receptorul.*scanează din nou/);
});
