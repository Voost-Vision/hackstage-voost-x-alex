import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector,foregroundPoses,fromLandmarks} from '../detector.js';
import {CrossReview,ReviewEpisodes} from '../cross-review.js';

const width=960, height=600, monitor={width,height};
const point=(x,y,visibility=.98)=>({x:x/width,y:y/height,visibility});

function sample(x=300,visibility=.30,open=false) {
  const pose=[];
  if (open) pose[0]=point(x,295);
  const hands=[1,-1].map((sign,i)=>{
    pose[11+i]=point(x+sign*100,400);
    pose[13+i]=point(x+sign*84,330,visibility);
    const wrist=x-sign*(open ? 52 : 24);
    if (open) pose[15+i]=point(wrist,230);
    else {
      pose[15+i]=point(x-sign*4,230,.12);
      pose[17+i]=point(x-sign*29,198,.07);
      pose[19+i]=point(x-sign*38,196,.07);
      pose[21+i]=point(x-sign*35,206,.07);
    }
    const landmarks=Array.from({length:21},(_,j)=>{
      const reach=j ? 28+(open ? 6 : -5)*((j-1)%4) : 0;
      return point(wrist-sign*reach,230-reach);
    });
    return {handedness:i ? 'Right' : 'Left',score:.98,landmarks};
  });
  return {pose,hands};
}

function detect(detector,pose,ms) {
  const poses=fromLandmarks([pose],width,height);
  return detector.observe(foregroundPoses(poses,[pose],width,height),ms/1000);
}

for (const hintFirst of [true,false]) {
  test(hintFirst ? 'semnalarea la 1,8 s înlocuiește indiciul din umeri de la 1,2 s'
    : 'semnalarea la 1,2 s suprimă indiciul din umeri de la 1,8 s',()=>{
    const detector=new Detector(), gate=new ReviewEpisodes(), worker=new CrossReview();
    const alerts=[], hits=[], cards=[];
    let removed=0;
    for (let ms=0;ms<=1800;ms+=100) {
      const {pose,hands}=sample();
      if (hintFirst && ms<600) pose.length=13; // Only the shoulders are visible.
      const result=detect(detector,pose,ms);
      const frame=gate.frame(ms,[pose],monitor,result);
      alerts.push(...frame.events.map(e=>e.time));
      if (!hintFirst && ms<600) continue;
      const hit=worker.observe([pose],hands,width,height,ms/1000,false,true);
      if (hit) {
        assert.ok(hit.fromHandsOnly);
        hits.push(ms);
      }
      const hint=frame.review(worker.activePoints,!!hit);
      if (hint) {
        cards.push(ms);
        hint.card={remove(){removed++}};
      }
      assert.equal(removed,Number(hintFirst && ms===1800));
    }
    assert.deepEqual(alerts,hintFirst ? [1.8] : [1.2]);
    assert.deepEqual(hits,hintFirst ? [1200] : [1800]);
    assert.deepEqual(cards,hintFirst ? [1200] : []);
  });
}

const pixels=(pose,...joints)=>joints.map(i=>[pose[i].x*width,pose[i].y*height]);
const clue=pose=>({shoulders:pixels(pose,11,12),wrists:pixels(pose,15,16)});

test('indiciul capturat la 1,2 s nu reapare dacă ajunge după semnalarea de la 1,8 s',()=>{
  const detector=new Detector(), gate=new ReviewEpisodes();
  let pending;
  for (let ms=600;ms<=1800;ms+=100) {
    const {pose}=sample();
    const frame=gate.frame(ms,[pose],monitor,detect(detector,pose,ms));
    if (ms===1200) pending=()=>frame.review(clue(pose),true);
    if (ms===1800) assert.equal(frame.events.length,1);
  }
  assert.equal(pending(),false);
});

test('numai potrivirea exactă a ambelor coate la un singur participant leagă alerta de umeri',()=>{
  for (const kind of ['unique','ambiguous','offset','weak']) {
    const gate=new ReviewEpisodes(), a=sample().pose, b=sample(660).pose;
    // The elbow midpoint is close enough to steal the shoulder track by proximity.
    a[13].y=a[14].y=350/height;
    const points=pixels(a,13,14,15,16);
    b[13]={...a[13],visibility:.98};
    if (kind==='ambiguous') b[14]={...a[14],visibility:.98};
    if (kind==='offset') points[1][0]+=1e-7;
    if (kind==='weak') a[14].presence=.29;
    const first=gate.frame(1200,[a,b],monitor,{events:[],active:[]});
    const removed=[];
    for (const pose of [a,b]) {
      const hint=first.review(clue(pose),true);
      hint.card={remove(){removed.push(pose===a ? 'a' : 'b')}};
    }
    const next=gate.frame(1800,[b,a],monitor,{events:[{points}],active:[]});
    assert.equal(next.events.length,1);
    assert.deepEqual(removed,kind==='unique' ? ['a'] : [],kind);
  }
});

test('un X activ rămâne același când se schimbă vizibilitatea și pumnul se deschide',()=>{
  const detector=new Detector(), gate=new ReviewEpisodes(), worker=new CrossReview();
  const alerts=[], hits=[];
  for (let ms=0;ms<=4000;ms+=100) {
    // Only result.active maintains the episode for over 850 ms after the alert.
    const open=ms>=2600;
    const {pose,hands}=sample(300,open || ms<1000 ? .98 : .44,open);
    const result=detect(detector,pose,ms);
    assert.equal(result.active.length,1);
    const frame=gate.frame(ms,[pose],monitor,result);
    alerts.push(...frame.events.map(e=>e.time));
    if (!open) continue;
    const hit=worker.observe([pose],hands,width,height,ms/1000,false,true);
    if (hit) {
      assert.ok(hit.points);
      hits.push(ms);
    }
    assert.equal(frame.review(worker.activePoints,!!hit),false);
  }
  assert.deepEqual(alerts,[1.2]);
  assert.deepEqual(hits,[3800]);
});

test('fără rezultat activ, coatele incerte nu întrerup repausul de 850 ms',()=>{
  const {pose}=sample();
  const points=pixels(pose,13,14,15,16);
  pose[15].visibility=pose[16].visibility=.98;
  for (const elapsed of [849,850]) {
    const gate=new ReviewEpisodes();
    gate.frame(1200,[pose],monitor,{events:[{points}],active:[]});
    const quiet={events:[],active:[]};
    for (let ms=1300;ms<=2100;ms+=100) gate.frame(ms,[pose],monitor,quiet);
    const frame=gate.frame(1300+elapsed,[pose],monitor,quiet);
    assert.equal(!!frame.review(clue(pose),true),elapsed===850);
  }
});
