import test from 'node:test';
import assert from 'node:assert/strict';
import {PoseControl} from '../vision.js';

// Drive both browser clocks independently through the actual Video local controls.
function element() {
  const node = {
    dataset:{}, parentElement:{dataset:{}, classList:{toggle(){},remove(){}}},
    setAttribute(){}, removeAttribute(){}, append(){}, prepend(){}, replaceChildren(){},
    load(){}, pause(){}, async play(){},
  };
  const ctx = {
    canvas:node, save(){}, restore(){}, setTransform(){}, clearRect(){}, drawImage(){},
    beginPath(){}, closePath(){}, arc(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){},
    fillRect(){}, rect(){}, strokeRect(){}, createLinearGradient:()=>({addColorStop(){}}),
    getImageData:()=>({width:1,height:1,data:new Uint8ClampedArray(4)}),
  };
  node.getContext = type => type === '2d' ? ctx : null;
  return node;
}

async function monitor(t, callbacks=true, visible=() => true) {
  const nodes = {}, samples = [];
  const byId = key => nodes[key] ??= element();
  const video = Object.assign(new EventTarget(),element(),
    {readyState:2,videoWidth:640,videoHeight:480,currentTime:0,duration:20});
  nodes.video = video;
  let now = 0, nextFrame, nextTick;
  if (callbacks) {
    video.requestVideoFrameCallback = fn => { nextFrame = fn; return 1; };
    video.cancelVideoFrameCallback = () => { nextFrame = null; };
  }
  globalThis.document = Object.assign(new EventTarget(),{getElementById:byId,querySelector:byId,createElement:element});
  globalThis.window = new EventTarget();
  globalThis.location = {origin:'null'};
  globalThis.requestAnimationFrame = fn => { nextTick = fn; return 1; };
  globalThis.cancelAnimationFrame = () => { nextTick = null; };
  t.after(() => {
    nodes.demo.onclick?.();
    for (const key of ['window','location','document','requestAnimationFrame','cancelAnimationFrame']) delete globalThis[key];
  });
  t.mock.method(performance,'now',() => now);
  t.mock.method(PoseControl.prototype,'load',async function () {
    this.model = {variant:'lite',close(){},run(input,time) {
      samples.push({time,now});
      const raised = {crown:[315,204],span:120,shoulders:[[255,300],[375,300]],
        arms:[[275,217],[355,217],[348,143],[282,143]]};
      const poses = visible(time) ? [raised] : [];
      return {poses,people:poses.length,landmarks:[]};
    }};
  });
  await import('../app.js?cadence=' + encodeURIComponent(t.name));
  await Promise.allSettled([import('../motion.js'),import('../motion-map.js'),import('../skeleton.js')]);
  nodes.trackHands.checked = nodes.motionEnabled.checked = false;
  const file = new Blob();
  async function start() {
    nodes.file.onchange({target:{files:[file]}});
    video.currentTime = 0;
    samples.length = 0;
    now = 0;
    await nodes.play.onclick();
  }
  function tick(ms,mediaTime,presentedFrames) {
    now = ms;
    if (mediaTime !== undefined) {
      if (callbacks) nextFrame(now,{mediaTime,presentedFrames});
      else video.currentTime = mediaTime;
    }
    nextTick(now);
  }
  return {start,tick,samples,video,nodes,report:window.voostExport,
    idle:() => !nextFrame && !nextTick, advance:ms => { now += ms; }};
}

async function playClip(player,fps,hz,phase,jitterMs=0) {
  const {start,video,tick,samples,report} = player;
  await start();
  let previous = -1;
  for (let i=0; i<hz*4; i++) {
    const display = (i+phase)/hz;
    const index = Math.floor((i+phase)*fps/hz);
    // Deliberately offset the playback clock when real presentation timestamps
    // are available. The fallback can only follow changes in currentTime.
    if (video.requestVideoFrameCallback) video.currentTime = display + .023;
    tick(display*1000 + jitterMs*Math.sin(i*.731), index===previous ? undefined : index/fps, index+1);
    previous = index;
  }
  const label = fps+' fps at '+hz+' Hz, phase '+phase+', jitter '+jitterMs+' ms';
  const times = samples.map(s => s.time);
  assert.ok(times.length >= 48 && times.length <= 60,label);
  assert.deepEqual(report().events.map(e => e.frame_ms),[fps===24 ? 1208 : 1200],label);
  for (let i=0; i<samples.length; i++) {
    assert.equal(times[i],Math.round(times[i]*fps)/fps,label);
    if (i) {
      assert.ok(times[i] > times[i-1],label);
      assert.ok(samples[i].now-samples[i-1].now >= 1000/15-1e-7,label);
    }
  }
  return times;
}

for (const callbacks of [true,false]) {
  const source = callbacks ? 'presented mediaTime' : 'frame-stepped currentTime fallback';
  test(source + ' selects the same frames across refresh rates and recovers after gaps', async t => {
    const player = await monitor(t,callbacks);
    const {tick,samples,video,nodes,idle,advance} = player;
    for (const fps of [24,25,30,50,60]) {
      let reference;
      for (const hz of [60,120,144]) {
        const label = fps+' fps at '+hz+' Hz';
        const times = await playClip(player,fps,hz,0);
        reference ??= times;
        assert.deepEqual(times,reference,label);
        // A tick just under the wall-clock cap can cost a frame. Check that
        // the change stays local instead of shifting the rest of the clip.
        const varied = await playClip(player,fps,hz,0,.25);
        assert.equal(varied.length,reference.length,label);
        assert.ok(varied.every((v,i) => Math.abs(v-reference[i]) <= 1/fps+1e-9),label);
        assert.deepEqual(await playClip(player,fps,hz,.45),reference,label);

        nodes.play.onclick();
        assert.ok(idle(),label);
        advance(2000);
        video.currentTime = times.at(-1);
        await nodes.play.onclick();
        tick(6100,times.at(-1),fps*4+1);
        tick(7000,times.at(-1),fps*4+2);
        assert.equal(samples.length,times.length,label);
        assert.equal(nodes.state.textContent,'Imagine întreruptă',label);
        tick(7001,8,fps*4+3);
        assert.equal(samples.at(-1).time,8,label);
        tick(7100,.1,1);
        tick(7200,.2,2);
        assert.deepEqual(samples.slice(times.length).map(s => s.time),[8,.1,.2],label);
        video.onended();
        assert.ok(idle(),label);
      }
    }
  });
}

test('a late display tick never drains skipped frames or reuses pre-seek metadata', async t => {
  const {start,tick,samples,video} = await monitor(t);
  await start();
  tick(0,0,1);
  tick(15,.1,2);
  tick(65,.3,3);
  tick(67);
  tick(77,.4,4);
  video.dispatchEvent(new Event('seeking'));
  tick(150);
  video.seeking = true;
  tick(240,.5,5);
  video.seeking = false;
  tick(250,9,6);
  tick(270,9.1,7);
  tick(310,9.2,8);
  tick(317,9.3,9);
  tick(420);
  tick(600);
  assert.deepEqual(samples.map(s => s.time),[0,.3,9,9.3]);
});

test('the decision uses the presented interval, including sub-millisecond fractions', async t => {
  const {start,tick,report} = await monitor(t);
  await start();
  tick(0,.0004,1);
  for (let i=1; i<=12; i++) tick(i*100,i/10,i+1);
  // Both endpoints round to a 1200 ms difference, but only 1199.6 ms elapsed.
  assert.deepEqual(report().events,[]);
  tick(1300,1.3,14);
  assert.deepEqual(report().events.map(e => e.frame_ms),[1300]);
});

test('buffering can resume one frame later in the same media slot', async t => {
  const {start,tick,samples,nodes} = await monitor(t);
  await start();
  tick(0,0,1);
  tick(901,0,2);
  assert.equal(nodes.state.textContent,'Imagine întreruptă');
  tick(902,1/60,3);
  assert.deepEqual(samples.map(s => s.time),[0,1/60]);
  assert.equal(nodes.state.textContent,'X în observare');
});

test('an exact 1.2 s gesture starting between samples can lack 1.2 s of evidence', async t => {
  // At 30 fps frames 1–37 span 1.2 s, but the sampled X spans only frames 2–36.
  // Conversely, a break on frames 15–16 (500 and 533 ms) is invisible between
  // samples 14 and 17. An otherwise continuous X can still signal at 1200 ms.
  const {start,tick,report} = await monitor(t,true,time => time>=1/30 && time<=37/30);
  await start();
  for (let i=0; i<=90; i++) tick(i*1000/60, i%2 ? undefined : i/60, i/2+1);
  assert.deepEqual(report().events,[]);
});
