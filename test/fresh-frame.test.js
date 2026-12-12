import test from 'node:test';
import assert from 'node:assert/strict';
import {PoseControl} from '../vision.js';

// Exercise the real monitor and detector. Only the DOM, clocks and inputs are synthetic.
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
  node.getContext = () => ctx;
  return node;
}

async function monitor(t, mode='video', callbacks=true) {
  let now = 0, id = 0;
  const nodes = {}, frames = new Map(), ticks = new Map(), samples = [];
  const byId = key => nodes[key] ??= element();
  const video = Object.assign(byId('video'), {readyState:2,videoWidth:640,videoHeight:480,currentTime:0,duration:20});
  if (callbacks) {
    video.requestVideoFrameCallback = fn => { frames.set(id,fn); return id++; };
    video.cancelVideoFrameCallback = key => frames.delete(key);
  }
  const track = {stop(){}};
  navigator.mediaDevices = {getUserMedia:async () => ({getTracks:()=>[track],getVideoTracks:()=>[track]})};
  globalThis.document = {getElementById:byId,querySelector:byId,createElement:element,addEventListener(){}};
  globalThis.window = {addEventListener(){}};
  globalThis.location = {origin:'null'};
  globalThis.requestAnimationFrame = fn => { ticks.set(id,fn); return id++; };
  globalThis.cancelAnimationFrame = key => ticks.delete(key);
  t.after(() => {
    nodes.demo.onclick?.();
    delete navigator.mediaDevices;
    for (const key of ['window','location','document','requestAnimationFrame','cancelAnimationFrame']) delete globalThis[key];
  });
  t.mock.method(performance,'now',() => now);
  t.mock.method(PoseControl.prototype,'load',async function () {
    this.model = {variant:'lite',close(){},run(input,time) {
      samples.push(Math.round(time*1000));
      const x = {crown:[315,204],span:120,shoulders:[[255,300],[375,300]],
        arms:[[275,217],[355,217],[348,143],[282,143]]};
      return {poses:[x],people:1,landmarks:[]};
    }};
  });
  await import('../app.js?test=' + encodeURIComponent(t.name));
  // Allow the monitor's optional imports to settle before the DOM is torn down.
  await Promise.allSettled([import('../motion.js'),import('../motion-map.js')]);
  nodes.trackHands.checked = nodes.motionEnabled.checked = false;
  const selectFile = () => nodes.file.onchange({target:{files:[new Blob()]}});
  if (mode === 'video') selectFile();
  else nodes[mode].onclick();
  await nodes.play.onclick();
  function take(queue) {
    assert.equal(queue.size,1);
    const [[key,fn]] = queue;
    queue.delete(key);
    return fn;
  }
  function frame(mediaMs, presentedFrames) {
    take(frames)(now,{mediaTime:mediaMs/1000,presentedFrames});
  }
  function tick(ms) {
    now += ms;
    take(ticks)(now);
  }
  return {nodes,video,frames,ticks,samples,frame,tick,selectFile,report:window.voostExport};
}

test('advancing currentTime cannot sustain a frozen X or hide a gap', async t => {
  const {video,nodes,samples,frames,frame,tick,report} = await monitor(t);
  if (frames.size) frame(0,1);
  tick(0);
  for (let i=1;i<=16;i++) {
    video.currentTime = i/10;
    tick(100);
  }
  assert.deepEqual(report().events,[]);
  assert.deepEqual(samples,[0]);
  assert.equal(nodes.state.textContent,'Imagine întreruptă');
  assert.equal(frames.size,1);
  frame(1700,2);
  tick(100);
  assert.equal(nodes.state.textContent,'X în observare');
  assert.deepEqual(samples,[0,1700]);
});

test('startup gap needs more than 900 ms and an unreadable frame is discarded', async t => {
  const {video,nodes,frame,tick,samples} = await monitor(t);
  video.currentTime = .9;
  tick(900);
  assert.notEqual(nodes.state.textContent,'Imagine întreruptă');
  tick(1);
  assert.equal(nodes.state.textContent,'Imagine întreruptă');
  video.readyState = 1;
  frame(1000,1);
  tick(100);
  video.readyState = 2;
  tick(100);
  assert.deepEqual(samples,[]);
  frame(1200,2);
  tick(100);
  assert.deepEqual(samples,[1200]);
});

test('one sample per new frame, latest frame wins and analysis stays below 15 Hz', async t => {
  const {video,frame,tick,samples} = await monitor(t);
  video.currentTime = 8;
  frame(100,1);
  tick(0);
  frame(120,2);
  tick(20);
  frame(150,3);
  tick(46);
  assert.deepEqual(samples,[100]);
  tick(1);
  assert.deepEqual(samples,[100,150]);
  frame(150,4);
  tick(100);
  frame(350,3);
  tick(100);
  assert.deepEqual(samples,[100,150]);
  frame(450,5);
  tick(100);
  assert.deepEqual(samples,[100,150,450]);
});

test('normal playback reports a sustained X at the media timestamp and stops both loops', async t => {
  const {video,frame,tick,frames,ticks,report} = await monitor(t);
  for (let i=0;i<=12;i++) {
    video.currentTime = 3.08+i/10;
    frame(3000+i*100,i+1);
    tick(i ? 100 : 0);
  }
  assert.deepEqual(report().events.map(e=>e.frame_ms),[4200]);
  video.onended();
  assert.equal(report().status,'complete');
  assert.equal(frames.size+ticks.size,0);
});

test('pause drops pending frames, resume rejects late callbacks, restart and source change reset identity', async t => {
  const {nodes,frames,ticks,frame,tick,samples,selectFile} = await monitor(t);
  frame(0,1);
  tick(0);
  frame(30,2);
  const late = [...frames.values()][0];
  nodes.play.onclick();
  assert.equal(frames.size+ticks.size,0);
  await nodes.play.onclick();
  late(100,{mediaTime:1,presentedFrames:3});
  tick(100);
  frame(0,1);
  tick(100);
  assert.deepEqual(samples,[0]);
  frame(100,2);
  tick(100);
  nodes.restart.onclick();
  await new Promise(resolve => setImmediate(resolve));
  frame(100,2);
  tick(0);
  const stale = [...frames.values()][0];
  selectFile();
  await nodes.play.onclick();
  stale(300,{mediaTime:2,presentedFrames:4});
  tick(100);
  frame(100,2);
  tick(100);
  assert.deepEqual(samples,[0,100,100,100]);
  nodes.demo.onclick();
  await nodes.play.onclick();
  assert.equal(frames.size,0);
  tick(1000);
  assert.equal(nodes.clock.textContent,'00:01');
});

test('camera uses session time, suspends marking on a gap and resumes on fresh frames', async t => {
  const {video,nodes,frame,tick,samples,frames,ticks,report} = await monitor(t,'camera');
  frame(90000,1);
  tick(100);
  for (let i=1;i<=14;i++) {
    video.currentTime = 90+i/10;
    tick(100);
  }
  assert.deepEqual(samples,[100]);
  assert.equal(nodes.markX.disabled,true);
  frame(91500,2);
  tick(100);
  assert.deepEqual(samples,[100,1600]);
  assert.equal(nodes.markX.disabled,false);
  nodes.stop.onclick();
  assert.equal(report().status,'interrupted');
  assert.equal(frames.size+ticks.size,0);
});

test('without video frame callbacks, ready frames still follow currentTime once each', async t => {
  const {video,tick,samples,nodes} = await monitor(t,'video',false);
  tick(100);
  video.currentTime = .2;
  tick(100);
  video.readyState = 1;
  video.currentTime = .3;
  tick(100);
  video.readyState = 2;
  tick(100);
  tick(1000);
  assert.deepEqual(samples,[0,200,300]);
  assert.equal(nodes.state.textContent,'Imagine întreruptă');
});
