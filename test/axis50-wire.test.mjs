import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector,duoAxis,enableSensitiveCamera,foregroundPoses,fromLandmarks,pairPoses} from '../detector.js';
import {features,score} from '../geometry.js';
import {threshold,weights} from '../classifier.js';

const w=1600, h=800;
// Synthetic monitor pixels. A 160 × 120 shoulder offset gives a span of
// 200 px and a tilt outside the ordinary shoulder projection.
function leaning(cx,changes={},q=.50) {
  const pose=Array(33).fill(null);
  const joints={
    0:[72,310],2:[54,293],5:[90,293],
    11:[-138,340],12:[22,460],13:[-123,391],14:[230,382],
    15:[144,234],16:[-16,222],...changes,
  };
  for (const [i,p] of Object.entries(joints)) {
    if (p) pose[i]={x:(cx+p[0])/w,y:p[1]/h,visibility:q,presence:q};
  }
  return pose;
}
const pixels=p=>[13,14,15,16].map(i=>[p[i].x*w,p[i].y*h]);
const fists={
  2:null,5:null,0:[96,302],
  13:[-120,437],14:[242,425],15:[74,286],16:[60,286],
  17:[108,250],19:[122,254],21:[107,259],
  18:[20,248],20:[11,256],22:[26,258],
};
const above={13:[-97,292],14:[206,297],15:[158,115],16:[-29,112]};

function read(raw,route,live=true) {
  const restore=live && enableSensitiveCamera();
  try {
    const poses=fromLandmarks(raw,w,h);
    return route(poses,raw,w,h);
  } finally { if (restore) restore(); }
}

test('X lateral în prim-plan cu umerii foarte înclinați, o singură semnalare după 1,2 s',()=>{
  const detector=new Detector(), raw=[leaning(800)], events=[];
  for (let i=0;i<20;i++) {
    const frame=read(raw,foregroundPoses);
    const result=detector.observe(frame,i/10);
    assert.deepEqual(result.active.map(a=>a.points),[pixels(raw[0])]);
    assert.equal(features(frame[0]),null);
    events.push(...result.events);
  }
  assert.deepEqual(events.map(e=>[e.time,e.level]),[[1.2,'head']]);
});

test('X-ul deja acceptat își păstrează postura când vecinul necesită verificarea laterală',()=>{
  const front=leaning(400,{
    11:[-28,400],12:[172,400],13:[-30,370],14:[174,370],15:[134,218],16:[10,218],
  },.95);
  assert.ok(duoAxis([front],w,h));
  const raw=[front,leaning(1200,fists)];
  const restore=enableSensitiveCamera();
  try {
    const solo=fromLandmarks([front],w,h);
    assert.equal(foregroundPoses(solo,[front],w,h),solo);
    const poses=fromLandmarks(raw,w,h);
    const frame=pairPoses(poses,raw,w,h);
    assert.equal(frame[0],poses[0]);
    assert.deepEqual(frame[1].arms,pixels(raw[1]));
    assert.equal(frame[1].multiple,true);
  } finally { restore(); }
});

test('Duo păstrează ambele X-uri la 0,50 după revenirea la profilul clasic',()=>{
  const raw=[leaning(400,fists),leaning(1200,above)], original=structuredClone(raw);
  const value=score(duoAxis([raw[0]],w,h).vector,weights);
  assert.ok(value>=.50 && value<threshold);
  const detector=new Detector(), events=[];
  for (let i=0;i<20;i++) {
    const frame=read(raw,pairPoses);
    const result=detector.observe(frame,i/10);
    assert.deepEqual(result.active.map(a=>a.points),raw.map(pixels));
    assert.deepEqual(result.active.map(a=>a.level),['head','above']);
    events.push(...result.events);
  }
  assert.deepEqual(events.map(e=>[e.time,e.points]),raw.map(p=>[1.2,pixels(p)]));
  assert.deepEqual(raw,original);
});

test('scorul redus cere șase observații distincte și nu se transferă altui cadru',()=>{
  for (const route of [foregroundPoses,pairPoses]) {
    const raw=[leaning(400,fists)];
    if (route===pairPoses) raw.push(leaning(1200,{14:null}));
    const detector=new Detector();
    detector.observe([],-.3);
    for (const t of [0,.3,.6,.9,1.2,1.2]) {
      const result=detector.observe(read(raw,route),t);
      assert.equal(result.active[0].held,t);
      assert.equal(result.event,false);
    }
    const frame=read(raw,route);
    assert.equal(detector.observe(frame,1.5).event,true);
    assert.throws(()=>{frame[0].arms[0][0]=42;},TypeError);
    const {vector}=duoAxis([raw[0]],w,h);
    for (const copy of [frame.slice(),structuredClone(frame),[{...frame[0],candidate:true,vector}]]) {
      assert.deepEqual(new Detector().observe(copy,0).active,[]);
    }
  }
});

test('profilul clasic, un scor sub 0,50 sau o articulație slabă opresc recuperarea',()=>{
  for (const route of [foregroundPoses,pairPoses]) {
    const raw=p=>route===pairPoses ? [p,leaning(1200,{13:null})] : [p];
    for (const q of [.50,.95]) {
      const input=raw(leaning(400,{},q));
      const detector=new Detector();
      for (let i=0;i<16;i++) {
        const result=detector.observe(read(input,route,false),i/10);
        assert.deepEqual(result.active,[]);
        assert.equal(result.event,false);
      }
    }
    const low=leaning(400,{...fists,0:[97,302]});
    assert.deepEqual(new Detector().observe(read(raw(low),route),0).active,[]);
    for (let i=11;i<=16;i++) for (const field of ['visibility','presence']) {
      const weak=leaning(400,fists);
      weak[i][field]=.499;
      assert.deepEqual(new Detector().observe(read(raw(weak),route),0).active,[]);
      assert.equal(weak[i][field],.499);
    }
  }
});

test('atingerea, V-ul și telefonul nu sunt promovate în prim-plan sau lângă un X',()=>{
  for (const shape of [
    {...fists,15:[67,290],16:[67,290]},
    {...fists,15:[67,290],16:[32,263]},
    {...fists,15:[15,261],16:[119,261]},
    {13:[-112,299],14:[219,423],15:[141,299],16:[-15,198]},
  ]) {
    const p=leaning(400,shape), other=leaning(1200);
    assert.deepEqual(new Detector().observe(read([p],foregroundPoses),0).active,[]);
    const result=new Detector().observe(read([p,other],pairPoses),0);
    assert.deepEqual(result.active.map(a=>a.points),[pixels(other)]);
  }
});

test('un vecin care revendică brațul întrerupe măsurarea, indiferent de sector',()=>{
  const a=leaning(400), b=leaning(1200,fists);
  const intruder=leaning(1200,{14:null});
  intruder[15]={...a[16],visibility:.20};
  for (const raw of [[a,intruder],[intruder,a]]) {
    const detector=new Detector();
    for (let i=0;i<10;i++) detector.observe(read([a,b],pairPoses),i/10);
    assert.deepEqual(detector.observe(read(raw,pairPoses),1).active,[]);
    assert.equal(detector.observe(read([a,b],pairPoses),1.1).active[0].held,0);
  }
});
