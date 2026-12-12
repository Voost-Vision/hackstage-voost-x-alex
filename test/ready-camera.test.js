import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as settle} from 'node:timers/promises';
import {PoseControl} from '../vision.js';
import {ArchiveRun} from '../archive.js';

// Run the monitor with synthetic devices and a deliberately slow Pose factory.
async function monitor(t, {gpu=true, mobile=false, save=false}={}) {
  const events = [], nodes = {}, ready = Promise.withResolvers();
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
  byId('poseMode').options = [{value:'auto'},{value:'lite'},{value:'heavy'}];
  byId('device').value = 'user';
  Object.assign(byId('video'), {readyState:2,videoWidth:640,videoHeight:480,currentTime:0,
    async play() { events.push('play'); }});
  const track = {stop() { events.push('stop'); }};
  const stream = {getTracks:()=>[track],getVideoTracks:()=>[track]};
  const mediaDevices = {async getUserMedia() { events.push('camera'); return stream; }};
  t.mock.getter(globalThis,'navigator',()=>({mediaDevices,userAgentData:{mobile}}));
  globalThis.location = new URL('http://localhost:8796/');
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
  t.mock.method(ArchiveRun,'notice',()=>()=>{});
  t.mock.method(globalThis,'fetch',async url => url instanceof URL
    ? new Response('synthetic model') : Response.json({id:'synthetic-run'}));
  t.mock.method(crypto.subtle,'digest',async () =>
    Buffer.from('64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b','hex'));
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
  return {nodes,events,ready,mediaDevices,stream};
}

test('automatic laptop waits for GPU warm-up, then records and analyzes the first available frame', async t => {
  const {nodes,events,ready} = await monitor(t,{save:true});
  assert.deepEqual(events,[]);
  const start = nodes.play.onclick();
  await nodes.play.onclick();
  await settle();
  assert.deepEqual(events,['GPU']);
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
]) {
  test(action+' during preparation discards the old model without requesting the camera', async t => {
    const {nodes,events,ready} = await monitor(t,{gpu:false});
    const start = nodes.play.onclick();
    await settle();
    cancel(nodes);
    const message = nodes.notice.textContent;
    ready.resolve();
    await start;
    assert.deepEqual(events,['CPU','close']);
    assert.equal(nodes.notice.textContent,message);
  });
}

test('a failed fallback leaves the camera closed and the start button available', async t => {
  const {nodes,events,ready} = await monitor(t,{gpu:false});
  const start = nodes.play.onclick();
  await settle();
  ready.reject(Error('synthetic init failure'));
  await start;
  assert.deepEqual(events,['CPU']);
  assert.match(nodes.notice.textContent,/Modelul local nu poate fi încărcat/);
  assert.equal(nodes.play.disabled,false);
});

test('a stream granted after stop is released without recording or playback', async t => {
  const {nodes,events,ready,mediaDevices,stream} = await monitor(t,{save:true});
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
  const {nodes,events,ready} = await monitor(t,{save:true});
  const start = nodes.play.onclick();
  for (const enabled of [false,true]) {
    nodes.saveTests.checked = enabled;
    nodes.saveTests.onchange();
  }
  ready.resolve();
  await start;
  assert.deepEqual(events,['GPU','warmup','camera','play','analysis']);
  nodes.stop.onclick();
  await nodes.play.onclick();
  assert.deepEqual(events.slice(-6),['GPU','warmup','camera','REC','play','analysis']);
});

test('permission denial releases the prepared model and preserves the refusal state', async t => {
  const {nodes,events,ready,mediaDevices} = await monitor(t,{gpu:false});
  mediaDevices.getUserMedia = async () => { throw new DOMException('Denied','NotAllowedError'); };
  ready.resolve();
  await nodes.play.onclick();
  assert.deepEqual(events,['CPU','close']);
  assert.match(nodes.notice.textContent,/Acces refuzat/);
  assert.equal(nodes.state.textContent,'Analiză întreruptă');
  assert.equal(nodes.play.hidden,false);
  assert.equal(nodes.poseMode.disabled,false);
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
