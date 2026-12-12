import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector} from '../detector.js';
import {PoseControl} from '../vision.js';

const monitor = {width:512,height:512};
function body(x,span,y=300) {
  const points = [];
  for (const side of [0,1]) {
    const sign = side ? 1 : -1;
    const point = (dx,dy) => ({x:(x+sign*dx*span)/512,y:(y+dy*span)/512,visibility:.99});
    points[11+side] = point(.5,0);
    points[13+side] = point(.36,-.9);
    points[15+side] = point(-.24,-1.45);
  }
  return [points];
}
const foreground = body(256,112), edge = body(40,24);

async function fixture(t,variant='auto') {
  const calls = [], blank = {}, gl = {
    getExtension:()=>({UNMASKED_RENDERER_WEBGL:1}),getParameter:()=>'Intel',isContextLost:()=>false,
  };
  const ctx = {canvas:blank,fillRect:t.mock.fn(),setTransform(){},drawImage(){}};
  globalThis.document = {createElement:()=>({getContext:type=>type==='2d' ? ctx : gl})};
  globalThis.location = new URL('http://localhost/');
  t.after(()=>{delete globalThis.document; delete globalThis.location;});
  t.mock.method(globalThis,'fetch',async ()=>new Response(Uint8Array.of(1)));
  const hash = variant==='full' ? '4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad'
    : '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b';
  t.mock.method(crypto.subtle,'digest',async ()=>Uint8Array.from(Buffer.from(hash,'hex')).buffer);
  const api = {
    read:()=>api.landmarks,
    detectForVideo(input,stamp) {
      calls.push({input,stamp});
      return {landmarks:api.read(input,stamp)};
    },
    close:t.mock.fn(),
  };
  const select = {options:[{value:'auto'}]};
  const pose = new PoseControl(select,{dataset:{}},async ()=>api);
  select.value = variant;
  await pose.load(()=>true);
  t.after(()=>pose.close());
  function run(ms,landmarks) {
    api.landmarks = landmarks;
    return pose.run({width:2048,height:2048,ms},ms/1000,monitor);
  }
  return {api,pose,run,calls,blank,ctx,gl};
}

test('Auto releases a stuck VIDEO track between real frames without advancing the X',async t=>{
  const {api,run,calls,blank,ctx} = await fixture(t);
  let stuck = false;
  api.read = input => {
    if (input===blank) {
      stuck = false;
      return [[],[]]; // Never a real observation.
    }
    if (input.ms===200) stuck = true;
    return stuck ? edge : foreground;
  };
  const detector = new Detector(), events = [];
  for (let ms=100;ms<=1800;ms+=100) {
    const result = run(ms);
    assert.equal(result.people,1);
    assert.equal(result.landmarks,ms>=200 && ms<=400 ? edge : foreground);
    events.push(...detector.observe(result.poses,ms/1000).events);
  }
  assert.deepEqual(calls.filter(c=>c.input===blank).map(c=>c.stamp),[0,499]);
  assert.deepEqual(ctx.fillRect.mock.calls[0].arguments,[0,0,256,256]);
  const real = calls.filter(c=>c.input!==blank);
  assert.deepEqual(real.map(c=>[c.input.ms,c.stamp]),Array.from({length:18},(_,i)=>[(i+1)*100,(i+1)*100]));
  assert.deepEqual(events.map(e=>e.time),[1.7]);
});

test('a free millisecond is required and a persistent edge track retries at most once a second',async t=>{
  const {run,calls,blank} = await fixture(t);
  run(0,foreground);
  const times = [90,170,260,261,262,320,380,450,520,700,980,1319,1320,1325];
  for (const ms of times) assert.equal(run(ms,edge).landmarks,edge);
  assert.deepEqual(calls.map(c=>c.stamp),[0,1,90,170,260,261,262,319,320,380,450,520,700,980,1319,1320,1324,1325]);
  assert.deepEqual(calls.filter(c=>c.input===blank).map(c=>c.stamp),[0,319,1324]);
  // The slot immediately before 1320 was already used. Retry at the next gap.
  assert.equal(calls.at(-1).input.ms,1325);
});

test('repeated sample times do not manufacture a streak or shift the next real stamp',async t=>{
  const {run,calls} = await fixture(t);
  run(0,foreground);
  for (const ms of [100,100,100,200,300,400]) run(ms,edge);
  assert.deepEqual(calls.map(c=>c.stamp),[0,1,100,101,102,200,300,399,400]);
});

test('only consecutive tiny edge poses replacing a framed body trigger a search',async t=>{
  const {run,calls} = await fixture(t);
  const centred = body(256,20), limit = body(40,46);
  const sequence = [
    edge,edge,edge,edge, // no previous foreground
    foreground,edge,edge,foreground,edge,edge,[],edge,
    foreground,centred,centred,centred,centred,
    foreground,limit,limit,limit,limit,
    foreground,edge,edge,[[]],edge,foreground,
  ];
  sequence.forEach((landmarks,i)=>run(i*100,landmarks));
  assert.equal(calls.length,sequence.length+1);
});

for (const variant of ['lite','heavy','full']) {
  test(variant+' keeps its original inference schedule even after a tiny edge track',async t=>{
    const {run,calls,pose} = await fixture(t,variant);
    assert.equal(pose.model.variant,variant);
    run(100,foreground);
    for (let ms=200;ms<=700;ms+=100) run(ms,edge);
    assert.deepEqual(calls.map(c=>c.stamp),[...(variant==='lite' ? [] : [0]),100,200,300,400,500,600,700]);
  });
}

for (const failure of ['inference','WebGL']) {
  test('Auto propagates '+failure+' failure on the auxiliary call and selects Lite for restart',async t=>{
    const {run,pose,api,calls,blank,gl} = await fixture(t);
    run(100,foreground);
    for (const ms of [200,300,400]) run(ms,edge);
    api.read = input => {
      assert.equal(input,blank);
      if (failure==='inference') throw Error(failure);
      gl.isContextLost = ()=>true;
      return [];
    };
    assert.throws(()=>run(500,foreground),new RegExp(failure));
    assert.equal(calls.at(-1).input,blank);
    assert.equal(pose.select.value,'lite');
    assert.match(pose.warning,/Heavy GPU.*Lite CPU/);
    pose.close();
    assert.equal(api.close.mock.callCount(),1);
    assert.equal(blank.width,0);
    assert.equal(blank.height,0);
  });
}
