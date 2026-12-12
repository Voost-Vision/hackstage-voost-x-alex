import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {setImmediate as settle} from 'node:timers/promises';
import {PoseControl} from '../vision.js';
import {ArchiveRun} from '../archive.js';

// Only this test process resolves the two optional imports to these synthetic inputs.
export let mountDronePanel, openDrone;
const origin = 'http://127.0.0.1:8797';

function element() {
  const node = Object.assign(new EventTarget(), {
    dataset:{}, classList:{toggle(){}}, parentElement:{dataset:{},classList:{toggle(){},remove(){}}},
    after(){}, setAttribute(name,value){ this[name]=value; }, removeAttribute(){},
    append(){}, prepend(){}, replaceChildren(){}, pause(){}, load(){},
  });
  const ctx = {
    canvas:node, save(){}, restore(){}, setTransform(){}, clearRect(){}, drawImage(){},
    beginPath(){}, closePath(){}, arc(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){},
    fillRect(){}, rect(){}, strokeRect(){}, createLinearGradient:()=>({addColorStop(){}}),
  };
  node.getContext = type => type==='2d' ? ctx : null;
  return node;
}

function feed() {
  const track = {
    readyState:'live', stops:0, stop() { this.stops++; this.readyState='ended'; },
    getCapabilities:()=>({zoom:{min:1,max:4}}), getSettings:()=>({zoom:2}),
    applyConstraints() { this.adjusted=true; },
  };
  return Object.assign(new EventTarget(),{track,getTracks:()=>[track],getVideoTracks:()=>[track]});
}

async function monitor(t,{url=origin,root='1',body,loading=false}={}) {
  const app = new URL('../app.js?drone='+encodeURIComponent(t.name),import.meta.url);
  const imports = [], devices = [], nodes = {};
  const hook = registerHooks({
    resolve(name,context,next) {
      if (context.parentURL===app.href && ['./drone-panel.js','./drone-reader.js'].includes(name)) {
        imports.push(name);
        return {url:import.meta.url,shortCircuit:true};
      }
      return next(name,context);
    },
  });
  mountDronePanel = t.mock.fn();
  const events = [], reports = [], sources = [], streams = [];
  openDrone = t.mock.fn(async () => {
    events.push('open');
    const stream = feed();
    streams.push(stream);
    return stream;
  });
  const byId = id => nodes[id] ??= element();
  globalThis.location = new URL(url);
  globalThis.document = Object.assign(new EventTarget(),{
    getElementById:byId, querySelector:byId, createElement:element,
    documentElement:{dataset:{drone:root}}, body:{dataset:{drone:body}},
    readyState:loading ? 'loading' : 'interactive',
  });
  globalThis.window = new EventTarget();
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  byId('archive').dataset.archivePort = location.port;
  byId('poseMode').options = ['auto','full','heavy','lite'].map(value=>({value}));
  byId('saveTests').addEventListener('change',()=>nodes.saveTests.onchange());
  t.mock.getter(globalThis,'navigator',()=>({mediaDevices:{
    async enumerateDevices() { devices.push('list'); return []; },
    async getUserMedia() { devices.push('webcam'); throw Error('no device'); },
  }}));
  Object.assign(byId('video'),{readyState:2,videoWidth:640,videoHeight:480,currentTime:0,
    async play() { events.push('play'); }});
  t.mock.method(PoseControl.prototype,'load',async function () {
    const variant = this.select.value;
    events.push(variant);
    this.model = {variant,close(){events.push('close');},run(){
      events.push('analysis');
      return {poses:[],people:0,landmarks:[]};
    }};
  });
  t.mock.method(ArchiveRun,'notice',(_,source)=>{ sources.push(source); return ()=>{}; });
  globalThis.MediaStream = class {};
  globalThis.MediaRecorder = class {
    static isTypeSupported() { return true; }
    start() { this.state='recording'; events.push('REC'); }
    stop() {
      this.state='inactive';
      this.ondataavailable({data:new Blob(['x'])});
      this.onstop();
    }
  };
  t.mock.method(globalThis,'fetch',async (path,{body}) => {
    assert.match(path,/^\/api\/tests/);
    const report = typeof body==='string' && JSON.parse(body).report;
    if (path.endsWith('/finish')) reports.push(report);
    return Response.json({id:'lab',bytes:1,archive:'saved',status:report?.status});
  });
  t.after(async () => {
    nodes.demo?.onclick?.();
    await settle();
    hook.deregister();
    for (const key of ['window','location','document','requestAnimationFrame','cancelAnimationFrame','MediaStream','MediaRecorder']) {
      delete globalThis[key];
    }
  });
  await import(app);
  await Promise.allSettled([import('../motion.js'),import('../motion-map.js'),import('../skeleton.js')]);
  await settle();
  byId('trackHands').checked = byId('motionEnabled').checked = false;
  return {nodes,imports,devices,events,reports,sources,streams};
}

test('the dedicated route waits for DOM readiness and selects DJI without opening any source',async t=>{
  const {nodes,imports,devices} = await monitor(t,{loading:true});
  assert.deepEqual(imports,[]);
  document.readyState = 'interactive';
  document.dispatchEvent(new Event('DOMContentLoaded'));
  document.dispatchEvent(new Event('DOMContentLoaded'));
  await settle();
  assert.equal(nodes.camera['aria-pressed'],'true');
  assert.match(nodes.source.textContent,/DJI MINI 2/);
  assert.match(nodes.mode.textContent,/DJI MINI 2/);
  assert.match(nodes.notice.textContent,/DJI MINI 2/);
  assert.equal(nodes.archive.hidden,false);
  assert.equal(nodes.saveTests.checked,true);
  assert.equal(nodes.play.disabled,false);
  for (const id of ['recording','devices','flip','cameraZoomRow','stop']) assert.equal(nodes[id].hidden,true,id);
  nodes.demo.onclick();
  nodes.camera.onclick();
  await settle();
  assert.deepEqual(imports,['./drone-panel.js']);
  assert.equal(mountDronePanel.mock.callCount(),1);
  assert.deepEqual(devices,[]);
  assert.equal(openDrone.mock.callCount(),0);
});

test('the body marker opens only DJI, with the selected group model and a decodable frame before REC',async t=>{
  const {nodes,devices,events,reports,sources,streams} = await monitor(t,{root:'0',body:'1'});
  nodes.poseMode.value='heavy';
  nodes.analysisMode.value='native';
  await nodes.play.onclick();
  assert.deepEqual(devices,[]);
  assert.deepEqual(events,['heavy','open','play','REC','analysis']);
  const {signal} = openDrone.mock.calls[0].arguments[0];
  assert.equal(signal.aborted,false);
  assert.equal(nodes.video.srcObject,streams[0]);
  assert.equal(nodes.recording.hidden,false);
  assert.equal(nodes.cameraZoomRow.hidden,true);
  assert.equal(nodes.framing.hidden,false);
  assert.equal(nodes.analysisMode.value,'native');
  assert.match(nodes.poseStatus.textContent,/Heavy GPU.*4 persoane/);
  nodes.zoom.valueAsNumber=3;
  nodes.zoom.oninput();
  assert.equal(nodes.factor.textContent,'3×');
  await nodes.cameraZoom.onchange();
  assert.equal(streams[0].track.adjusted,undefined);
  nodes.device.onchange();
  nodes.flip.onclick();
  assert.equal(openDrone.mock.callCount(),1);
  nodes.markX.onclick();
  nodes.stop.onclick();
  await settle();
  assert.deepEqual(sources,['DJI MINI 2']);
  assert.equal(signal.aborted,true);
  assert.equal(streams[0].track.stops,1);
  assert.equal(nodes.video.srcObject,null);
  assert.equal(reports[0].manual_marks.length,1);
  assert.equal(reports[0].diagnostics.pose_model,'heavy-gpu');
  assert.equal(reports[0].settings[0].camera_zoom,null);
  assert.equal(reports[0].status,'complete');
  assert.equal(window.voostExport().source,'camera');
  assert.equal(window.voostExport().status,'complete');
});

for (const options of [{url:'http://127.0.0.1:8796'},{url:'http://localhost:8797',body:'1'},
    {url:'https://127.0.0.1:8797'},{root:'0'},{root:'true',body:'true'}]) {
  test('ordinary tabs never import DJI · '+JSON.stringify(options),async t=>{
    const {nodes,imports,devices} = await monitor(t,options);
    assert.equal(nodes.demo['aria-pressed'],'true');
    nodes.camera.onclick();
    assert.equal(nodes.devices.hidden,false);
    assert.equal(nodes.flip.hidden,false);
    assert.doesNotMatch(nodes.source.textContent,/DJI/);
    await nodes.play.onclick();
    assert.ok(devices.includes('webcam'));
    assert.deepEqual(imports,[]);
  });
}

test('stop aborts the pending reader and discards late tracks and status after a new start',async t=>{
  const {nodes,events,devices,sources} = await monitor(t);
  const pending = Promise.withResolvers(), old = feed();
  openDrone.mock.mockImplementationOnce(({onStatus})=>{
    onStatus('Se conectează receptorul…');
    return pending.promise;
  });
  const first = nodes.play.onclick();
  await nodes.play.onclick();
  await settle();
  assert.equal(openDrone.mock.callCount(),1);
  const {signal,onStatus} = openDrone.mock.calls[0].arguments[0];
  assert.match(nodes.notice.textContent,/receptorul/);
  assert.deepEqual(sources,[]);
  nodes.stop.onclick();
  assert.equal(signal.aborted,true);
  assert.equal(nodes.play.hidden,false);
  assert.match(nodes.notice.textContent,/apasă/);
  nodes.saveTests.checked=false;
  await nodes.play.onclick();
  const next = nodes.video.srcObject;
  assert.ok(next);
  onStatus('Mesaj întârziat');
  pending.resolve(old);
  await first;
  assert.equal(old.track.stops,1);
  assert.equal(nodes.video.srcObject,next);
  assert.equal(nodes.notice.hidden,true);
  assert.deepEqual(sources,[]);
  assert.deepEqual(devices,[]);
  assert.deepEqual(events,['auto','close','auto','open','play','analysis']);
});

test('connection lost during video.play cannot start a late REC or change the next session',async t=>{
  const {nodes,events,streams,sources} = await monitor(t);
  const play = Promise.withResolvers();
  t.mock.method(nodes.video,'play',()=>play.promise,{times:1});
  const first = nodes.play.onclick();
  await settle();
  const {signal} = openDrone.mock.calls[0].arguments[0];
  const lateEnd = nodes.video.onended;
  lateEnd();
  assert.equal(signal.aborted,true);
  assert.equal(streams[0].track.stops,1);
  assert.deepEqual(sources,[]);
  assert.equal(window.voostExport().status,'interrupted');
  await nodes.play.onclick();
  play.resolve();
  await first;
  lateEnd();
  assert.equal(nodes.video.srcObject,streams[1]);
  assert.equal(nodes.recording.hidden,false);
  assert.equal(events.filter(item=>item==='REC').length,1);
});

for (const [name,interrupt,reason] of [
  ['track ended',n=>n.video.srcObject.track.onended(),'error'],
  ['inactive stream',n=>n.video.srcObject.dispatchEvent(new Event('inactive')),'error'],
  ['video ended',n=>n.video.onended(),'error'],
  ['video error',n=>n.video.onerror(),'error'],
  ['background',()=>{document.hidden=true; document.dispatchEvent(new Event('visibilitychange'));},'hidden'],
  ['pagehide',()=>window.dispatchEvent(new Event('pagehide')),'hidden'],
  ['source change',n=>n.demo.onclick(),'source-change'],
]) {
  test(name+' releases playback and closes the archive as interrupted until manual restart',async t=>{
    const {nodes,streams,reports,devices} = await monitor(t);
    await nodes.play.onclick();
    const {signal} = openDrone.mock.calls[0].arguments[0];
    const lateTrackEnd = streams[0].track.onended;
    interrupt(nodes);
    document.hidden=false;
    document.dispatchEvent(new Event('visibilitychange'));
    nodes.camera.onclick();
    await settle();
    assert.equal(signal.aborted,true);
    assert.equal(streams[0].track.stops,1);
    assert.equal(nodes.video.srcObject,null);
    assert.equal(nodes.recording.hidden,true);
    assert.equal(reports.length,1);
    assert.equal(reports[0].reason,reason);
    assert.equal(reports[0].status,'interrupted');
    assert.equal(window.voostExport().status,'interrupted');
    assert.equal(openDrone.mock.callCount(),1);
    assert.match(nodes.notice.textContent,/apasă/);
    await nodes.play.onclick();
    lateTrackEnd();
    assert.equal(nodes.video.srcObject,streams[1]);
    assert.deepEqual(devices,[]);
  });
}

for (const [name,setup] of [
  ['reader rejection',()=>openDrone.mock.mockImplementationOnce(async()=>{throw new DOMException('offline','NotAllowedError');})],
  ['ended track',(_,stream)=>{ stream.track.readyState='ended'; }],
  ['muted track',(_,stream)=>{ stream.track.muted=true; }],
  ['no video track',(_,stream)=>{ stream.getVideoTracks=()=>[]; }],
  ['no picture',nodes=>{ nodes.video.videoWidth=0; }],
  ['play rejection',nodes=>{ nodes.video.play=async()=>{ throw Error('unreadable'); }; }],
]) {
  test(name+' leaves no archive, camera access or automatic retry',async t=>{
    const {nodes,sources,devices} = await monitor(t);
    const stream = feed();
    openDrone.mock.mockImplementation(async()=>stream);
    setup(nodes,stream);
    await nodes.play.onclick();
    await settle();
    assert.equal(openDrone.mock.callCount(),1);
    assert.equal(openDrone.mock.calls[0].arguments[0].signal.aborted,true);
    if (name!=='reader rejection') assert.equal(stream.track.stops,1);
    assert.match(nodes.notice.textContent,/DJI MINI 2.*apasă/);
    assert.equal(nodes.play.disabled,false);
    assert.equal(nodes.recording.hidden,true);
    assert.deepEqual(devices,[]);
    assert.deepEqual(sources,[]);
  });
}

test('two partial holds across a disconnection never combine, and a fresh X is still recognized',async t=>{
  const {nodes,sources} = await monitor(t);
  nodes.saveTests.checked = false;
  let now=0,tick;
  t.mock.method(performance,'now',()=>now);
  globalThis.requestAnimationFrame = fn => { tick=fn; return 1; };
  globalThis.cancelAnimationFrame = () => { tick=null; };
  const x = {crown:[320,200],span:120,shoulders:[[260,296],[380,296]],
    arms:[[280,213],[360,213],[353,139],[287,139]]};
  t.mock.method(PoseControl.prototype,'run',()=>({poses:[x],people:1,landmarks:[]}));
  function frames(n) {
    for (let i=0;i<n;i++) {
      nodes.video.currentTime += .1;
      now += 100;
      tick();
    }
  }
  await nodes.play.onclick();
  frames(9);
  assert.equal(nodes.state.textContent,'X în observare');
  nodes.video.onended();
  assert.equal(tick,null);
  await nodes.play.onclick();
  frames(8);
  assert.deepEqual(window.voostExport().events,[]);
  frames(4);
  assert.deepEqual(window.voostExport().events.map(event=>event.frame_ms),[1200]);
  assert.deepEqual(sources,[]);
});

test('unchecking save while waiting for an image cannot be undone for the current start',async t=>{
  const {nodes,sources} = await monitor(t);
  const image = Promise.withResolvers();
  t.mock.method(nodes.video,'play',()=>image.promise,{times:1});
  const first = nodes.play.onclick();
  await settle();
  for (const checked of [false,true]) {
    nodes.saveTests.checked=checked;
    nodes.saveTests.dispatchEvent(new Event('change'));
  }
  image.resolve();
  await first;
  assert.equal(nodes.recording.hidden,true);
  assert.deepEqual(sources,[]);
  nodes.stop.onclick();
  await nodes.play.onclick();
  assert.equal(nodes.recording.hidden,false);
});

test('reset while awaiting the reader cancels the old request and never reconnects by itself',async t=>{
  const {nodes,sources} = await monitor(t);
  const pending = Promise.withResolvers(), old = feed();
  openDrone.mock.mockImplementationOnce(()=>pending.promise);
  const start = nodes.play.onclick();
  await settle();
  const {signal} = openDrone.mock.calls[0].arguments[0];
  nodes.restart.onclick();
  pending.resolve(old);
  await start;
  await settle();
  assert.equal(signal.aborted,true);
  assert.equal(old.track.stops,1);
  assert.equal(openDrone.mock.callCount(),1);
  assert.deepEqual(sources,[]);
  assert.equal(nodes.play.hidden,false);
});

test('a stream that never becomes playable times out without REC and ignores a late play()',async t=>{
  const {nodes,streams,sources} = await monitor(t);
  const play = Promise.withResolvers();
  nodes.video.play = ()=>play.promise;
  t.mock.timers.enable({apis:['setTimeout']});
  const first = nodes.play.onclick();
  await settle();
  t.mock.timers.tick(10000);
  assert.equal(openDrone.mock.calls[0].arguments[0].signal.aborted,true);
  assert.equal(streams[0].track.stops,1);
  assert.match(nodes.notice.textContent,/apasă/);
  play.resolve();
  await first;
  assert.deepEqual(sources,[]);
  assert.equal(nodes.play.hidden,false);
});

test('the dedicated route keeps local file playback independent of the receiver',async t=>{
  const {nodes,devices,imports} = await monitor(t);
  nodes.saveTests.checked = false;
  await nodes.play.onclick();
  nodes.file.onchange({target:{files:[new Blob(['sample'])]}});
  const {signal} = openDrone.mock.calls[0].arguments[0];
  assert.equal(signal.aborted,true);
  assert.match(nodes.source.textContent,/VIDEO LOCAL/);
  await nodes.play.onclick();
  nodes.video.onended();
  assert.equal(window.voostExport().source,'video');
  assert.equal(window.voostExport().status,'complete');
  nodes.camera.onclick();
  assert.match(nodes.source.textContent,/DJI MINI 2/);
  assert.equal(openDrone.mock.callCount(),1);
  assert.deepEqual(devices,[]);
  assert.deepEqual(imports,['./drone-panel.js','./drone-reader.js']);
});
