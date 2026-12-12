import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {setImmediate as settle} from 'node:timers/promises';
import {PoseControl} from '../vision.js';

const demo = 'https://voost-x-demo.voostvision.ro';
const shortDemo = 'https://x.voostvision.ro';
const site = 'https://voostvision.ro';
const directory = site + '/voost-x/';
const script = directory + 'app.js';
const laptop = 'http://localhost:8796';

function element() {
  const el = Object.assign(new EventTarget(), {
    dataset:{}, classList:{toggle(){}}, parentElement:{dataset:{},classList:{toggle(){},remove(){}}},
    after(){}, setAttribute(){}, removeAttribute(){}, append(){}, replaceChildren(){}, pause(){},
  });
  const ctx = {
    canvas:el, save(){}, restore(){}, setTransform(){}, clearRect(){}, beginPath(){}, closePath(){},
    arc(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, fillRect(){}, rect(){}, strokeRect(){},
    drawImage(){}, createLinearGradient:()=>({addColorStop(){}}),
  };
  el.getContext = type => type === '2d' ? ctx : null;
  return el;
}

async function openPage(t, href, moduleUrl = new URL('app.js', href).href) {
  const ui = {}, pixels = [];
  const byId = id => ui[id] ??= element();
  byId('poseMode').options = ['auto','full','lite','heavy'].map(value => ({value}));
  // Isolate Node's module cache per test without changing the URL seen by app.js.
  const file = new URL('../app.js', import.meta.url);
  const app = moduleUrl + '#case=' + encodeURIComponent(t.name);
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === app) return {url:app, shortCircuit:true};
      if (context.parentURL !== app) return next(name, context);
      if (name.startsWith('./pixel-')) pixels.push(new URL(name, app).href);
      return next(name, {...context,parentURL:file.href});
    },
    load(url, context, next) {
      if (url !== app) return next(url, context);
      const source = 'import.meta.url = ' + JSON.stringify(moduleUrl) + ';\n' + readFileSync(file,'utf8');
      return {format:'module',source,shortCircuit:true};
    },
  });
  const camera = t.mock.fn(async () => { throw Error('unexpected camera access'); });
  const pose = t.mock.method(PoseControl.prototype, 'load', async () => {});
  t.mock.getter(globalThis, 'navigator', () => ({mediaDevices:{getUserMedia:camera}}));
  const browser = {
    location:new URL(href), window:new EventTarget(), cancelAnimationFrame(){},
    document:Object.assign(new EventTarget(), {getElementById:byId,querySelector:byId,createElement:element}),
  };
  Object.assign(globalThis, browser);
  t.after(() => {
    hooks.deregister();
    for (const key of Object.keys(browser)) delete globalThis[key];
    assert.equal(camera.mock.callCount(), 0);
    assert.equal(pose.mock.callCount(), 0);
  });
  await import(app);
  await settle();
  return {ui,pixels};
}

for (const page of [demo + '/', shortDemo + '/', directory, directory + 'index.html']) {
  test(page + ' prepares rapid photos without a query, camera access, models or REC', async t => {
    const {ui,pixels} = await openPage(t, page);
    assert.equal(ui.source.dataset.source, 'camera');
    assert.equal(ui.poseMode.disabled, true);
    assert.equal(ui.pixelEnabled.checked, true);
    assert.equal(ui.pixelStatus.textContent, 'Pregătit');
    const base = new URL('.', page).href;
    assert.deepEqual(pixels.sort(), [base + 'pixel-alert.js', base + 'pixel-zoom.js']);
    assert.equal(ui.archive.hidden, true);
    assert.equal(ui.saveTests.checked, false);
    assert.equal(ui.recording.hidden, true);
    assert.equal(ui.play.textContent, 'Pornește camera');
  });
}

for (const [page, moduleUrl] of [
  ['http://voost-x-demo.voostvision.ro/'], [demo + ':8443/'], [demo + '.example/'],
  ['http://x.voostvision.ro/'], [shortDemo + ':8443/'], [shortDemo + '.example/'],
  ['https://other.voostvision.ro/'],
  ['http://voostvision.ro/voost-x/'], [site + ':8443/voost-x/'], [site + '.example/voost-x/'],
  [site + '/'], [site + '/', script], [site + '/voost-x', script], [site + '/voost-x-extra/', script],
  [directory + 'other.html', script], [directory + 'nested/', script],
  [directory, site + '/app.js'], [directory, directory + 'other.js'], [directory, script + '?v=1'],
  [directory, shortDemo + '/app.js'], [directory, site + ':8443/voost-x/app.js'],
  [directory, 'http://voostvision.ro/voost-x/app.js'],
]) {
  const label = moduleUrl ? page + ' with ' + moduleUrl : page;
  test('neither rapid=1 nor manual opt-in enables pixel modules on ' + label, async t => {
    const {ui,pixels} = await openPage(t, page + '?rapid=1', moduleUrl);
    assert.equal(ui.source.dataset.source, 'demo');
    ui.camera.onclick();
    ui.pixelEnabled.checked = true;
    await ui.pixelEnabled.onchange();
    assert.equal(ui.pixelEnabled.checked, false);
    assert.match(ui.pixelStatus.textContent, /indisponibil/i);
    assert.deepEqual(pixels, []);
  });
}

for (const [page, origin] of [
  [demo, shortDemo], [shortDemo, demo],
  [demo, laptop], [laptop, demo], [laptop, 'http://localhost:8797'],
]) {
  test(page + ' rejects pixel modules relative to app.js from ' + origin, async t => {
    const {ui,pixels} = await openPage(t, page + '/?rapid=1', origin + '/app.js');
    assert.equal(ui.source.dataset.source, 'camera');
    assert.equal(ui.pixelEnabled.checked, false);
    assert.match(ui.pixelStatus.textContent, /indisponibil/i);
    assert.deepEqual(pixels, []);
  });
}
