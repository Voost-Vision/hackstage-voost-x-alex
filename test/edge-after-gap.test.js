import test from 'node:test';
import assert from 'node:assert/strict';
import {makeCameraModel,poseResult} from '../vision.js';

const monitor = {width:512,height:512};
function shoulders(x,span,visibility=.95) {
  const points = [];
  points[11] = {x:(x-span/2)/512,y:.5,visibility};
  points[12] = {x:(x+span/2)/512,y:.5,visibility};
  return [points];
}
const central = shoulders(256,112), tiny = shoulders(480,24);
const uncertain = shoulders(460,72,.25);

function auto(t) {
  const gl = {
    getExtension:()=>({UNMASKED_RENDERER_WEBGL:1}),
    getParameter:()=>'Intel',isContextLost:()=>false,
  };
  globalThis.document = {createElement:()=>({getContext:type=>type==='2d' ? {canvas:{}} : gl})};
  globalThis.location = new URL('http://localhost/');
  t.after(()=>{delete globalThis.document; delete globalThis.location;});
  t.mock.method(globalThis,'fetch',async ()=>new Response(Uint8Array.of(1)));
  const hash = Buffer.from('64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b','hex');
  t.mock.method(crypto.subtle,'digest',async ()=>hash);

  return async function start() {
    const blanks = [];
    const model = await makeCameraModel(4,'auto',async ()=>({
      detectForVideo(frame,stamp) {
        if (frame.landmarks) {
          assert.equal(stamp,frame.ms);
          return {landmarks:frame.landmarks};
        }
        blanks.push(stamp);
        return {landmarks:central}; // Even a positive warm-up or retry must be ignored.
      },
      close(){},
    }));
    t.after(()=>model.close());
    function run(ms,landmarks) {
      const result = model.run({ms,landmarks},ms/1000,monitor);
      assert.deepEqual(result,poseResult(landmarks,monitor));
    }
    return {run,blanks};
  };
}

test('Auto retries after four seconds of missing or uncertain shoulders and three tiny edge poses',async t=>{
  const start = auto(t);
  const {run,blanks} = await start();
  run(100,central);
  for (let ms=200;ms<=4100;ms+=100) run(ms,ms%300 ? [] : uncertain);
  for (const ms of [4200,4300,4400]) run(ms,tiny);
  assert.deepEqual(blanks,[0]);
  run(4500,tiny);
  assert.deepEqual(blanks,[0,4499]);
  for (let ms=4600;ms<=14500;ms+=100) run(ms,tiny);
  assert.deepEqual(blanks,[0,...Array.from({length:11},(_,i)=>4499+1000*i)]);
});

test('missing or ineligible frames reset the streak even after a long gap',async t=>{
  const start = auto(t);
  const {run,blanks} = await start();
  run(100,central);
  for (let ms=200;ms<=4100;ms+=100) run(ms,[]);
  const sequence = [
    tiny,tiny,[],tiny,tiny,uncertain,tiny,tiny,shoulders(480,46),tiny,tiny,tiny,
  ];
  sequence.forEach((landmarks,i)=>run(4200+i*100,landmarks));
  assert.deepEqual(blanks,[0]);
  run(5400,[]);
  assert.deepEqual(blanks,[0,5399]);
});

test('a different Auto run, warm-up and weak central shoulders cannot prime an edge-only run',async t=>{
  const start = auto(t);
  const first = await start();
  first.run(100,central);
  const {run,blanks} = await start();
  run(100,shoulders(256,112,.25));
  run(200,[]);
  for (let ms=300;ms<=1800;ms+=100) run(ms,tiny);
  assert.deepEqual(blanks,[0]);
});
