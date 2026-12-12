import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as settle} from 'node:timers/promises';

// The same tests run in the flat staging folder and under test/ in Voost X.
const {mountDronePanel} = await import(import.meta.url.endsWith('/test/drone-panel.test.mjs')
  ? '../drone-panel.js' : './drone-panel.js');

const origin = 'http://127.0.0.1:8797';
const waiting = {
  ready:false, localTest:false, codec:null,
  address:'rtmp://100.64.0.2:19350/live/' + 'a1'.repeat(16)
};

class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.attrs = {};
    this.value = '';
    this.hidden = false;
  }
  append(...nodes) {
    for (const node of nodes) node.parentElement = this;
    this.children.push(...nodes);
  }
  prepend(node) {
    const siblings = node.parentElement.children;
    siblings.splice(siblings.indexOf(node), 1);
    this.children.unshift(node);
    node.parentElement = this;
  }
  showModal() { this.open = true; this.opener = document.activeElement; }
  close() { this.open = false; this.opener?.focus(); }
  after(node) {
    const siblings = this.parentElement.children;
    siblings.splice(siblings.indexOf(this) + 1, 0, node);
    node.parentElement = this.parentElement;
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name] ?? null; }
  removeAttribute(name) { delete this.attrs[name]; delete this[name]; }
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text || this.children.map(node => node.textContent).join(' '); }
  get visibleText() {
    if (this.hidden || (this.tag === 'dialog' && !this.open)) return '';
    return this.text || this.children.map(node => node.visibleText).join(' ');
  }
  set innerHTML(_) { throw Error('Use DOM nodes'); }
  all() { return [this, ...this.children.flatMap(node => node.all())]; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  focus() { document.activeElement = this; }
  select() { this.selection = this.value; }
}

function laptop(t) {
  const head = new Element('head'), body = new Element('body'), intro = new Element('div');
  const source = new Element('nav'), play = new Element('button');
  source.value = 'demo';
  play.textContent = 'Pornește';
  intro.append(source);
  body.append(intro, play);
  const byId = id => body.all().find(node => node.id === id);
  const doc = Object.assign(new EventTarget(), {
    head, body, documentElement:new Element('html'), hidden:false,
    createElement:tag => new Element(tag), getElementById:byId,
    querySelector:selector => selector === '.intro' ? intro : null
  });
  globalThis.document = doc;
  globalThis.location = {origin};
  t.after(() => { delete globalThis.document; delete globalThis.location; });
  const calls = [], timers = new Map(), clipboard = [], blobs = new Set();
  const nav = {clipboard:{writeText:async text => clipboard.push(text)}};
  t.mock.getter(globalThis, 'navigator', () => nav);
  t.mock.method(URL, 'createObjectURL', blob => {
    assert.equal(blob.type, 'image/png');
    blobs.add('blob:local');
    return 'blob:local';
  });
  t.mock.method(URL, 'revokeObjectURL', url => blobs.delete(url));
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => { timers.set(fn, delay); return fn; });
  t.mock.method(globalThis, 'clearTimeout', fn => timers.delete(fn));
  const ui = {
    doc, calls, timers, clipboard, source, play, nav, blobs,
    status:async () => ({ok:true, json:async () => waiting}),
    qr:async () => ({ok:true, blob:async () => new Blob(['synthetic'], {type:'image/png'})}),
    hide(hidden) {
      doc.hidden = hidden;
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    async tick() {
      assert.equal(timers.size, 1);
      const [[fn, delay]] = timers;
      timers.delete(fn);
      fn();
      await settle();
      return delay;
    },
    get panel() { return body.children[1]; },
    get field() { return ui.panel.all().find(node => node.tag === 'textarea'); },
    get image() { return ui.panel.all().find(node => node.tag === 'img'); },
    button:pattern => ui.panel.all().find(node => node.tag === 'button' && pattern.test(node.textContent))
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({url, options});
    if (url === '/api/drone/status') return ui.status(options.signal);
    if (url === '/api/drone/qr.png') return ui.qr(options.signal);
    throw Error('Unexpected request');
  });
  return ui;
}

test('only the marked laptop mounts one receiver beside the sources and keeps the address private', async t => {
  const ui = laptop(t);
  mountDronePanel();
  document.body.dataset.drone = '1';
  location.origin = 'http://127.0.0.1:8796';
  mountDronePanel();
  location.origin = 'http://localhost:8797';
  mountDronePanel();
  assert.equal(ui.calls.length, 0);
  assert.equal(document.head.children.length, 0);
  location.origin = origin;
  mountDronePanel();
  mountDronePanel();
  await settle();
  assert.equal(document.head.children.length, 1);
  assert.equal(document.head.children[0].href, './drone-panel.css');
  assert.equal(document.body.children.length, 3);
  assert.match(ui.panel.textContent, /DJI Mini 2 Fly More Combo/);
  assert.match(ui.panel.textContent, /așteaptă fluxul/i);
  assert.equal(ui.panel.all().some(node => node.value || node.src || node.textContent.includes(waiting.address)), false);
  assert.equal(ui.button(/telefon/i).getAttribute('aria-expanded'), 'false');
  assert.deepEqual(ui.calls.map(call => call.url), ['/api/drone/status']);
  const {options} = ui.calls[0];
  assert.equal(options.method ?? 'GET', 'GET');
  assert.equal(options.mode, 'same-origin');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers, undefined);
  assert.equal(ui.source.value, 'demo');
  assert.equal(ui.play.textContent, 'Pornește');
});

test('operator reveals QR, selects or copies the RTMP address, then removes both from the page', async t => {
  const ui = laptop(t);
  document.documentElement.dataset.drone = '1';
  mountDronePanel();
  await settle();
  const toggle = ui.button(/telefon/i);
  const details = document.getElementById(toggle.getAttribute('aria-controls'));
  assert.ok(details.hidden);
  toggle.click();
  await settle();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(details.hidden, false);
  assert.match(details.textContent, /Tailscale.*DJI Fly › GO FLY › … › Transmission › Live Streaming Platforms › RTMP.*720p.*Start.*analiza.*laptop/);
  assert.equal(ui.field.value, waiting.address);
  assert.equal(ui.field.readOnly, true);
  assert.equal(ui.image.src, 'blob:local');
  assert.equal(ui.image.hidden, false);
  assert.equal(ui.calls[1].url, '/api/drone/qr.png');
  assert.equal(ui.calls[1].options.cache, 'no-store');
  assert.equal(ui.calls[1].options.mode, 'same-origin');
  assert.deepEqual(ui.clipboard, []);
  ui.button(/Selectează/).click();
  assert.equal(document.activeElement, ui.field);
  assert.equal(ui.field.selection, waiting.address);
  ui.button(/Copiază/).click();
  await settle();
  assert.deepEqual(ui.clipboard, [waiting.address]);
  assert.match(details.textContent, /copiată/i);
  await ui.tick();
  assert.equal(ui.calls.length, 3);
  assert.equal(ui.field.selection, waiting.address);
  toggle.click();
  assert.ok(details.hidden);
  assert.equal(ui.field.value, '');
  assert.equal(ui.blobs.size, 0);
  assert.ok(!ui.image.src);
  assert.equal(ui.source.value, 'demo');
  assert.equal(ui.play.textContent, 'Pornește');
});

test('phoneCopy uses the Tailscale copy page and a plain RTMP QR needs a text scanner', async t => {
  const ui = laptop(t);
  document.body.dataset.drone = '1';
  let status = {...waiting, phoneCopy:true};
  ui.status = async () => ({ok:true, json:async () => status});
  mountDronePanel();
  await settle();
  const toggle = ui.button(/telefon/i);
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.field.value, '');
  toggle.click();
  await settle();
  assert.match(ui.panel.visibleText, /telefonul.*cablu.*telecomanda RC-N1.*imaginea.*DJI Fly/);
  assert.match(ui.panel.visibleText, /Tailscale.*Scanează.*pagina.*telefon.*copiază.*RTMP/);
  assert.match(ui.image.alt, /pagin.*copiere/i);
  assert.doesNotMatch(ui.panel.visibleText, /scaner/i);
  assert.match(ui.panel.visibleText, /720p.*Start.*semnal.*manual.*analiza pe laptop.*Înregistrează proba.*microSD/);

  status = waiting;
  await ui.tick();
  assert.equal(ui.field.value, '');
  assert.equal(ui.blobs.size, 0);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  toggle.click();
  await settle();
  assert.match(ui.image.alt, /adresa RTMP/);
  assert.match(ui.panel.visibleText, /QR.*doar adresa RTMP.*scaner.*copia.*text/i);
  assert.doesNotMatch(ui.panel.visibleText, /pagina.*telefon/);
  status = {...waiting, phoneCopy:false};
  await ui.tick();
  assert.equal(ui.field.value, waiting.address);
  assert.deepEqual(ui.clipboard, []);
});

test('enlarging reuses the private QR and hiding the tab also clears the enlarged view', async t => {
  const ui = laptop(t);
  document.body.dataset.drone = '1';
  ui.status = async () => ({ok:true, json:async () => ({...waiting, phoneCopy:true})});
  mountDronePanel();
  await settle();
  const toggle = ui.button(/telefon/i);
  toggle.click();
  await settle();
  const enlarge = ui.button(/Mărește.*QR/);
  assert.ok(enlarge);
  const viewer = document.getElementById(enlarge.getAttribute('aria-controls'));
  const original = ui.image;
  enlarge.focus();
  enlarge.click();
  assert.ok(viewer.open);
  assert.ok(viewer.all().includes(original));
  assert.equal(original.src, 'blob:local');
  ui.button(/Închide/).click();
  assert.ok(!viewer.open);
  assert.equal(document.activeElement, enlarge);
  assert.equal(ui.image.src, 'blob:local');
  assert.equal(ui.field.value, waiting.address);

  enlarge.click();
  ui.panel.dispatchEvent(Object.assign(new Event('keydown'), {key:'Escape'}));
  viewer.dispatchEvent(new Event('cancel'));
  assert.ok(!viewer.open);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  enlarge.click();
  assert.ok(viewer.open);
  assert.equal(ui.calls.length, 2);
  ui.hide(true);
  assert.ok(!viewer.open);
  assert.equal(ui.blobs.size, 0);
  assert.ok(!original.src);
  assert.equal(ui.field.value, '');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  ui.hide(false);
  await settle();
  assert.ok(!ui.image.src);
  assert.equal(ui.field.value, '');
  assert.equal(ui.calls.length, 3);
});

test('QR failure leaves manual copy usable when the clipboard is denied or missing', async t => {
  const ui = laptop(t);
  document.body.dataset.drone = '1';
  ui.qr = async () => ({ok:false});
  mountDronePanel();
  await settle();
  const toggle = ui.button(/telefon/i);
  toggle.click();
  await settle();
  assert.match(ui.panel.textContent, /QR indisponibil/);
  assert.ok(ui.image.hidden);
  assert.doesNotMatch(ui.panel.visibleText, /Mărește|scaner/i);
  assert.equal(ui.field.value, waiting.address);
  for (const clipboard of [{writeText:async () => { throw Error('denied'); }}, undefined]) {
    ui.nav.clipboard = clipboard;
    ui.field.selection = '';
    ui.button(/Copiază/).click();
    await settle();
    assert.equal(ui.field.selection, waiting.address);
    assert.equal(document.activeElement, ui.field);
    assert.match(ui.panel.textContent, /Copiere automată indisponibilă.*Ctrl\+C/);
  }
  ui.panel.dispatchEvent(Object.assign(new Event('keydown'), {key:'Escape'}));
  assert.equal(ui.field.value, '');
  assert.equal(document.activeElement, toggle);
});

test('receiver signal, local test and changed address are distinct from starting the analysis', async t => {
  const ui = laptop(t);
  document.body.dataset.drone = '1';
  mountDronePanel();
  await settle();
  const state = ui.panel.all().find(node => node.getAttribute('role') === 'status');
  const toggle = ui.button(/telefon/i);
  toggle.click();
  await settle();
  const live = {...waiting, ready:true, codec:'h264'};
  ui.status = async () => ({ok:true, json:async () => live});
  assert.equal(await ui.tick(), 3000);
  assert.match(state.visibleText, /Semnal primit pe receptor.*H\.264/);
  assert.doesNotMatch(state.visibleText, /analiz|TEST LOCAL/i);
  assert.equal(ui.field.value, waiting.address);
  const changed = {...live, address:waiting.address.replace('100.64.0.2', '127.0.0.1'), localTest:true};
  ui.status = async () => ({ok:true, json:async () => changed});
  await ui.tick();
  assert.match(state.visibleText, /TEST LOCAL.*Semnal primit/);
  assert.equal(ui.field.value, '');
  assert.equal(ui.blobs.size, 0);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  toggle.click();
  await settle();
  assert.equal(ui.field.value, changed.address);
  assert.equal(ui.play.textContent, 'Pornește');
  assert.equal(ui.source.value, 'demo');
});

test('compatibility separates RTMP reception, conversion and readiness from manual recording', async t => {
  const ui = laptop(t);
  document.body.dataset.drone = '1';
  let status = {...waiting, compat:true, sourceReady:false};
  ui.status = async () => ({ok:true, json:async () => status});
  mountDronePanel();
  await settle();
  const state = ui.panel.all().find(node => node.getAttribute('role') === 'status');
  assert.match(state.visibleText, /Compatibilitate.*așteaptă.*RTMP/);
  assert.doesNotMatch(ui.panel.visibleText, /primit|conversia|Înregistrează proba/);

  status = {...status, sourceReady:true};
  await ui.tick();
  assert.match(state.visibleText, /Compatibilitate.*RTMP primit.*conversia/);
  assert.doesNotMatch(ui.panel.visibleText, /gata de analiză|Înregistrează proba/);

  status = {...status, ready:true, codec:'H264'};
  await ui.tick();
  assert.match(state.visibleText, /Compatibilitate.*gata de analiză.*H\.264/);
  assert.match(ui.panel.visibleText, /manual.*Înregistrează proba.*REC/);
  assert.equal(ui.play.textContent, 'Pornește');
  assert.equal(ui.source.value, 'demo');
  assert.equal(ui.field.value, '');
  assert.ok(!ui.image.src);

  status = {...waiting, sourceReady:true};
  await ui.tick();
  assert.match(state.visibleText, /așteaptă fluxul/);
  assert.doesNotMatch(ui.panel.visibleText, /Compatibilitate|conversia|primit|Înregistrează proba/);
  status = {...waiting, compat:false, ready:true};
  await ui.tick();
  assert.match(state.visibleText, /Semnal primit pe receptor/);
  assert.doesNotMatch(state.visibleText, /Compatibilitate|conversia|analiză/);
  assert.match(ui.panel.visibleText, /manual.*Înregistrează proba/);
});

test('receiver errors and invalid responses remove the private data until a fresh disclosure', async t => {
  const ui = laptop(t);
  const healthy = ui.status;
  document.body.dataset.drone = '1';
  mountDronePanel();
  await settle();
  const toggle = ui.button(/telefon/i);
  const invalid = overrides => async () => ({ok:true, json:async () => ({...waiting, ...overrides})});
  for (const fail of [
    async () => { throw Error('unavailable'); },
    async () => ({ok:false, json:async () => waiting}),
    async () => ({ok:true, json:async () => { throw SyntaxError('invalid JSON'); }}),
    invalid({address:waiting.address.replace('100.', '999.')}),
    invalid({address:waiting.address.slice(0, -1)}),
    invalid({address:waiting.address + '?other=1'}),
    invalid({address:'<img onerror=alert(1)>'}),
    invalid({ready:'true'}), invalid({localTest:null}), invalid({codec:[]}),
    invalid({compat:'true'}), invalid({sourceReady:1}), invalid({phoneCopy:'false'})
  ]) {
    toggle.click();
    await settle();
    assert.ok(ui.image.src);
    ui.status = fail;
    await ui.tick();
    assert.match(ui.panel.visibleText, /Receptor indisponibil/);
    assert.ok(toggle.disabled);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(ui.field.value, '');
    assert.ok(!ui.image.src);
    assert.equal(ui.blobs.size, 0);
    ui.status = healthy;
    await ui.tick();
    assert.equal(toggle.disabled, false);
    assert.equal(ui.field.value, '');
    assert.ok(!ui.image.src);
  }
});

test('in-flight status checks do not overlap or publish stale results across tab changes', async t => {
  const ui = laptop(t);
  document.documentElement.dataset.drone = '1';
  ui.hide(true);
  const healthy = ui.status;
  const stalled = Promise.withResolvers();
  ui.status = () => stalled.promise;
  mountDronePanel();
  assert.equal(ui.calls.length, 0);
  ui.hide(false);
  ui.hide(false);
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.timers.size, 0);
  ui.hide(true);
  assert.equal(ui.calls[0].options.signal.aborted, true);
  ui.hide(false);
  assert.equal(ui.calls.length, 1);
  ui.status = healthy;
  stalled.resolve({ok:true, json:async () => ({...waiting, ready:true})});
  await settle();
  assert.doesNotMatch(ui.panel.visibleText, /Semnal primit/);
  assert.equal(await ui.tick(), 0);
  assert.match(ui.panel.visibleText, /așteaptă fluxul/);
  assert.equal(ui.calls.length, 2);
  ui.hide(true);
  assert.equal(ui.timers.size, 0);
});

test('hiding the tab clears the address and discards late QR and clipboard responses', async t => {
  const ui = laptop(t);
  document.body.dataset.drone = '1';
  const png = ui.qr, qr = Promise.withResolvers(), copy = Promise.withResolvers();
  ui.qr = () => qr.promise;
  ui.nav.clipboard.writeText = () => copy.promise;
  mountDronePanel();
  await settle();
  const toggle = ui.button(/telefon/i);
  toggle.click();
  ui.button(/Copiază/).click();
  ui.hide(true);
  assert.equal(ui.field.value, '');
  assert.equal(ui.calls[1].options.signal.aborted, true);
  assert.equal(ui.timers.size, 0);
  ui.hide(false);
  await settle();
  qr.resolve(await png());
  copy.reject(Error('denied'));
  await settle();
  assert.equal(ui.field.value, '');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.ok(!ui.image.src);
  assert.equal(ui.blobs.size, 0);
  assert.notEqual(document.activeElement, ui.field);
});

test('a timed-out status clears the address, then retries without a second timer', async t => {
  const ui = laptop(t);
  document.body.dataset.drone = '1';
  mountDronePanel();
  await settle();
  const toggle = ui.button(/telefon/i);
  toggle.click();
  await settle();
  const deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  ui.status = signal => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once:true});
  });
  await ui.tick();
  assert.equal(ui.timers.size, 0);
  deadline.abort();
  await settle();
  assert.match(ui.panel.visibleText, /Receptor indisponibil/);
  assert.ok(toggle.disabled);
  assert.equal(ui.field.value, '');
  assert.equal(ui.blobs.size, 0);
  assert.equal(ui.timers.size, 1);
});
