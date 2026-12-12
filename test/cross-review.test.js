import test from 'node:test';
import assert from 'node:assert/strict';
import {pairedArms,CrossReview,ReviewEpisodes} from '../cross-review.js';
import {Detector,fromLandmarks} from '../detector.js';

function frame() {
  const pose=[], hands=[];
  const point=(x,y)=>({x:x/640,y:y/480,visibility:.99,presence:1});
  pose[0]=point(320,190);
  for (const i of [0,1]) {
    const side=i ? -1 : 1;
    pose[11+i]=point(320+side*90,300);
    pose[13+i]=point(320+side*90,280);
    const x=320-side*50;
    pose[15+i]=point(x,140);
    const landmarks=[point(x,140)];
    for (let k=-2;k<=2;k++) for (let j=0;j<4;j++) {
      landmarks.push(point(x-side*(24+j*4+k*3),140-24-j*4+k*3));
    }
    hands.push({landmarks,handedness:i?'Right':'Left',score:.94});
  }
  // The elbow remains visible but the second wrist is misplaced.
  pose[16]=point(207,200);
  return {poses:[pose],hands};
}

function collect(f,primary=false) {
  const observer=new CrossReview(), hits=[];
  for(let i=0;i<32;i++) {
    const hit=observer.observe(f.poses,f.hands,640,480,i/10,primary);
    if(hit) hits.push({i,hit});
  }
  return hits;
}

test('a same-frame pair can provide one review card but cannot promote a missing automatic signal',()=>{
  const f=frame(), original=structuredClone(f);
  const detector=new Detector();
  for (let i=0;i<32;i++) assert.equal(detector.observe(fromLandmarks(f.poses,640,480),i/10).event,false);
  const hits=collect(f);
  assert.equal(hits.length,1);
  assert.equal(hits[0].i,12);
  assert.equal(hits[0].hit.ambiguous,true,'a contradictory wrist must be disclosed');
  assert.deepEqual(f,original);
  assert.deepEqual(collect(f,true),[]);
  f.hands.reverse();
  assert.deepEqual(collect(f),hits);
});

test('a competing partial arm marks the review as uncertain, two competing bodies veto it',()=>{
  const f=frame(),other=[];
  other[15]=f.poses[0][15];
  f.poses.push(other);
  assert.equal(collect(f)[0].hit.ambiguous,true);
  f.poses.push(structuredClone(f.poses[0]));
  assert.deepEqual(collect(f),[]);
});

test('no review for one hand, identical sides, collapsed wrists, chest, low support or implausible axes',()=>{
  for(const mutate of [
    ({hands})=>hands.pop(),
    ({hands})=>hands[0].handedness=hands[1].handedness,
    ({hands})=>hands[0].score=NaN,
    ({hands})=>hands[1].landmarks=structuredClone(hands[0].landmarks),
    ({hands})=>hands[0].landmarks[9].x=NaN,
    ({hands})=>hands[0].landmarks.slice(1).forEach(p=>{p.y+=.21}),
    ({poses:[p]})=>{p[11].y=p[12].y=.3},
    ({poses:[p]})=>{p[13].visibility=0},
    ({poses:[p]})=>{p[15].visibility=p[16].visibility=.1},
    ({poses:[p]})=>{p[0].y=.01},
  ]) {
    const f=frame();
    mutate(f);
    assert.deepEqual(collect(f),[],String(mutate));
  }
  assert.equal(pairedArms([],[],0,0),null);
});

test('an invisible elbow pauses the clock but a competing pose clears it',()=>{
  const {poses,hands}=frame();
  for (const conflict of [false,true]) {
    const observer=new CrossReview(), hits=[];
    for (let i=0;i<=24;i++) {
      const current=i===6 ? (conflict?[poses[0],structuredClone(poses[0])]:[]) : poses;
      if (observer.observe(current,hands,640,480,i/10)) hits.push(i);
    }
    assert.deepEqual(hits,conflict?[19]:[14]);
  }
});

test('stationary hands cannot transfer time between distinct shoulders',()=>{
  const a=frame(), b=frame(), observer=new CrossReview(), hits=[];
  for (const [f,shift] of [[a,-38],[b,38]]) {
    for(const k of [0,11,12]) f.poses[0][k].x+=shift/640;
    assert.ok(pairedArms(f.poses,f.hands,640,480));
  }
  for(let i=0;i<23;i++){
    const {poses,hands}=i<7?a:b;
    if (observer.observe(poses,hands,640,480,i/10)) hits.push(i);
  }
  assert.deepEqual(hits,[19]);
});

test('a later hand confirmation does not duplicate a continuous sleeve review or vice versa',()=>{
  const {poses,hands}=frame();
  const {points}=pairedArms(poses,hands,640,480);
  for (const delay of [0,1500]) {
    const gate=new ReviewEpisodes(), shown=[];
    for (let t=0;t<=3700;t+=100) {
      if(gate.observe(t,points,t===1200))shown.push(t);
      if(t>=delay && gate.observe(t,points,t===delay+1200))shown.push(t);
    }
    assert.deepEqual(shown,[1200]);
    assert.ok(gate.observe(3800,points.map(([x,y])=>[x+200,y]),true));
    assert.ok(gate.observe(5100,points,true));
    gate.reset();
    assert.ok(gate.observe(1200,points,true));
  }
});

test('a later automatic signal supersedes only the matching review and prevents reappearance',()=>{
  const {poses,hands}=frame();
  const {points}=pairedArms(poses,hands,640,480);
  const gate=new ReviewEpisodes();
  let removed=0;
  const early=gate.observe(1200,points,true);
  early.card={remove(){removed++}};
  gate.observe(1250,points.map(([x,y])=>[x+200,y]),false,true);
  assert.equal(removed,0);
  gate.observe(1300,points,false,true);
  assert.equal(removed,1);
  for(let t=1400;t<=3600;t+=100){
    if (t!==1600) gate.observe(t,points,false,true);
    assert.equal(gate.observe(t,points,t===2800),false);
  }
  assert.equal(removed,1);
  assert.ok(gate.observe(5400,points,true));
});

test('sustained hand evidence works at slower stable frame rates without counting long interruptions',()=>{
  const {poses,hands}=frame();
  for (const step of [.26,.3,.4,.46]) {
    const observer=new CrossReview(), hits=[];
    for (let i=0;i<15;i++) {
      const hit=observer.observe(poses,hands,640,480,i*step);
      if (hit) hits.push(hit.held);
    }
    assert.equal(hits.length,step>.45?0:1);
    if (hits.length) assert.ok(hits[0]>=1.2-1e-9);
  }
});

test('lost hands and source changes cannot contribute unseen time',()=>{
  const {poses,hands}=frame();
  for (const gap of ['missing','reset','delay']) {
    const recorder=new CrossReview();
    for(let i=0;i<15;i++){
      if(i===7 && gap==='reset')recorder.reset();
      const t=i/10+(gap==='delay' && i>=7 ? 1 : 0);
      assert.equal(recorder.observe(poses,i===7 && gap==='missing'?[]:hands,640,480,t),null);
    }
  }
});
