import test from 'node:test';
import assert from 'node:assert/strict';
import {pairedArms,CrossReview} from '../cross-review.js';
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
