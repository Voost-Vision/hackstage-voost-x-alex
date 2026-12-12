import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PoseControl} from '../vision.js';
import {HandOverlay} from '../hands.js';
import {CrossReview} from '../cross-review.js';

test('the shortcut sits outside the image and describes the separate review list', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const bar = html.split('<div class="overlay">')[1].split('<div class="screen">')[0];
  assert.match(bar, /id="source"[\s\S]*role="status"[\s\S]*<button id="reviewLink"[^>]*hidden>[\s\S]*id="clock"/);
  assert.match(bar, /aria-controls="suggestions" aria-describedby="reviewInfo"/);
  assert.match(html, /id="reviewInfo">Verifică separat/);
});

// Use the monitor's real card, episode, signal and dialog handlers. Only the
// DOM, clock and model inputs are synthetic. No server, worker or video file.
async function monitor(t) {
  const nodes = {}, scrolls = [];
  let now = 0, tick, reply, hint, signal, copies = 0;
  function element() {
    const node = {
      dataset:{}, children:[], parentElement:{dataset:{}, classList:{toggle(){},remove(){}}},
      get childElementCount() { return this.children.length; },
      get firstElementChild() { return this.children[0] ?? null; },
      append(...children) { this.children.push(...children); },
      prepend(child) { child.parentElement = this; child.isConnected = true; this.children.unshift(child); },
      replaceChildren(...children) { this.children = children; },
      remove() {
        this.isConnected = false;
        this.parentElement.children = this.parentElement.children.filter(child => child !== this);
      },
      focus() { document.activeElement = this; },
      scrollIntoView() { scrolls.push(this); },
      open:false, showModal() { this.open = true; this.focus(); },
      close(value) { this.open = false; this.returnValue = value; this.onclose(); },
      setAttribute(key,value) { this[key] = value; }, removeAttribute(){},
      load(){}, pause(){}, async play(){},
    };
    const ctx = {
      canvas:node, save(){}, restore(){}, setTransform(){}, clearRect(){},
      drawImage(){ copies++; }, putImageData(){ copies++; },
      beginPath(){}, closePath(){}, arc(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){},
      fillRect(){}, rect(){}, strokeRect(){}, createLinearGradient:()=>({addColorStop(){}}),
    };
    node.getContext = type => type === '2d' ? ctx : null;
    return node;
  }
  const byId = id => nodes[id] ??= element();
  const video = Object.assign(byId('video'), {readyState:2,videoWidth:640,videoHeight:480,currentTime:0,duration:20});
  globalThis.document = Object.assign(new EventTarget(), {getElementById:byId,querySelector:byId,createElement:element});
  globalThis.window = new EventTarget();
  globalThis.location = {origin:'null'};
  globalThis.ImageData = class {};
  globalThis.requestAnimationFrame = fn => { tick = fn; return 1; };
  globalThis.cancelAnimationFrame = () => { tick = null; };
  t.after(() => {
    nodes.demo.onclick?.();
    for (const key of ['window','location','document','ImageData','requestAnimationFrame','cancelAnimationFrame']) delete globalThis[key];
  });
  t.mock.method(performance,'now',() => now);
  const arms = x => [[x-40,217],[x+40,217],[x+33,143],[x-33,143]];
  t.mock.method(PoseControl.prototype,'load',async function () {
    this.model = {variant:'lite',close(){},run() {
      const poses = signal ? [{crown:[signal,204],span:120,shoulders:[[signal-60,300],[signal+60,300]],arms:arms(signal)}] : [];
      return {poses,people:poses.length,landmarks:[]};
    }};
  });
  t.mock.method(HandOverlay.prototype,'sample',(_,callback) => { reply = callback; });
  t.mock.method(CrossReview.prototype,'observe',function () {
    this.activePoints = arms(hint);
    return {held:1.2};
  });
  await import('../app.js?review=' + encodeURIComponent(t.name));
  await Promise.allSettled([import('../motion.js'),import('../motion-map.js'),import('../skeleton.js')]);
  nodes.motionEnabled.checked = false;
  nodes.file.onchange({target:{files:[new Blob()]}});
  await nodes.play.onclick();
  function frame() {
    now += 100;
    video.currentTime = now / 1000;
    tick();
  }
  function suggest(x) {
    hint = x;
    frame();
    reply({landmarks:[],width:1,pixels:new Uint8ClampedArray(4)});
    return nodes.suggestions.firstElementChild;
  }
  function confirm(x) {
    signal = x;
    for (let i=0; i<=12; i++) frame();
    signal = null;
  }
  return {nodes,scrolls,suggest,confirm,copies:() => copies};
}

test('one to three hand hints with zero signals lead to the newest card without opening or copying it', async t => {
  const {nodes,scrolls,suggest,copies} = await monitor(t);
  const {reviewLink,possible,empty,review} = nodes;
  assert.ok(reviewLink.hidden && possible.hidden && !empty.hidden);
  nodes.play.focus();
  const first = suggest(160);
  assert.equal(reviewLink.textContent,'Vezi 1 indiciu');
  assert.ok(!reviewLink.hidden && !possible.hidden && empty.hidden);
  const second = suggest(320), latest = suggest(480);
  assert.equal(reviewLink.textContent,'Vezi 3 indicii');
  assert.equal(Number(nodes.count.textContent),0);
  assert.deepEqual(window.voostExport().events,[]);
  assert.equal(document.activeElement,nodes.play);
  assert.equal(scrolls.length,0);
  const before = copies();
  reviewLink.onclick();
  assert.equal(document.activeElement,latest);
  assert.equal(scrolls[0],latest);
  assert.equal(copies(),before);
  assert.equal(review.open,false);
  latest.onclick();
  review.close('back');
  assert.equal(reviewLink.textContent,'Vezi 3 indicii');
  latest.onclick();
  review.close('verified');
  assert.equal(reviewLink.textContent,'Vezi 2 indicii');
  assert.equal(document.activeElement,second);
  reviewLink.onclick();
  assert.equal(scrolls.at(-1),second);
  second.onclick();
  review.close('dismiss');
  assert.equal(document.activeElement,first);
  first.onclick();
  review.close('dismiss');
  assert.ok(reviewLink.hidden && possible.hidden && !empty.hidden);
  assert.equal(document.activeElement,nodes.play);
  assert.deepEqual(window.voostExport().events,[]);
});

test('a later signal removes just the matching hint and a source reset clears both lists', async t => {
  const {nodes,suggest,confirm} = await monitor(t);
  const first = suggest(160);
  suggest(320);
  nodes.reviewLink.onclick();
  confirm(320);
  await Promise.resolve();
  assert.equal(document.activeElement,first);
  assert.equal(nodes.reviewLink.textContent,'Vezi 1 indiciu');
  assert.equal(Number(nodes.count.textContent),1);
  assert.equal(window.voostExport().events.length,1);
  nodes.reviewLink.onclick();
  assert.equal(document.activeElement,first);
  assert.ok(nodes.empty.hidden && !nodes.review.open);
  nodes.demo.onclick();
  assert.ok(nodes.reviewLink.hidden && nodes.possible.hidden && !nodes.empty.hidden);
  assert.equal(Number(nodes.count.textContent),0);
  assert.deepEqual(window.voostExport().events,[]);
});

test('replacement of the only hint leaves the signal visible until its own verdict', async t => {
  const {nodes,suggest,confirm} = await monitor(t);
  suggest(320);
  nodes.reviewLink.focus();
  confirm(320);
  assert.ok(nodes.reviewLink.hidden && nodes.possible.hidden && nodes.empty.hidden);
  assert.equal(document.activeElement,nodes.screen);
  nodes.items.firstElementChild.onclick();
  nodes.review.close('verified');
  assert.ok(!nodes.empty.hidden);
  assert.equal(Number(nodes.closed.textContent),1);
});

test('returning from a superseded hint keeps focus in the separate list while it has cards', async t => {
  const {nodes,suggest,confirm} = await monitor(t);
  const first = suggest(160), second = suggest(320), latest = suggest(480);
  latest.onclick();
  confirm(480);
  assert.equal(nodes.reviewLink.textContent,'Vezi 2 indicii');
  nodes.review.close('back');
  assert.equal(document.activeElement,second);
  second.onclick();
  nodes.review.close('verified');
  assert.equal(document.activeElement,first);
  assert.equal(Number(nodes.count.textContent),1);
  assert.equal(Number(nodes.closed.textContent),0);
});
