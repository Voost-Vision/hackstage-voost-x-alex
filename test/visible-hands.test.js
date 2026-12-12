import test from 'node:test';
import assert from 'node:assert/strict';
import {PoseControl} from '../vision.js';
import {HandOverlay} from '../hands.js';
import {CrossReview} from '../cross-review.js';

class Element {
  dataset = {};
  children = [];
  parentElement = {dataset:{}, classList:{toggle(){},remove(){}}};
  open = false;
  get firstElementChild() { return this.children[0] ?? null; }
  get childElementCount() { return this.children.length; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  prepend(node) {
    this.children.unshift(node);
    node.parentElement = this;
    node.isConnected = true;
  }
  remove() {
    this.parentElement.children = this.parentElement.children.filter(node => node !== this);
    this.isConnected = false;
  }
  focus() { document.activeElement = this; }
  scrollIntoView() { this.scrolled = true; }
  showModal() { this.open = true; this.focus(); }
  close(value) { this.open = false; this.returnValue = value; this.onclose(); }
  setAttribute() {}
  removeAttribute() {}
  load() {}
  async play() {}
  pause() {}
  getContext(type) {
    if (type !== '2d') return null;
    return {
      canvas:this, save(){}, restore(){}, setTransform(){}, clearRect(){}, drawImage(){}, putImageData(){},
      beginPath(){}, closePath(){}, moveTo(){}, lineTo(){}, arc(){}, stroke(){}, fill(){},
      fillRect(){}, rect(){}, strokeRect(){}, createLinearGradient:()=>({addColorStop(){}}),
    };
  }
}

// Simulate the worker reply for a local video. The monitor owns the list and the dialog.
async function monitor(t) {
  const ui = {};
  const byId = id => ui[id] ??= new Element();
  const video = Object.assign(byId('video'), {readyState:2,videoWidth:640,videoHeight:480,currentTime:0,duration:30});
  let time = 0, tick, reply, hit, pose;
  const browser = {
    document:Object.assign(new EventTarget(), {getElementById:byId,querySelector:byId,createElement:()=>new Element()}),
    window:new EventTarget(), location:{origin:'null'}, ImageData:class {},
    requestAnimationFrame(fn) { tick = fn; return 1; },
    cancelAnimationFrame() { tick = null; },
  };
  Object.assign(globalThis,browser);
  t.after(() => {
    ui.demo.onclick?.();
    for (const key of Object.keys(browser)) delete globalThis[key];
  });
  t.mock.method(performance,'now',() => time);
  t.mock.method(PoseControl.prototype,'load',async function () {
    this.model = {variant:'lite',close(){},run() {
      const poses = pose ? [pose] : [];
      return {poses,people:poses.length,landmarks:[]};
    }};
  });
  t.mock.method(HandOverlay.prototype,'sample',(_,callback) => { reply = callback; });
  t.mock.method(CrossReview.prototype,'observe',function () {
    this.activePoints = hit.points;
    return hit;
  });
  await import('../app.js?hands=' + encodeURIComponent(t.name));
  await Promise.allSettled([import('../motion.js'),import('../motion-map.js'),import('../skeleton.js')]);
  ui.motionEnabled.checked = false;
  ui.file.onchange({target:{files:[new Blob()]}});
  await ui.play.onclick();
  function frame() {
    time += 100;
    video.currentTime = time / 1000;
    tick();
  }
  const arms = x => [[x-42,218],[x+42,218],[x+32,144],[x-32,144]];
  function suggest(x, fromHandsOnly = true) {
    hit = {points:arms(x),held:1.3,ambiguous:true,fromHandsOnly};
    frame();
    reply({landmarks:[],width:1,pixels:new Uint8ClampedArray(4)});
    return ui.suggestions.firstElementChild;
  }
  function confirm(x) {
    pose = {arms:arms(x),crown:[x,204],span:120,shoulders:[[x-60,300],[x+60,300]]};
    for (let i=0; i<14; i++) frame();
    pose = null;
  }
  return {ui,suggest,confirm};
}

test('a hands-only hint invites manual review without opening a dialog or creating a signal', async t => {
  const {ui,suggest} = await monitor(t);
  ui.play.focus();
  const card = suggest(320);
  assert.equal(card.children[1].textContent,'Posibil X · verifică mâinile');
  assert.equal(ui.reviewLink.hidden,false);
  assert.equal(ui.reviewLink.textContent,'1 posibil X · verifică');
  assert.equal(document.activeElement,ui.play);
  assert.equal(ui.review.open,false);
  assert.equal(Number(ui.count.textContent),0);
  assert.deepEqual(window.voostExport().events,[]);
  ui.reviewLink.onclick();
  assert.equal(document.activeElement,card);
  assert.ok(card.scrolled);
  assert.equal(ui.review.open,false);
  card.onclick();
  assert.equal(ui.reviewTitle.textContent,'Verifică indiciul');
  assert.match(ui.detail.textContent,/modelele nu confirmă complet .*coatelor/i);
  assert.match(ui.detail.textContent,/verifică brațele în imaginea originală/i);
  ui.review.close('dismiss');
  assert.ok(ui.reviewLink.hidden && ui.possible.hidden && !ui.empty.hidden);
  assert.equal(document.activeElement,ui.play);
  assert.deepEqual(window.voostExport().events,[]);
});

test('the shortcut counts the visible cards and restores the hands-only label after a mixed list', async t => {
  const {ui,suggest} = await monitor(t);
  const hands = suggest(160);
  const second = suggest(320);
  assert.equal(ui.reviewLink.textContent,'2 X-uri posibile · verifică');
  const overlap = suggest(480,false);
  assert.equal(overlap.children[1].textContent,'Brațe suprapuse · asociere incertă');
  assert.equal(ui.reviewLink.textContent,'Vezi 3 indicii');
  ui.reviewLink.onclick();
  assert.equal(document.activeElement,overlap);
  overlap.onclick();
  ui.review.close('verified');
  assert.equal(ui.reviewLink.textContent,'2 X-uri posibile · verifică');
  assert.equal(document.activeElement,second);
  second.onclick();
  ui.review.close('dismiss');
  assert.equal(ui.reviewLink.textContent,'1 posibil X · verifică');
  assert.equal(document.activeElement,hands);
  assert.equal(Number(ui.closed.textContent),0);
  assert.deepEqual(window.voostExport().events,[]);
});

test('an automatic X replaces only the matching hands-only hint and stays a single signal', async t => {
  const {ui,suggest,confirm} = await monitor(t);
  const overlap = suggest(160,false);
  const hands = suggest(480);
  ui.reviewLink.onclick();
  assert.equal(document.activeElement,hands);
  confirm(480);
  await Promise.resolve();
  assert.equal(ui.reviewLink.textContent,'Vezi 1 indiciu');
  assert.equal(document.activeElement,overlap);
  assert.equal(ui.review.open,false);
  assert.equal(Number(ui.count.textContent),1);
  assert.equal(window.voostExport().events.length,1);
  overlap.onclick();
  ui.review.close('dismiss');
  assert.ok(ui.reviewLink.hidden && ui.possible.hidden && ui.empty.hidden);
  assert.equal(document.activeElement,ui.items.firstElementChild);
  ui.items.firstElementChild.onclick();
  assert.equal(ui.reviewTitle.textContent,'Verifică semnalul');
  ui.review.close('verified');
  assert.equal(Number(ui.closed.textContent),1);
  assert.equal(window.voostExport().events.length,1);
});
