import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {setImmediate as settle} from 'node:timers/promises';
import {PoseControl} from '../vision.js';
import {HandOverlay} from '../hands.js';
import {ArchiveRun} from '../archive.js';

export class PixelAlert {
  reset() {}
  observe() { return {events:[]}; }
}
export function mountDronePanel() {}

function element() {
  const el = Object.assign(new EventTarget(), {
    dataset:{}, classList:{toggle(){}}, parentElement:{dataset:{},classList:{toggle(){},remove(){}}},
    after(){}, setAttribute(){}, removeAttribute(){}, append(){}, replaceChildren(){}, pause(){}, load(){},
  });
  const ctx = {
    canvas:el, save(){}, restore(){}, setTransform(){}, clearRect(){}, beginPath(){}, closePath(){},
    arc(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, fillRect(){}, rect(){}, strokeRect(){},
    createLinearGradient:()=>({addColorStop(){}}),
    drawImage(source,...rect) { el.image = source.image ?? {stamp:source.currentTime,rect}; },
    getImageData(x,y,width,height) { return {width,height,data:new Uint8ClampedArray(width*height*4),image:el.image}; },
  };
  el.getContext = type => type==='2d' ? ctx : null;
  return el;
}

async function monitor(t,{href='http://localhost:8796/?rapid=1',missing=false,drone=false}={}) {
  const ui = {}, imports = [], samples = [], actions = [];
  const byId = id => ui[id] ??= element();
  const location = new URL(href);
  // Give the real module its browser origin. Every byte still comes from local files.
  const app = new URL('/app.js?test='+encodeURIComponent(t.name),location).href;
  const file = new URL('../app.js',import.meta.url);
  const hooks = registerHooks({
    resolve(name,context,next) {
      if (name===app) return {url:app,shortCircuit:true};
      if (context.parentURL!==app) return next(name,context);
      imports.push(name);
      if (name==='./drone-panel.js') return {url:import.meta.url,shortCircuit:true};
      if (name==='./pixel-alert.js') {
        if (missing) throw Error('missing');
        return {url:import.meta.url,shortCircuit:true};
      }
      return next(name,{...context,parentURL:file.href});
    },
    load(url,context,next) {
      if (url!==app) return next(url,context);
      return {format:'module',source:readFileSync(file,'utf8'),shortCircuit:true};
    },
  });
  let now=0, tick;
  const video = Object.assign(byId('video'), {
    readyState:2,videoWidth:1920,videoHeight:1080,duration:20,currentTime:0,
    async play() { actions.push('play'); },
  });
  byId('device').value='user';
  byId('poseMode').options = ['auto','full','lite','heavy'].map(value=>({value}));
  const track = {stop(){ actions.push('stop'); }};
  const mediaDevices = {async getUserMedia() {
    actions.push('camera');
    return {getTracks:()=>[track],getVideoTracks:()=>[track]};
  }};
  t.mock.getter(globalThis,'navigator',()=>({mediaDevices}));
  const browser = {
    location, window:new EventTarget(),
    document:Object.assign(new EventTarget(),{getElementById:byId,querySelector:byId,createElement:element,
      documentElement:{dataset:{drone:drone ? '1' : '0'}}}),
    requestAnimationFrame(fn) { tick=fn; return 1; }, cancelAnimationFrame(){ tick=null; },
  };
  Object.assign(globalThis,browser);
  t.after(() => {
    ui.demo.onclick?.();
    hooks.deregister();
    for (const key of Object.keys(browser)) delete globalThis[key];
  });
  t.mock.method(performance,'now',()=>now);
  t.mock.method(ArchiveRun,'notice',()=>{ throw Error('unexpected archive'); });
  t.mock.method(PoseControl.prototype,'load',async function () {
    actions.push('Pose load');
    this.model={variant:'lite',close(){},run(){ actions.push('Pose run'); return {poses:[],people:0,landmarks:[]}; }};
  });
  for (const name of ['start','sample','showPose']) {
    t.mock.method(HandOverlay.prototype,name,()=>actions.push('hands '+name));
  }
  t.mock.method(PixelAlert.prototype,'observe',(frame,ms)=>{
    if (video.fail) throw Error('unavailable');
    samples.push({frame,ms});
    return {events:[]};
  });
  await import(app);
  await settle();
  function selectFile() {
    ui.file.onchange({target:{files:[new Blob()]}});
    video.currentTime=0;
  }
  function frame(delay,seconds) {
    now+=delay;
    video.currentTime=seconds;
    tick();
  }
  return {ui,video,imports,samples,actions,selectFile,frame};
}

test('rapid selects camera and prepares the image analyzer without opening a stream or recording',async t=>{
  const {ui,imports,actions,samples} = await monitor(t);
  assert.equal(ui.source.dataset.source,'camera');
  assert.equal(ui.pixelBar.hidden,false);
  assert.equal(ui.pixelEnabled.checked,true);
  assert.ok(imports.includes('./pixel-alert.js'));
  assert.ok(!imports.includes('./skeleton.js'));
  assert.equal(ui.saveTests.checked,true);
  assert.equal(ui.recording.hidden,true);
  assert.ok(ui.poseMode.disabled && ui.handBar.hidden && ui.bodyBar.hidden && ui.motionPanel.hidden && ui.analysisBar.hidden);
  assert.match(ui.poseStatus.textContent,/rapid.*imagine/i);
  assert.deepEqual(actions,[]);
  assert.deepEqual(samples,[]);
});

test('camera and local playback render the full frame and sample fresh pixels at the normal cap',async t=>{
  const {ui,actions,samples,frame,selectFile} = await monitor(t);
  ui.saveTests.checked=false;
  ui.saveTests.onchange();
  await ui.play.onclick();
  assert.deepEqual(actions,['camera','play']);
  assert.equal(ui.screen.width,960);
  assert.equal(ui.screen.height,540);
  assert.deepEqual(ui.screen.image.rect,[0,0,960,540]);
  assert.equal(samples[0].frame.image,ui.screen.image);
  frame(30,.03);
  frame(36,.066);
  frame(1,.067);
  frame(90,.067);
  assert.deepEqual(samples.map(s=>s.ms),[0,67]);
  selectFile();
  assert.equal(ui.source.dataset.source,'video');
  assert.equal(ui.pixelEnabled.checked,true);
  await settle();
  assert.deepEqual(actions,['camera','play','stop']);
  await ui.play.onclick();
  frame(60,.12);
  frame(20,.14);
  assert.deepEqual(samples.map(s=>s.ms),[0,67,0,140]);
  assert.deepEqual(actions,['camera','play','stop','play']);
  assert.deepEqual(window.voostExport().events,[]);
  ui.demo.onclick();
  assert.ok(ui.pixelBar.hidden && !ui.pixelEnabled.checked);
  await ui.play.onclick();
  assert.equal(window.voostExport().source,'demo');
  assert.equal(samples.length,4);
  ui.camera.onclick();
  assert.ok(!ui.pixelBar.hidden && ui.pixelEnabled.checked);
  assert.deepEqual(actions,['camera','play','stop','play']);
});

for (const why of ['missing','observation error','unchecked']) {
  test('rapid reports stopped analysis and keeps the preview without Pose · '+why,async t=>{
    const {ui,video,actions,samples,frame} = await monitor(t,{missing:why==='missing'});
    ui.saveTests.checked=false;
    await ui.play.onclick();
    if (why!=='missing') {
      assert.equal(samples.length,1);
      assert.match(ui.pixelStatus.textContent,/activ/i);
    }
    if (why==='unchecked') {
      ui.pixelEnabled.checked=false;
      await ui.pixelEnabled.onchange();
    }
    video.fail=why==='observation error';
    frame(100,.1);
    assert.equal(ui.pixelEnabled.checked,false);
    assert.match(ui.pixelStatus.textContent,why==='unchecked' ? /oprit/i : /indisponibil/i);
    assert.doesNotMatch(ui.pixelStatus.textContent,/continuă/i);
    assert.match(ui.state.textContent,/oprit|indisponibil/i);
    assert.doesNotMatch(ui.poseStatus.textContent,/activ/i);
    assert.equal(ui.screen.image.stamp,.1);
    assert.deepEqual(actions,['camera','play']);
    if (why!=='missing') {
      video.fail=false;
      ui.pixelEnabled.checked=true;
      await ui.pixelEnabled.onchange();
      frame(100,.2);
      assert.equal(samples.length,2);
      assert.match(ui.state.textContent,/rapid/i);
      frame(950,.2);
      assert.match(ui.state.textContent,/întreruptă/i);
      assert.doesNotMatch(ui.pixelStatus.textContent,/activ/i);
      ui.stop.onclick();
      assert.doesNotMatch(ui.pixelStatus.textContent,/activ/i);
    }
  });
}

test('localhost without rapid keeps Demo and classic monitoring',async t=>{
  const {ui,actions,imports} = await monitor(t,{href:'http://localhost:8796/'});
  assert.equal(ui.source.dataset.source,'demo');
  ui.camera.onclick();
  assert.equal(ui.pixelEnabled.checked,false);
  assert.ok(!imports.includes('./pixel-alert.js'));
  ui.saveTests.checked=false;
  await ui.play.onclick();
  assert.ok(actions.includes('Pose load') && actions.includes('Pose run'));
  assert.ok(actions.includes('hands sample') && imports.includes('./skeleton.js'));
});

test('the DJI receiver ignores rapid even with a matching query',async t=>{
  const {ui,imports,actions} = await monitor(t,{href:'http://127.0.0.1:8797/?drone=1&rapid=1',drone:true});
  assert.equal(ui.source.dataset.source,'camera');
  assert.ok(ui.pixelBar.hidden && !ui.pixelEnabled.checked);
  assert.ok(imports.includes('./drone-panel.js') && !imports.includes('./pixel-alert.js'));
  assert.deepEqual(actions,[]);
});

test('late activation cannot start analysis in Demo or recheck a manual opt-out',async t=>{
  const {ui,actions} = await monitor(t,{href:'http://127.0.0.1:8796/?rapid=1'});
  assert.equal(ui.source.dataset.source,'camera');
  ui.demo.onclick();
  ui.camera.onclick();
  ui.demo.onclick();
  await settle();
  assert.ok(ui.pixelBar.hidden && !ui.pixelEnabled.checked);
  ui.camera.onclick();
  ui.pixelEnabled.checked=false;
  await ui.pixelEnabled.onchange();
  await settle();
  assert.equal(ui.pixelEnabled.checked,false);
  assert.match(ui.pixelStatus.textContent,/oprit/i);
  assert.deepEqual(actions,[]);
});
