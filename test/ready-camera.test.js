import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as settle} from 'node:timers/promises';
import {PoseControl} from '../vision.js';
import {ArchiveRun} from '../archive.js';

// Run the monitor with synthetic devices and a deliberately slow Pose factory.
async function monitor(t, {gpu=true, mobile=false, save=false, href='http://localhost:8796/'}={}) {
  const events = [], notices = [], nodes = {}, ready = Promise.withResolvers();
  const gl = {getExtension:()=>({}),getParameter:()=>'Intel',isContextLost:()=>false};
  function element() {
    const node = {
      dataset:{}, classList:{toggle(){}}, parentElement:{dataset:{},classList:{toggle(){},remove(){}}},
      after(){}, setAttribute(){}, removeAttribute(){}, replaceChildren(){}, append(){}, pause(){}, load(){},
    };
    const ctx = {
      canvas:node, save(){}, restore(){}, setTransform(){}, clearRect(){}, drawImage(){},
      beginPath(){}, closePath(){}, arc(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){},
      fillRect(){}, rect(){}, strokeRect(){}, createLinearGradient:()=>({addColorStop(){}}),
    };
    node.getContext = type => type==='2d' ? ctx : gpu ? gl : null;
    return node;
  }
  const byId = id => nodes[id] ??= element();
  nodes.saveTests = new EventTarget();
  nodes.saveTests.addEventListener('change',()=>nodes.saveTests.onchange());
  byId('poseMode').options = ['auto','full','lite','heavy'].map(value=>({value}));
  byId('device').value = 'user';
  Object.assign(byId('video'), {readyState:2,videoWidth:640,videoHeight:480,currentTime:0,
    async play() { events.push('play'); }});
  const track = {stop() { events.push('stop'); }};
  const stream = {getTracks:()=>[track],getVideoTracks:()=>[track]};
  const mediaDevices = {async getUserMedia() { events.push('camera'); return stream; }};
  t.mock.getter(globalThis,'navigator',()=>({mediaDevices,userAgentData:{mobile}}));
  globalThis.location = new URL(href);
  globalThis.document = Object.assign(new EventTarget(),{getElementById:byId,querySelector:byId,createElement:element});
  globalThis.window = new EventTarget();
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.MediaStream = class {};
  globalThis.MediaRecorder = class {
    static isTypeSupported() { return true; }
    start() { this.state='recording'; events.push('REC'); }
    stop() { this.state='inactive'; this.onstop(); }
  };
  t.after(async () => {
    nodes.demo.onclick?.();
    await settle();
    for (const key of ['location','document','window','requestAnimationFrame','cancelAnimationFrame',
      'MediaStream','MediaRecorder']) delete globalThis[key];
  });
  t.mock.method(ArchiveRun,'notice',()=>(state,text)=>notices.push({state,text}));
  const reports = [];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    if (url instanceof URL) return new Response(url.pathname);
    if (url.endsWith('/report')) reports.push(JSON.parse(options.body).report);
    return Response.json({id:'synthetic-run'});
  });
  const hashes = {
    '/pose-heavy.task':'64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b',
    '/pose-full.task':'4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad',
  };
  t.mock.method(crypto.subtle,'digest',async (_,bytes) =>
    Buffer.from(hashes[new TextDecoder().decode(bytes)],'hex'));
  const load = PoseControl.prototype.load;
  t.mock.method(PoseControl.prototype,'load',function (current) {
    this.create = async ({baseOptions}) => {
      events.push(baseOptions.delegate);
      await ready.promise;
      return {
        detectForVideo(frame) {
          events.push(frame.width===256 ? 'warmup' : 'analysis');
          return {landmarks:[]};
        },
        close() { events.push('close'); },
      };
    };
    return load.call(this,current);
  });
  await import('../app.js?camera=' + encodeURIComponent(t.name));
  await Promise.allSettled([import('../motion.js'),import('../motion-map.js')]);
  nodes.motionEnabled.checked = nodes.trackHands.checked = false;
  nodes.saveTests.checked = save;
  nodes.camera.onclick();
  return {nodes,events,notices,ready,mediaDevices,stream,reports};
}

test('automatic laptop waits for GPU warm-up, then records and analyzes the first available frame', async t => {
  const {nodes,events,notices,ready} = await monitor(t,{save:true});
  assert.deepEqual(events,[]);
  const start = nodes.play.onclick();
  await nodes.play.onclick();
  await settle();
  assert.deepEqual(events,['GPU']);
  assert.deepEqual(notices,[]);
  assert.match(nodes.notice.textContent,/pregătește.*analiza.*camer/i);
  assert.equal(nodes.recording.hidden,true);
  assert.equal(nodes.stop.hidden,false);
  ready.resolve();
  await start;
  assert.deepEqual(events,['GPU','warmup','camera','REC','play','analysis']);
  assert.equal(nodes.recording.hidden,false);
  assert.equal(nodes.notice.hidden,true);
  assert.match(nodes.poseStatus.textContent,/Activ · Heavy GPU/);
});

test('explicit Full warms up before opening the selected camera and analyzes the first REC frame', async t => {
  const {nodes,events,notices,ready,mediaDevices,reports} = await monitor(t,{save:true});
  let now = 0;
  t.mock.method(performance,'now',()=>now);
  const access = t.mock.method(mediaDevices,'getUserMedia');
  nodes.poseMode.value = 'full';
  nodes.device.value = 'usb';
  const start = nodes.play.onclick();
  await settle();
  assert.deepEqual(events,['GPU']);
  assert.deepEqual(notices,[]);
  assert.equal(nodes.recording.hidden,true);
  nodes.device.value = 'user';
  now += 3000;
  ready.resolve();
  await start;
  await settle();
  assert.deepEqual(events,['GPU','warmup','camera','REC','play','analysis']);
  assert.deepEqual(access.mock.calls.map(call=>call.arguments[0].video.deviceId),[{exact:'usb'}]);
  assert.equal(nodes.device.value,'usb');
  assert.match(nodes.poseStatus.textContent,/Activ · Full GPU.*Prim-plan/);
  const {diagnostics} = reports.at(-1);
  assert.equal(diagnostics.pose_model,'full-gpu');
  assert.equal(diagnostics.fallback_from,null);
  assert.equal(diagnostics.first_frame_recording_ms,0);
});

for (const mode of ['auto','heavy']) {
  test(mode+' records Lite after Heavy fails, even when the selector resets', async t => {
    const {nodes,ready,reports} = await monitor(t,{gpu:false,save:true});
    nodes.poseMode.value = mode;
    ready.resolve();
    await nodes.play.onclick();
    await settle();
    assert.match(nodes.poseStatus.textContent,/Activ · Lite CPU.*Heavy GPU.*WebGL/);
    assert.equal(nodes.poseMode.value,mode === 'auto' ? 'auto' : 'lite');
    const {diagnostics} = reports.at(-1);
    assert.equal(diagnostics.pose_model,'lite-cpu');
    assert.equal(diagnostics.fallback_from,'heavy-gpu');
    assert.equal(diagnostics.seconds[0].frames,1);
    assert.deepEqual(Object.keys(window.voostExport()).sort(),['duration_ms','events','source','status']);
  });
}

test('Full failure waits for Lite before REC and journals the original choice after the selector resets', async t => {
  const {nodes,events,ready,reports} = await monitor(t,{gpu:false,save:true});
  nodes.poseMode.value = 'full';
  const start = nodes.play.onclick();
  await settle();
  assert.deepEqual(events,['CPU']);
  assert.equal(nodes.poseMode.value,'lite');
  ready.resolve();
  await start;
  await settle();
  assert.deepEqual(events,['CPU','camera','REC','play','analysis']);
  assert.equal(nodes.poseStatus.dataset.warn,'true');
  assert.match(nodes.poseStatus.textContent,/Activ · Lite CPU.*Full GPU.*WebGL/);
  const {diagnostics} = reports.at(-1);
  assert.equal(diagnostics.pose_model,'lite-cpu');
  assert.equal(diagnostics.fallback_from,'full-gpu');
  assert.equal(diagnostics.seconds[0].frames,1);
});

test('stopping a pending Full start releases the model without opening the camera or archive', async t => {
  const {nodes,events,notices,ready} = await monitor(t,{save:true});
  nodes.poseMode.value = 'full';
  const start = nodes.play.onclick();
  await settle();
  assert.deepEqual(events,['GPU']);
  nodes.stop.onclick();
  ready.resolve();
  await start;
  assert.deepEqual(events,['GPU','warmup','close']);
  assert.deepEqual(notices,[]);
  assert.equal(nodes.recording.hidden,true);
});

for (const [platform,options] of [['phone',{mobile:true}],['HTTPS',{href:'https://localhost:8796/'}]]) {
  test(platform+' requests access on click even if Full is forced', async t => {
    const {nodes,events,ready} = await monitor(t,options);
    nodes.poseMode.value = 'full';
    const start = nodes.play.onclick();
    assert.deepEqual(events,['camera']);
    ready.resolve();
    await start;
    assert.deepEqual(events,['camera','CPU','play','analysis']);
    assert.match(nodes.poseStatus.textContent,/Activ · Lite CPU/);
  });
}

test('a device list refresh during GPU preparation cannot redirect REC to the default camera', async t => {
  const {nodes,events,ready,mediaDevices} = await monitor(t,{save:true});
  const access = t.mock.method(mediaDevices,'getUserMedia');
  nodes.device.value = 'usb';
  const start = nodes.play.onclick();
  await settle();
  assert.deepEqual(events,['GPU']);
  nodes.device.value = 'user';
  ready.resolve();
  await start;
  assert.deepEqual(access.mock.calls.map(call=>call.arguments[0].video.deviceId),[{exact:'usb'}]);
  assert.equal(nodes.device.value,'usb');
  assert.deepEqual(events,['GPU','warmup','camera','REC','play','analysis']);
});

test('a late enumeration started before the click cannot remove the selected USB option', async t => {
  const {nodes,ready,mediaDevices} = await monitor(t);
  const refresh = Promise.withResolvers();
  const updated = Promise.withResolvers();
  mediaDevices.enumerateDevices = () => refresh.promise;
  nodes.demo.onclick();
  nodes.camera.onclick();
  mediaDevices.enumerateDevices = () => updated.promise;
  Object.assign(nodes.device,{length:3,value:'usb'});
  const start = nodes.play.onclick();
  ready.resolve();
  await start;
  refresh.resolve([]);
  await settle();
  assert.equal(nodes.device.length,3);
  assert.equal(nodes.device.value,'usb');
  nodes.stop.onclick();
  updated.resolve([]);
});

for (const name of ['NotFoundError','OverconstrainedError']) {
  test(name+' for a removed USB camera reports the selection and never tries another device', async t => {
    const {nodes,events,notices,ready,mediaDevices} = await monitor(t,{save:true});
    const requests = [];
    mediaDevices.getUserMedia = async ({video}) => {
      requests.push(video.deviceId);
      throw Object.assign(new DOMException('Missing',name),{constraint:'deviceId'});
    };
    nodes.device.value = 'usb';
    const start = nodes.play.onclick();
    await settle();
    nodes.device.value = 'user';
    ready.resolve();
    await start;
    assert.deepEqual(requests,[{exact:'usb'}]);
    assert.match(nodes.notice.textContent,/Camera selectată.*nu este disponibilă/);
    assert.deepEqual(events,['GPU','warmup','close']);
    assert.deepEqual(notices,[]);
  });
}

for (const [reason,settings] of [
  ['different camera',{getSettings:()=>({deviceId:'built-in'})}],
  ['disconnected camera',{readyState:'ended'}],
  ['unreadable camera settings',{getSettings(){ throw Error('Disconnected'); }}],
]) {
  test(reason+' releases the stream without playback or archiving', async t => {
    const {nodes,events,notices,ready,stream} = await monitor(t,{save:true});
    nodes.device.value = 'usb';
    Object.assign(stream.getVideoTracks()[0],settings);
    ready.resolve();
    await nodes.play.onclick();
    assert.deepEqual(events,['GPU','warmup','camera','close','stop']);
    assert.match(nodes.notice.textContent,/Camera selectată/);
    assert.deepEqual(notices,[]);
  });
}

test('automatic laptop also waits for the Lite fallback without saving', async t => {
  const {nodes,events,ready} = await monitor(t,{gpu:false});
  const start = nodes.play.onclick();
  await settle();
  assert.deepEqual(events,['CPU']);
  ready.resolve();
  await start;
  assert.deepEqual(events,['CPU','camera','play','analysis']);
  assert.match(nodes.poseStatus.textContent,/Activ · Lite CPU.*WebGL/);
});

for (const [action,cancel] of [
  ['stop',nodes=>nodes.stop.onclick()],
  ['source change and reset',nodes=>{ nodes.demo.onclick(); nodes.camera.onclick(); }],
  ['page hide',()=>window.dispatchEvent(new Event('pagehide'))],
  ['hidden document',()=>{ document.hidden = true; document.dispatchEvent(new Event('visibilitychange')); }],
]) {
  test(action+' during preparation discards the old model without requesting the camera', async t => {
    const {nodes,events,notices,ready} = await monitor(t,{gpu:false,save:true});
    const start = nodes.play.onclick();
    await settle();
    cancel(nodes);
    const message = nodes.notice.textContent;
    ready.resolve();
    await start;
    assert.deepEqual(events,['CPU','close']);
    assert.equal(nodes.notice.textContent,message);
    assert.deepEqual(notices,[]);
  });
}

test('a failed fallback leaves the camera closed and the start button available', async t => {
  const {nodes,events,notices,ready} = await monitor(t,{gpu:false,save:true});
  const start = nodes.play.onclick();
  await settle();
  ready.reject(Error('synthetic init failure'));
  await start;
  assert.deepEqual(events,['CPU']);
  assert.match(nodes.notice.textContent,/Modelul local nu poate fi încărcat/);
  assert.equal(nodes.play.disabled,false);
  assert.deepEqual(notices,[]);
});

test('a stream granted after stop is released without recording or playback', async t => {
  const {nodes,events,notices,ready,mediaDevices,stream} = await monitor(t,{save:true});
  const access = Promise.withResolvers();
  mediaDevices.getUserMedia = () => { events.push('camera'); return access.promise; };
  ready.resolve();
  const start = nodes.play.onclick();
  await settle();
  assert.deepEqual(events,['GPU','warmup','camera']);
  nodes.stop.onclick();
  access.resolve(stream);
  await start;
  assert.deepEqual(events,['GPU','warmup','camera','close','stop']);
  assert.equal(nodes.recording.hidden,true);
  assert.equal(nodes.state.textContent,'Cameră oprită');
  assert.deepEqual(notices,[]);
});

test('a late model cannot use the next session’s ready model to open a second stream', async t => {
  const {nodes,events,ready} = await monitor(t,{gpu:false});
  const previous = nodes.play.onclick();
  await settle();
  nodes.stop.onclick();
  ready.promise = Promise.resolve();
  await nodes.play.onclick();
  ready.resolve();
  await previous;
  assert.deepEqual(events,['CPU','CPU','camera','play','analysis','close']);
  assert.match(nodes.poseStatus.textContent,/Activ · Lite CPU/);
});

test('re-enabling saving during warm-up only starts recording on the next run', async t => {
  const {nodes,events,notices,ready} = await monitor(t,{save:true});
  const start = nodes.play.onclick();
  for (const enabled of [false,true]) {
    nodes.saveTests.checked = enabled;
    nodes.saveTests.dispatchEvent(new Event('change'));
  }
  ready.resolve();
  await start;
  assert.deepEqual(events,['GPU','warmup','camera','play','analysis']);
  assert.deepEqual(notices,[]);
  nodes.stop.onclick();
  await nodes.play.onclick();
  assert.deepEqual(events.slice(-6),['GPU','warmup','camera','REC','play','analysis']);
});

test('permission denial releases the prepared model and preserves the refusal state', async t => {
  const {nodes,events,notices,ready,mediaDevices} = await monitor(t,{gpu:false,save:true});
  mediaDevices.getUserMedia = async () => { throw new DOMException('Denied','NotAllowedError'); };
  ready.resolve();
  await nodes.play.onclick();
  assert.deepEqual(events,['CPU','close']);
  assert.match(nodes.notice.textContent,/Acces refuzat/);
  assert.equal(nodes.state.textContent,'Analiză întreruptă');
  assert.equal(nodes.play.hidden,false);
  assert.equal(nodes.poseMode.disabled,false);
  assert.deepEqual(notices,[]);
});

for (const save of [false,true]) {
  test((save?'re-enabling':'enabling')+' saving while permission is pending cannot start REC', async t => {
    const {nodes,events,notices,ready,mediaDevices,stream} = await monitor(t,{save});
    const access = Promise.withResolvers();
    mediaDevices.getUserMedia = () => { events.push('camera'); return access.promise; };
    ready.resolve();
    const start = nodes.play.onclick();
    await settle();
    assert.deepEqual(events,['GPU','warmup','camera']);
    for (const enabled of save ? [false,true] : [true]) {
      nodes.saveTests.checked = enabled;
      nodes.saveTests.dispatchEvent(new Event('change'));
    }
    access.resolve(stream);
    await start;
    assert.deepEqual(events,['GPU','warmup','camera','play','analysis']);
    assert.deepEqual(notices,[]);
  });
}

test('a recorder that delivered no bytes after REC still reports a save failure', async t => {
  const {nodes,events,notices,ready} = await monitor(t,{save:true});
  ready.resolve();
  await nodes.play.onclick();
  assert.ok(events.includes('REC'));
  nodes.stop.onclick();
  await settle();
  assert.ok(notices.some(({state,text})=>state==='failed' && /Sursa video nu a fost salvată/.test(text)));
});

for (const [mode,mobile] of [['auto',true],['lite',false],['heavy',false]]) {
  test((mobile?'phone':'explicit laptop')+' '+mode+' requests access in the click handler', async t => {
    const {nodes,events,ready} = await monitor(t,{mobile});
    nodes.poseMode.value = mode;
    const start = nodes.play.onclick();
    assert.deepEqual(events,['camera']);
    ready.resolve();
    await start;
    assert.equal(events.at(-1),'analysis');
  });
}
