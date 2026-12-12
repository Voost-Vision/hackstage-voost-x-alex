import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector} from '../detector.js';
import {PoseControl, poseResult} from '../vision.js';
import {HandOverlay} from '../hands.js';

// Normalized Pose measurements on the 960 x 540 monitor of a 1080p video.
function crossed() {
  const pose = [];
  for (const side of [0,1]) {
    const sign = side ? -1 : 1;
    const put = (i,x,y,visibility) => {
      pose[i+side] = {x:(480+sign*x)/960,y:y/540,visibility};
    };
    put(11,-80,352,.96);
    put(13,-62,334,.42);
    put(15,47,238,.39);
    put(17,78,223,.53);
    put(19,68,203,.53);
  }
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

async function monitor(t, {mode='auto',fallback=false}={}) {
  const ui = {};
  const byId = id => ui[id] ??= element();
  const video = Object.assign(byId('video'),{videoWidth:1920,videoHeight:1080,readyState:0,duration:20});
  byId('poseMode').options = ['auto','full','heavy','lite'].map(value=>({value}));
  let tick, landmarks, now = 0;
  const browser = {
    location:new URL('http://localhost:8000/'), window:new EventTarget(),
    document:Object.assign(new EventTarget(),{getElementById:byId,querySelector:byId,createElement:element}),
    requestAnimationFrame(fn) { tick = fn; return 1; }, cancelAnimationFrame(){},
  };
  Object.assign(globalThis,browser);
  t.after(() => {
    ui.demo.onclick?.();
    for (const key of Object.keys(browser)) delete globalThis[key];
  });
  t.mock.method(performance,'now',()=>now);
  // No worker response. Only the current Pose result can reach the detector.
  t.mock.method(HandOverlay.prototype,'sample',()=>{});
  const load = PoseControl.prototype.load;
  t.mock.method(PoseControl.prototype,'load',async function (current) {
    if (fallback) {
      // The simulated canvas has no WebGL. Exercise the real Auto -> Lite path.
      this.create = async () => ({detectForVideo:()=>({landmarks}),close(){}});
      return load.call(this,current);
    }
    this.model = {
      variant:mode === 'full' ? 'full' : 'heavy', focus:mode !== 'heavy', close(){},
      run(input,time,screen) { return poseResult(landmarks,screen); },
    };
  });
  const run = t.mock.method(PoseControl.prototype,'run');
  const observe = t.mock.method(Detector.prototype,'observe');
  await import('../app.js?pose-wire='+encodeURIComponent(t.name));
  await Promise.all([import('../motion.js'),import('../motion-map.js'),import('../skeleton.js')]);
  ui.motionEnabled.checked = ui.saveTests.checked = ui.trackHands.checked = false;
  ui.file.onchange({target:{files:[new Blob()]}});
  ui.poseMode.value = mode;
  await ui.play.onclick();
  if (fallback) {
    assert.equal(ui.poseMode.value,'auto');
    assert.match(ui.poseStatus.textContent,/Lite CPU/);
  }
  video.readyState = 2;

  return function frame(points) {
    landmarks = points;
    const count = run.mock.callCount();
    now = count*100;
    video.currentTime = now/1000;
    tick();
    assert.equal(run.mock.callCount(),count+1);
    assert.equal(observe.mock.callCount(),count+1);
    const call = observe.mock.calls[count];
    assert.equal(call.arguments[1],video.currentTime);
    return {original:run.mock.calls[count].result.poses, input:call.arguments[0], result:call.result};
  };
}

test('the monitor confirms one foreground X at 1.2 s using Pose fingers and uncertain elbows alone',async t=>{
  const frame = await monitor(t);
  for (let i=0;i<20;i++) {
    const pose = crossed();
    const {original,result} = frame([pose]);
    assert.equal(original.length,0);
    assert.equal(result.active.length,1);
    assert.deepEqual(result.active[0].points,[13,14,15,16].map(j=>[pose[j].x*960,pose[j].y*540]));
    assert.equal(result.event,i===12);
    assert.deepEqual(window.voostExport().events.map(e=>e.frame_ms),i<12 ? [] : [1200]);
  }
});

test('missing tips, multiple raw poses, an empty frame and a V keep the original rejected estimates',async t=>{
  const frame = await monitor(t);
  const missing = crossed().slice(0,17);
  const vee = crossed();
  for (const i of [15,16,17,18,19,20]) vee[i].x = 1-vee[i].x;
  for (const points of [[missing],[crossed(),[]],[],[vee]]) {
    for (let i=0;i<14;i++) {
      const {original,input,result} = frame(points);
      assert.equal(original.length,0);
      assert.equal(input,original);
      assert.deepEqual(result.active,[]);
    }
  }
  assert.deepEqual(window.voostExport().events,[]);
});

for (const options of [{mode:'heavy'},{fallback:true}]) {
  test((options.fallback ? 'Auto after CPU fallback' : 'Heavy group')+' never promotes a single weak pose',async t=>{
    const frame = await monitor(t,options);
    for (let i=0;i<14;i++) {
      const {original,input,result} = frame([crossed()]);
      assert.equal(input,original);
      assert.deepEqual(result.active,[]);
    }
    assert.deepEqual(window.voostExport().events,[]);
  });
}

test('a rejected wrist resets the hold, then normal and recovered frames share one new timer',async t=>{
  const frame = await monitor(t,{mode:'full'});
  for (let i=0;i<10;i++) assert.equal(frame([crossed()]).result.active.length,1);
  // One clearly displaced wrist disproves the pending X even though the
  // rejected pose is only accessible through the original array's frameEstimates.
  const released = crossed().slice(0,17);
  released[15] = {...released[15],y:.8,visibility:.99};
  const miss = frame([released]);
  assert.equal(miss.original.length,0);
  assert.equal(miss.input,miss.original);
  for (let i=0;i<15;i++) {
    const pose = crossed();
    if (i%2) for (const j of [13,14,15,16]) pose[j].visibility = .96;
    const {original,input,result} = frame([pose]);
    assert.equal(original.length,i%2);
    if (i%2) assert.equal(input,original);
    assert.equal(Math.round(result.active[0].held*1000),i*100);
    assert.equal(result.event,i===12);
  }
  assert.deepEqual(window.voostExport().events.map(e=>e.frame_ms),[2300]);
});
