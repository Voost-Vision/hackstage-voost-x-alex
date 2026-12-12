import test from 'node:test';
import assert from 'node:assert/strict';
import {PoseControl} from '../vision.js';

const current = () => true;
const sample = {width:640,height:360};
const bytes = Uint8Array.of(12,34,56);

function fixture(t, {http=200, renderer='Synthetic GPU', create}={}) {
  const requests = [], options = [], stamps = [], closed = [];
  const gl = {
    getExtension:() => ({UNMASKED_RENDERER_WEBGL:1}),
    getParameter:() => renderer, isContextLost:() => false,
  };
  const canvas = {getContext:type => type==='webgl2' && renderer ? gl : null};
  globalThis.location = {href:'http://localhost:8796/'};
  globalThis.document = {createElement:() => canvas};
  t.after(() => { delete globalThis.location; delete globalThis.document; });
  t.mock.method(globalThis,'fetch',async url => {
    requests.push(url.href);
    return new Response(bytes,{status:http});
  });
  const select = {value:'heavy'}, status = {dataset:{}};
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

test('lost GPU interrupts the run and selects Lite for a fresh trial without mixing trackers', async t => {
  const {pose,gl,select,status,options,closed,chooseHeavy} = fixture(t);
  chooseHeavy();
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
  assert.match(status.textContent,/Activ · Lite CPU/);
  assert.equal(status.dataset.warn,'false');
  pose.close();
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
