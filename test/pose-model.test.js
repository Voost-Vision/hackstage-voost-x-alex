import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PoseControl} from '../vision.js';

const current = () => true;
const sample = {width:640,height:360};
const bytes = Uint8Array.of(12,34,56);

function assertGroup(config) {
  assert.equal(config.numPoses,4);
  assert.equal(config.minPoseDetectionConfidence,.5);
  assert.equal(config.minPosePresenceConfidence,.5);
  assert.equal(config.minTrackingConfidence,.5);
}

function fixture(t, {http=200, renderer='Synthetic GPU', create, href='http://localhost:8796/', auto=false}={}) {
  const requests = [], options = [], stamps = [], closed = [];
  const gl = {
    getExtension:() => ({UNMASKED_RENDERER_WEBGL:1}),
    getParameter:() => renderer, isContextLost:() => false,
  };
  const canvas = {getContext:type => type==='webgl2' && renderer ? gl : null};
  globalThis.location = {href};
  globalThis.document = {createElement:() => canvas};
  t.after(() => { delete globalThis.location; delete globalThis.document; });
  t.mock.method(globalThis,'fetch',async url => {
    requests.push(url.href);
    return new Response(bytes,{status:http});
  });
  const select = {value:'heavy'}, status = {dataset:{}};
  if (auto) select.options = [{value:'auto'},{value:'lite'},{value:'heavy'}];
  const pose = new PoseControl(select,status,async config => {
    options.push(config);
    const api = {
      detectForVideo(frame,stamp) { stamps.push(stamp); return {landmarks:[]}; },
      close() { closed.push(config.baseOptions.delegate); },
    };
    return create ? create(config.baseOptions.delegate,api) : api;
  });
  pose.setState('ready');
  function chooseHeavy() {
    select.value = 'heavy';
    select.onchange();
    pose.setState('loading');
  }
  return {pose,select,status,requests,options,gl,canvas,stamps,closed,chooseHeavy};
}

test('Lite CPU is the initial choice and never fetches Heavy or needs a GPU', async t => {
  const {pose,select,status,requests,options,closed} = fixture(t,{renderer:null});
  assert.equal(select.value,'lite');
  assert.equal(select.disabled,false);
  pose.setState('loading');
  assert.equal(select.disabled,true);
  await pose.load(current);
  pose.setState('playing');
  assert.match(status.textContent,/Activ · Lite CPU/);
  assert.deepEqual(requests,[]);
  assert.deepEqual(options[0].baseOptions,{modelAssetPath:'http://localhost:8796/pose.task',delegate:'CPU'});
  assert.equal(options[0].canvas,undefined);
  pose.close();
  pose.setState('stopped');
  assert.deepEqual(closed,['CPU']);
  assert.equal(select.disabled,false);
  assert.doesNotMatch(status.textContent,/Activ/);
});

test('Heavy uses a dedicated GPU canvas and the same Pose settings, staying locked through pause', async t => {
  const {pose,select,status,requests,options,canvas,stamps,closed,chooseHeavy} = fixture(t);
  chooseHeavy();
  assert.deepEqual(requests,[]);
  assert.equal(select.disabled,true);
  await pose.load(current);
  assert.doesNotMatch(status.textContent,/Activ/);
  pose.setState('playing');
  assert.match(status.textContent,/Activ · Heavy GPU/);
  assert.equal(select.disabled,true);
  assert.deepEqual(options,[{canvas,baseOptions:{modelAssetBuffer:bytes,delegate:'GPU'},
    runningMode:'VIDEO',numPoses:4,minPoseDetectionConfidence:.5,minPosePresenceConfidence:.5,minTrackingConfidence:.5}]);
  assert.deepEqual(pose.run(sample,1),{landmarks:[],people:0,poses:[]});
  pose.setState('paused');
  assert.equal(select.disabled,true);
  assert.match(status.textContent,/Pauză · Heavy GPU/);
  pose.setState('loading');
  await pose.load(current);
  pose.setState('playing');
  pose.run(sample,1);
  assert.deepEqual(stamps,[1000,1001]);
  assert.deepEqual(requests,['http://localhost:8796/pose-heavy.task']);
  pose.close();
  pose.setState('finished');
  assert.deepEqual(closed,['GPU']);
  assert.equal(select.disabled,false);
  assert.doesNotMatch(status.textContent,/Activ/);
});

for (const [reason,config,warning] of [
  ['missing Heavy file',{http:404},/pose-heavy\.task.*npm run setup:heavy/],
  ['unavailable WebGL 2',{renderer:null},/WebGL 2/],
  ['software rendering',{renderer:'SwiftShader'},/WebGL 2/],
  ['GPU initialization failure',{create(delegate,api) { if (delegate==='GPU') throw Error('init'); return api; }},/nu a pornit/],
]) {
  test(reason+' falls back visibly to Lite CPU before analysis', async t => {
    const {pose,select,status,options,chooseHeavy} = fixture(t,config);
    chooseHeavy();
    await pose.load(current);
    assert.equal(select.value,'lite');
    assert.equal(select.disabled,true);
    assert.doesNotMatch(status.textContent,/Activ/);
    assert.equal(options.at(-1).baseOptions.delegate,'CPU');
    for (const phase of ['playing','paused','playing']) {
      pose.setState(phase);
      assert.match(status.textContent,/Lite CPU/);
      assert.match(status.textContent,warning);
      assert.equal(status.dataset.warn,'true');
    }
    pose.close();
    pose.setState('ready');
    assert.equal(status.dataset.warn,'false');
  });
}

test('a failed fallback never reports an active CPU model', async t => {
  const {pose,select,status,chooseHeavy} = fixture(t,{http:404,create() { throw Error('no Lite'); }});
  chooseHeavy();
  await assert.rejects(pose.load(current),/no Lite/);
  pose.close();
  pose.setState('stopped');
  assert.equal(select.disabled,false);
  assert.doesNotMatch(status.textContent,/Activ/);
  assert.match(status.textContent,/Lite CPU.*npm run setup/);
});

test('GPU context lost during initialization closes the stale model before CPU fallback', async t => {
  const {pose,gl,select,status,closed,chooseHeavy} = fixture(t,{create(delegate,api) {
    if (delegate === 'GPU') gl.isContextLost = () => true;
    return api;
  }});
  chooseHeavy();
  await pose.load(current);
  pose.setState('playing');
  assert.deepEqual(closed,['GPU']);
  assert.equal(select.value,'lite');
  assert.match(status.textContent,/Activ · Lite CPU.*WebGL/);
  pose.close();
});

test('late GPU initialization cannot replace another source or trigger a stale CPU retry', async t => {
  const {pose,options,closed,select,status,chooseHeavy} = fixture(t);
  chooseHeavy();
  await pose.load(() => false);
  assert.deepEqual(closed,['GPU']);
  assert.ok(!pose.model);
  t.mock.method(globalThis,'fetch',async () => new Response(null,{status:404}));
  await pose.load(() => false);
  assert.equal(options.length,1);
  assert.equal(select.value,'heavy');
  assert.equal(status.dataset.warn,'false');
});

async function checkLostGPU({pose,gl,select,status,options,closed}) {
  await pose.load(current);
  pose.setState('playing');
  gl.isContextLost = () => true;
  assert.throws(() => pose.run(sample,2),/WebGL/);
  pose.close();
  pose.setState('stopped');
  assert.deepEqual(closed,['GPU']);
  assert.equal(options.length,1);
  assert.equal(select.disabled,false);
  assert.equal(select.value,'lite');
  assert.match(status.textContent,/Repornește.*Lite CPU/);
  pose.setState('ready');
  pose.setState('loading');
  await pose.load(current);
  pose.setState('playing');
  assert.equal(options[1].baseOptions.delegate,'CPU');
  assertGroup(options[1]);
  assert.match(status.textContent,/Activ · Lite CPU.*4 persoane/);
  assert.doesNotMatch(status.textContent,/Prim-plan|1 persoană/);
  assert.equal(status.dataset.warn,'false');
  pose.close();
}

test('lost GPU interrupts the run and selects Lite for a fresh trial without mixing trackers', async t => {
  const state = fixture(t);
  state.chooseHeavy();
  await checkLostGPU(state);
});

test('loss of the single-person GPU tracker requires a fresh Lite trial with four poses', async t => {
  verified(t);
  await checkLostGPU(laptop(t));
});

test('failed Heavy inference and disposal still leave the selector usable', async t => {
  const {pose,select,status,chooseHeavy} = fixture(t,{create() {
    return {detectForVideo() { throw Error('GPU failed'); }, close() { throw Error('unavailable'); }};
  }});
  chooseHeavy();
  await pose.load(current);
  pose.setState('playing');
  assert.throws(() => pose.run(sample,1),/GPU failed/);
  pose.close();
  pose.setState('stopped');
  assert.equal(select.value,'lite');
  assert.equal(select.disabled,false);
  assert.match(status.textContent,/Heavy GPU.*Lite CPU/);
});

function laptop(t, config={}) {
  const state = fixture(t,{auto:true,renderer:'ANGLE (Intel, Intel Iris Xe Graphics)',...config});
  const blank = {}, created = [];
  document.createElement = tag => {
    created.push(tag);
    return {getContext(type,attributes) {
      if (type === '2d') return {canvas:blank};
      assert.equal(type,'webgl2');
      assert.equal(attributes.failIfMajorPerformanceCaveat,true);
      return state.canvas.getContext(type);
    }};
  };
  return {...state,blank,created};
}

function verified(t) {
  const hash = Buffer.from('64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b','hex');
  return t.mock.method(crypto.subtle,'digest',async (algorithm,input) => {
    assert.equal(algorithm,'SHA-256');
    assert.deepEqual(new Uint8Array(input),bytes);
    return Uint8Array.from(hash).buffer;
  });
}

test('the model selector distinguishes automatic laptop mode from both four-person choices', () => {
  const html = readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const selector = html.match(/<select id="poseMode"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(selector,/<option value="auto" selected>Automat · laptop<\/option>/);
  assert.match(selector,/<option value="lite">Lite CPU[^<]*4 persoane/);
  assert.match(selector,/<option value="heavy">Heavy GPU · grup[^<]*4 persoane/);
});

for (const host of ['localhost','127.0.0.1']) {
  test('automatic mode on '+host+' verifies Heavy for one person and warms up once before playback', async t => {
    const digest = verified(t);
    const frames = [];
    const href = 'http://'+host+':8796/';
    const {pose,select,status,requests,options,blank,created,stamps} = laptop(t,{href,create(delegate,api) {
      const detect = api.detectForVideo;
      api.detectForVideo = (frame,stamp) => { frames.push(frame); return detect(frame,stamp); };
      return api;
    }});
    assert.equal(select.value,'auto');
    assert.match(status.textContent,/Prim-plan · 1 persoană.*Pentru grup.*Heavy GPU · grup/);
    for (const phase of ['playing','paused','finished','ready','loading']) pose.setState(phase);
    assert.deepEqual(created,[]);
    assert.deepEqual(requests,[]);
    assert.match(status.textContent,/Pregătire · Automat · laptop/);
    await pose.load(current);
    assert.equal(digest.mock.callCount(),1);
    assert.deepEqual(requests,[href+'pose-heavy.task']);
    assert.equal(options.length,1);
    assert.equal(options[0].baseOptions.delegate,'GPU');
    assert.deepEqual(options[0].baseOptions.modelAssetBuffer,bytes);
    assert.equal(options[0].numPoses,1);
    assert.equal(options[0].minPoseDetectionConfidence,.32);
    assert.equal(options[0].minPosePresenceConfidence,.5);
    assert.equal(options[0].minTrackingConfidence,.5);
    assert.deepEqual(frames,[blank]);
    assert.ok(blank.width > 0 && blank.height > 0);
    assert.deepEqual(stamps,[0]);
    assert.equal(select.disabled,true);
    assert.doesNotMatch(status.textContent,/Activ/);
    pose.setState('playing');
    assert.match(status.textContent,/Activ · Heavy GPU.*Prim-plan · 1 persoană.*Pentru grup.*Heavy GPU · grup/);
    pose.run(sample,0);
    pose.setState('paused');
    assert.match(status.textContent,/Pauză · Heavy GPU.*1 persoană/);
    await pose.load(current);
    pose.run(sample,1);
    assert.deepEqual(stamps,[0,1,1000]);
    assert.deepEqual(frames,[blank,sample,sample]);
    assert.equal(requests.length,1);
    pose.close();
  });
}

for (const [device,href,agent] of [
  ['HTTPS even on loopback','https://localhost:8796/'],
  ['a remote HTTP host','http://localhost.example:8796/'],
  ['a LAN IP','http://192.168.1.1:8796/'],
  ['a phone on loopback',undefined,{userAgentData:{mobile:true}}],
  ['mobile Safari',undefined,{userAgent:'Mozilla/5.0 (iPhone) Mobile'}],
  ['an Android device',undefined,{userAgent:'Android 14'}],
  ['iPad desktop mode',undefined,{platform:'MacIntel',maxTouchPoints:5}],
]) {
  test(device+' defaults to Lite and never probes Heavy in automatic mode', async t => {
    if (agent) t.mock.getter(globalThis,'navigator',() => agent);
    const {pose,select,status,created,requests,options} = laptop(t,{href});
    assert.equal(select.value,'lite');
    select.value = 'auto';
    select.onchange();
    await pose.load(current);
    pose.setState('playing');
    assert.match(status.textContent,/Activ · Lite CPU/);
    assert.doesNotMatch(status.textContent,/Prim-plan|1 persoană/);
    assert.deepEqual(created,[]);
    assert.deepEqual(requests,[]);
    assert.equal(options[0].baseOptions.delegate,'CPU');
    assertGroup(options[0]);
    pose.close();
  });
}

test('explicit Lite on a laptop skips the GPU and still uses the original model and first timestamp', async t => {
  const {pose,select,created,requests,options,stamps} = laptop(t);
  select.value='lite';
  select.onchange();
  await pose.load(current);
  pose.run(sample,0);
  assert.deepEqual(created,[]);
  assert.deepEqual(requests,[]);
  assert.deepEqual(stamps,[0]);
  assert.deepEqual(options[0].baseOptions,{modelAssetPath:'http://localhost:8796/pose.task',delegate:'CPU'});
  assertGroup(options[0]);
  pose.close();
});

for (const renderer of [null,'SwiftShader','ANGLE (Microsoft Basic Render Driver)','Mesa llvmpipe',
  'Mesa softpipe','WARP','Software Rasterizer','unconfirmed','Intel (software)']) {
  test('automatic mode skips the Heavy request for '+renderer, async t => {
    const {pose,status,requests,options} = laptop(t,{renderer});
    await pose.load(current);
    pose.setState('playing');
    assert.deepEqual(requests,[]);
    assert.deepEqual(options.map(x=>x.baseOptions.delegate),['CPU']);
    assert.match(status.textContent,/Activ · Lite CPU.*WebGL 2/);
    pose.close();
  });
}

test('automatic mode does not request Heavy with a masked renderer or lost context', async t => {
  const {pose,gl,requests,options} = laptop(t);
  gl.getExtension = () => null;
  await pose.load(current);
  pose.close();
  gl.getExtension = () => ({UNMASKED_RENDERER_WEBGL:1});
  gl.isContextLost = () => true;
  await pose.load(current);
  pose.close();
  assert.deepEqual(requests,[]);
  assert.deepEqual(options.map(x=>x.baseOptions.delegate),['CPU','CPU']);
});

test('automatic mode skips Heavy if the browser cannot verify its digest', async t => {
  const {pose,requests,options,status} = laptop(t);
  t.mock.getter(globalThis,'crypto',() => undefined);
  await pose.load(current);
  pose.setState('playing');
  assert.deepEqual(requests,[]);
  assert.deepEqual(options.map(x=>x.baseOptions.delegate),['CPU']);
  assert.match(status.textContent,/Activ · Lite CPU.*SHA-256/);
  pose.close();
});

for (const [reason,http,detail] of [
  ['missing',404,/pose-heavy\.task/], ['unavailable',503,/disponibil/], ['corrupt',200,/SHA-256/],
]) {
  test('automatic mode starts Lite when the Heavy file is '+reason, async t => {
    const {pose,status,requests,options,stamps} = laptop(t,{http});
    await pose.load(current);
    pose.setState('playing');
    assert.equal(requests.length,1);
    assert.deepEqual(options.map(x=>x.baseOptions.delegate),['CPU']);
    assertGroup(options[0]);
    assert.deepEqual(stamps,[]);
    assert.match(status.textContent,/Activ · Lite CPU/);
    assert.match(status.textContent,detail);
    pose.close();
  });
}

test('explicit Heavy warms up for a group and keeps the first video stamp distinct', async t => {
  const {pose,chooseHeavy,stamps,options,status} = laptop(t);
  chooseHeavy();
  await pose.load(current);
  assert.deepEqual(stamps,[0]);
  assert.equal(options[0].baseOptions.delegate,'GPU');
  assertGroup(options[0]);
  pose.setState('playing');
  assert.match(status.textContent,/Activ · Heavy GPU.*4 persoane/);
  assert.doesNotMatch(status.textContent,/Prim-plan|1 persoană/);
  pose.run(sample,0);
  assert.deepEqual(stamps,[0,1]);
  pose.close();
});

for (const failure of ['inference','context loss']) {
  test('GPU warm-up '+failure+' closes Heavy and falls back before playback', async t => {
    verified(t);
    const {pose,gl,closed,status,options} = laptop(t,{create(delegate,api) {
      if (delegate === 'GPU') api.detectForVideo = () => {
        if (failure === 'inference') throw Error('warm-up');
        gl.isContextLost = () => true;
        return {landmarks:[]};
      };
      return api;
    }});
    await pose.load(current);
    assert.deepEqual(closed,['GPU']);
    assert.deepEqual(options.map(x=>x.baseOptions.delegate),['GPU','CPU']);
    assertGroup(options[1]);
    pose.setState('playing');
    assert.match(status.textContent,/Activ · Lite CPU.*4 persoane.*(Heavy|WebGL)/);
    assert.doesNotMatch(status.textContent,/Prim-plan|1 persoană/);
    assert.deepEqual(pose.run(sample,0),{landmarks:[],people:0,poses:[]});
    pose.close();
  });
}
