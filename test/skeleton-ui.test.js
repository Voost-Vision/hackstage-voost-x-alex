import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {PoseControl} from '../vision.js';
import {HandOverlay} from '../hands.js';

test('Schelet has its own accessible key and a transparent layer below the hands', () => {
  const html = readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const css = readFileSync(new URL('../style.css',import.meta.url),'utf8');
  assert.match(html, /<label><input id="trackBody" type="checkbox" checked[^>]*aria-describedby="bodyLegend">Schelet<\/label>/);
  const key = html.match(/id="bodyLegend"[^>]*>([\s\S]*?)<\/div>/)[1];
  assert.match(key,/turcoaz continuu.*repere clare/i);
  assert.match(key,/chihlimbar punctat.*incerte/i);
  assert.match(html, /id="screen"[^>]*><\/canvas>\s*<canvas id="bodyLayer"[^>]*aria-hidden="true" hidden><\/canvas>\s*<canvas id="handLayer"/);
  assert.match(css, /#screen,#bodyLayer,#handLayer\{[^}]*object-fit:contain/);
  assert.match(css, /#bodyLayer,#handLayer\{[^}]*pointer-events:none/);
  assert.match(css, /#bodyLegend[^{}]*::before\{[^}]*solid #62f5d6/);
  assert.match(css, /#bodyLegend[^{}]*::before\{[^}]*dotted var\(--amber\)/);
});

// Supply the renderer only to this monitor, without installing a model or writing skeleton.js.
export class SkeletonOverlay {
  constructor(canvas) { this.canvas = canvas; }
  draw(landmarks,monitor) {
    this.canvas.ink = {landmarks,monitor};
    if (this.canvas.failDraw) throw Error('draw');
  }
  clear() {
    if (this.canvas.failClear) throw Error('clear');
    this.canvas.ink = null;
  }
}

function element() {
  const node = {
    dataset:{}, parentElement:{dataset:{},classList:{toggle(){},remove(){}}},
    setAttribute(){}, removeAttribute(){}, append(){}, prepend(){}, replaceChildren(){},
    load(){}, pause(){}, async play(){},
  };
  const ctx = {
    canvas:node, save(){}, restore(){}, setTransform(){}, clearRect(){ node.dots = 0; },
    drawImage(source){ node.source = source; }, getImageData:()=>({width:1,height:1,data:new Uint8ClampedArray(4)}),
    beginPath(){}, closePath(){}, arc(){ node.dots++; }, moveTo(){}, lineTo(){}, stroke(){}, fill(){},
    fillRect(){}, rect(){}, strokeRect(){}, createLinearGradient:()=>({addColorStop(){}}),
    roundRect(){}, measureText:()=>({width:40}), fillText(label){ node.label = label; },
  };
  node.getContext = type => type === '2d' ? ctx : null;
  return node;
}

async function monitor(t,{missing=false,noCanvas=false}={}) {
  const hooks = registerHooks({resolve(name,context,next) {
    if (name !== './skeleton.js') return next(name,context);
    if (missing) throw Error('missing renderer');
    return {url:import.meta.url,shortCircuit:true};
  }});
  let now = 0, tick;
  const nodes = {}, samples = [];
  const byId = key => noCanvas && key === 'bodyLayer' ? null : (nodes[key] ??= element());
  const video = Object.assign(byId('video'), {readyState:2,videoWidth:640,videoHeight:480,currentTime:0,duration:20});
  const track = {stop(){},getSettings:()=>({zoom:1}),getCapabilities:()=>({zoom:{min:1,max:4}}),async applyConstraints(){}};
  const mediaDevices = {getUserMedia:async () => ({getTracks:()=>[track],getVideoTracks:()=>[track]})};
  t.mock.getter(globalThis,'navigator',()=>({mediaDevices}));
  globalThis.document = Object.assign(new EventTarget(),{getElementById:byId,querySelector:byId,createElement:element});
  globalThis.window = new EventTarget();
  globalThis.location = {origin:'null'};
  globalThis.requestAnimationFrame = fn => { tick = fn; return 1; };
  globalThis.cancelAnimationFrame = () => { tick = null; };
  t.after(() => {
    nodes.demo.onclick?.();
    hooks.deregister();
    for (const key of ['window','location','document','requestAnimationFrame','cancelAnimationFrame']) delete globalThis[key];
  });
  t.mock.method(performance,'now',() => now);
  const joint = (x,y) => Object.freeze({x,y,visibility:.99});
  const arm = Object.freeze({11:joint(.3,.6),13:joint(.2,.45),15:joint(.25,.25)});
  t.mock.method(PoseControl.prototype,'load',async function () {
    this.model = {variant:'lite',close(){},run(input,time,screen) {
      const landmarks = Object.freeze(video.empty ? [] : [arm]);
      samples.push({input,time,screen,landmarks});
      const x = {crown:[320,204],span:120,shoulders:[[260,300],[380,300]],
        arms:[[280,217],[360,217],[353,143],[287,143]]};
      return {poses:video.empty ? [] : [x],people:landmarks.length,landmarks};
    }};
  });
  await import('../app.js?body=' + encodeURIComponent(t.name));
  await Promise.allSettled([import('../motion.js'),import('../motion-map.js')]);
  nodes.motionEnabled.checked = false;
  function frame(ms=100,advance=true) {
    now += ms;
    if (advance) video.currentTime = now/1000;
    tick();
  }
  const file = () => nodes.file.onchange({target:{files:[new Blob()]}});
  return {nodes,video,track,samples,frame,file,body:nodes.bodyLayer};
}

test('one Pose sample feeds both layers at monitor scale and the switches are independent', async t => {
  const hands = t.mock.method(HandOverlay.prototype,'showPose');
  const {nodes,body,video,samples,frame,file} = await monitor(t);
  assert.equal(nodes.bodyBar.hidden,true);
  file();
  assert.equal(nodes.bodyBar.hidden,false);
  assert.equal(nodes.trackBody.checked,true);
  await nodes.play.onclick();
  assert.equal(samples.length,1);
  assert.equal(samples[0].input,video);
  assert.equal(samples[0].screen,nodes.screen);
  assert.equal(body.hidden,false);
  assert.equal(body.ink.landmarks,samples[0].landmarks);
  assert.equal(body.ink.landmarks,hands.mock.calls[0].arguments[0]);
  assert.equal(body.ink.monitor,hands.mock.calls[0].arguments[1]);
  assert.equal(body.ink.monitor,nodes.screen);
  assert.deepEqual([body.width,body.height],[640,480]);
  assert.equal(nodes.handLayer.dots,0);
  nodes.trackBody.checked = false;
  nodes.trackBody.onchange();
  assert.ok(body.hidden && !body.ink);
  frame();
  assert.equal(nodes.handLayer.dots,3);
  assert.ok(!body.ink);
  nodes.trackHands.checked = false;
  nodes.trackHands.onchange();
  nodes.trackBody.checked = true;
  nodes.trackBody.onchange();
  assert.ok(!body.ink);
  frame();
  assert.equal(body.ink.landmarks,samples[2].landmarks);
  assert.equal(nodes.handLayer.hidden,true);
  video.empty = true;
  frame();
  assert.ok(body.hidden && !body.ink);
});

test('pause, Original, reframing, resize and interruptions discard the sketch until a fresh frame', async t => {
  const {nodes,body,video,frame,file} = await monitor(t);
  const cleared = () => assert.ok(body.hidden && !body.ink);
  file();
  await nodes.play.onclick();
  assert.ok(body.ink);
  nodes.play.onclick();
  cleared();
  await nodes.play.onclick();
  frame();
  assert.ok(body.ink);
  nodes.liveOriginal.onclick();
  cleared();
  frame();
  cleared();
  nodes.liveOriginal.onclick();
  cleared();
  frame();
  assert.ok(body.ink);
  nodes.zoom.valueAsNumber = 2;
  nodes.zoom.oninput();
  cleared();
  frame();
  assert.ok(body.ink);
  window.dispatchEvent(new Event('resize'));
  cleared();
  frame();
  assert.ok(body.ink);
  Object.assign(video,{videoWidth:1080,videoHeight:1920});
  video.onresize();
  cleared();
  frame();
  assert.deepEqual([body.width,body.height],[540,960]);
  assert.ok(body.ink);
  video.onwaiting();
  cleared();
  frame();
  assert.ok(body.ink);
  frame(901,false);
  cleared();
  frame();
  assert.ok(body.ink);
  nodes.restart.onclick();
  cleared();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(body.ink);
  video.onended();
  cleared();
  await nodes.play.onclick();
  assert.ok(body.ink);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  cleared();
  document.hidden = false;
  await nodes.play.onclick();
  frame();
  assert.ok(body.ink);
  nodes.demo.onclick();
  cleared();
  assert.equal(nodes.bodyBar.hidden,true);
  await nodes.play.onclick();
  frame();
  cleared();
});

test('camera zoom, stop, disconnection and switching to a file clear immediately', async t => {
  const {nodes,body,track,frame,file} = await monitor(t);
  nodes.camera.onclick();
  assert.equal(nodes.bodyBar.hidden,false);
  assert.equal(nodes.trackBody.checked,true);
  await nodes.play.onclick();
  assert.ok(body.ink);
  nodes.cameraZoom.valueAsNumber = 2;
  const zoom = nodes.cameraZoom.onchange();
  assert.ok(body.hidden && !body.ink);
  frame();
  assert.ok(!body.ink);
  await zoom;
  frame();
  assert.ok(body.ink);
  nodes.stop.onclick();
  assert.ok(body.hidden && !body.ink);
  await nodes.play.onclick();
  assert.ok(body.ink);
  track.onended();
  assert.ok(body.hidden && !body.ink);
  await nodes.play.onclick();
  assert.ok(body.ink);
  file();
  assert.ok(body.hidden && !body.ink);
});

test('a hand response still draws 21 landmarks and the fist label without a second arm', async t => {
  const {nodes,body,frame,file} = await monitor(t);
  let worker;
  globalThis.Worker = class {
    constructor() { worker = this; }
    postMessage(data) { this.sample = data; }
    terminate() {}
  };
  t.after(() => { delete globalThis.Worker; });
  file();
  await nodes.play.onclick();
  worker.onmessage({data:{ready:true}});
  frame();
  assert.ok(worker.sample.review);
  worker.onmessage({data:{time:worker.sample.time,landmarks:[Array(21).fill({x:.3,y:.4})],
    gestures:[[{categoryName:'Closed_Fist',score:.94}]]}});
  assert.ok(body.ink);
  assert.equal(nodes.handLayer.dots,21);
  assert.equal(nodes.handLayer.label,'Pumn');
  nodes.trackBody.checked = false;
  nodes.trackBody.onchange();
  frame();
  assert.equal(nodes.handLayer.dots,24);
  assert.equal(nodes.handStatus.textContent,'Pumn');
});

test('the monitor keeps analyzing video when the optional canvas is absent', async t => {
  const {nodes,file,frame,samples} = await monitor(t,{noCanvas:true});
  file();
  await nodes.play.onclick();
  frame();
  assert.equal(samples.length,2);
  assert.equal(nodes.handLayer.dots,3);
  assert.ok(nodes.trackBody.disabled);
});

for (const failure of ['none','missing','draw','clear']) {
  test('the same X reaches the anonymous export (renderer failure: ' + failure + ')', async t => {
    const {nodes,body,samples,frame,file} = await monitor(t,{missing:failure==='missing'});
    body.failDraw = failure === 'draw';
    file();
    await nodes.play.onclick();
    if (failure === 'clear') {
      body.failClear = true;
      window.dispatchEvent(new Event('resize'));
    }
    for (let i=0;i<12;i++) frame();
    assert.equal(samples.length,13);
    assert.equal(nodes.screen.source.source,nodes.video);
    assert.equal(body.hidden,failure !== 'none');
    assert.equal(nodes.handLayer.dots,failure === 'none' ? 0 : 3);
    if (failure !== 'none') {
      assert.equal(nodes.trackBody.disabled,true);
      assert.equal(body.width,0);
    }
    assert.deepEqual(window.voostExport(),{source:'video',status:'interrupted',duration_ms:1200,
      events:[{zone:'Scena Nord',frame_ms:1200,shown_ms:1200}]});
  });
}
