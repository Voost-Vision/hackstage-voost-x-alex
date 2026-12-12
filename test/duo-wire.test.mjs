import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import * as detection from '../detector.js';
import {PoseControl, poseResult} from '../vision.js';
import {HandOverlay} from '../hands.js';

// Trace only the monitor's calls, forwarding to the real detector unchanged.
export * from '../detector.js';
const pairs = [];
export function pairPoses(...args) {
  const result = detection.pairPoses(...args);
  pairs.push({args,result});
  return result;
}

function crossed(cx) {
  const pose = [];
  const joints = [[-60,350],[60,350],[-46,275],[46,275],[38,192],[-38,192]];
  joints.forEach(([dx,y],i) => {
    pose[11+i] = {x:(cx+dx)/960,y:y/540,visibility:.99};
  });
  return pose;
}

function element() {
  const node = {
    dataset:{}, parentElement:{dataset:{},classList:{toggle(){},remove(){}}},
    setAttribute(){}, removeAttribute(){}, append(){}, prepend(){}, replaceChildren(){},
    load(){}, pause(){}, async play(){},
  };
  node.getContext = type => type !== '2d' ? null : {
    canvas:node, save(){}, restore(){}, setTransform(){}, clearRect(){}, drawImage(){},
    beginPath(){}, closePath(){}, arc(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){},
    fillRect(){}, rect(){}, strokeRect(){}, createLinearGradient:()=>({addColorStop(){}}),
  };
  return node;
}

export function mountDronePanel() {}
export {syntheticStream as openDrone};
async function syntheticStream() {
  const track = {readyState:'live',stop(){}};
  return {getTracks:()=>[track],getVideoTracks:()=>[track]};
}

async function monitor(t,source,duo=true) {
  const drone = source === 'drone';
  const app = new URL('../app.js?duo='+encodeURIComponent(t.name),import.meta.url);
  pairs.length = 0;
  const hook = registerHooks({
    resolve(name,context,next) {
      if (context.parentURL === app.href && ['./detector.js','./drone-reader.js','./drone-panel.js'].includes(name)) {
        return {url:import.meta.url,shortCircuit:true};
      }
      return next(name,context);
    },
  });
  const ui = {};
  const byId = id => ui[id] ??= element();
  const video = Object.assign(byId('video'),{videoWidth:1920,videoHeight:1080,readyState:2,duration:20,currentTime:2.0004});
  byId('device').value = 'user';
  byId('poseMode').options = ['auto','full','heavy','lite'].map(value=>({value}));
  let tick, landmarks = [], now = 0;
  const browser = {
    location:new URL(drone ? 'http://127.0.0.1:8797/' : 'http://localhost:8000/'), window:new EventTarget(),
    document:Object.assign(new EventTarget(),{getElementById:byId,querySelector:byId,createElement:element,
      documentElement:{dataset:{drone:drone ? '1' : '0'}}}),
    requestAnimationFrame(fn) { tick = fn; return 1; }, cancelAnimationFrame(){},
  };
  Object.assign(globalThis,browser);
  t.after(() => {
    hook.deregister();
    ui.demo.onclick?.();
    for (const key of Object.keys(browser)) delete globalThis[key];
  });
  t.mock.getter(globalThis,'navigator',()=>({mediaDevices:{getUserMedia:syntheticStream}}));
  t.mock.method(performance,'now',()=>now);
  t.mock.method(HandOverlay.prototype,'sample',()=>{});
  t.mock.method(PoseControl.prototype,'load',async function () {
    this.model = {
      variant:'heavy',focus:false,duo,close(){},
      run(input,time,screen) { return poseResult(landmarks,screen); },
    };
  });
  const run = t.mock.method(PoseControl.prototype,'run');
  const observe = t.mock.method(detection.Detector.prototype,'observe');
  await import(app);
  await Promise.all([import('../motion.js'),import('../motion-map.js'),import('../skeleton.js')]);
  ui.motionEnabled.checked = ui.saveTests.checked = ui.trackHands.checked = false;
  if (source === 'camera') ui.camera.onclick();
  if (source === 'video') ui.file.onchange({target:{files:[new Blob()]}});
  assert.equal(ui.poseMode.value,'auto');
  if (drone) {
    assert.equal(ui.duoFrame.disabled,true);
    assert.equal(ui.duoFrame.checked,false);
    if (duo) {
      // The monitor already owns a DJI stream source. Simulate losing the
      // page marker afterwards so real PoseControl can also run a Duo model.
      delete document.documentElement.dataset.drone;
      ui.poseMode.onchange();
    }
  }
  if (!drone || duo) {
    assert.equal(ui.duoFrame.disabled,false);
    ui.duoFrame.checked = true;
    ui.duoFrame.onchange();
  }
  await ui.play.onclick();

  function checkFrame(i) {
    assert.equal(run.mock.callCount(),i+1);
    assert.ifError(run.mock.calls[i].error);
    assert.equal(run.mock.calls[i].this.model.duo,duo);
    assert.equal(observe.mock.callCount(),i+1);
    const raw = run.mock.calls[i].result;
    const call = observe.mock.calls[i];
    const seconds = source === 'video' ? video.currentTime : now/1000;
    assert.equal(run.mock.calls[i].arguments[1],seconds);
    assert.equal(call.arguments[1],seconds);
    if (drone || duo !== true) {
      assert.equal(pairs.length,0);
      assert.equal(call.arguments[0],raw.poses);
    } else {
      assert.equal(pairs.length,i+1);
      const {args,result} = pairs[i];
      assert.equal(args[0],raw.poses);
      assert.equal(args[1],raw.landmarks);
      assert.deepEqual(args.slice(2),[960,540]);
      assert.equal(call.arguments[0],result);
    }
    return call.result;
  }
  checkFrame(0); // First frame has no poses.
  return function frame(points) {
    landmarks = points;
    const i = run.mock.callCount();
    now = i*100;
    video.currentTime = 2.0004 + now/1000;
    tick();
    return checkFrame(i);
  };
}

test('Duo video keeps two simultaneous X signals separate when pose order changes',async t=>{
  const frame = await monitor(t,'video');
  for (let i=0;i<17;i++) {
    const result = frame(i%2 ? [crossed(720),crossed(240)] : [crossed(240),crossed(720)]);
    const centres = result.events.map(({points:[a,b]})=>Math.round((a[0]+b[0])/2)).sort((a,b)=>a-b);
    assert.deepEqual(centres,i===12 ? [240,720] : []);
  }
  assert.deepEqual(window.voostExport().events.map(e=>e.frame_ms),[3300,3300]);
});

test('Duo camera gives a later X its own hold time without resetting the first',async t=>{
  const frame = await monitor(t,'camera');
  for (let i=1;i<=20;i++) {
    const result = frame(i<5 ? [crossed(240)] : [crossed(720),crossed(240)]);
    assert.equal(result.events.length,i===13 || i===17 ? 1 : 0);
    if (result.events.length) assert.equal(result.events[0].points[0][0]<480,i===13);
  }
  assert.deepEqual(window.voostExport().events.map(e=>e.frame_ms),[1300,1700]);
});

test('DJI bypasses Duo even if the loaded model advertises it',async t=>{
  const frame = await monitor(t,'drone');
  frame([crossed(240),crossed(720)]);
});

test('DJI keeps Duo disabled on the receiver page and sends ordinary poses unchanged',async t=>{
  const frame = await monitor(t,'drone',false);
  frame([crossed(240),crossed(720)]);
});

test('selecting Duo cannot enable pairing on an ordinary Heavy model',async t=>{
  const frame = await monitor(t,'video',false);
  frame([crossed(240),crossed(720)]);
});
