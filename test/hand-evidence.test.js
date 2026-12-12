import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector, fromLandmarks} from '../detector.js';
import {handEvidence} from '../hand-evidence.js';

// Frontal, unmirrored camera. The participant's left shoulder is on screen right.
function sample(width=640,height=480,reach=32) {
  const pose=[], hands=[];
  const point=(x,y,visibility=.95)=>({x:x/width,y:y/height,visibility,presence:.95});
  for (const side of [0,1]) {
    const sign=side ? -1 : 1;
    pose[11+side]=point(230+sign*65,320);
    pose[13+side]=point(230+sign*46,270);
    pose[15+side]=point(230-sign*reach,190,.48);
    const landmarks=[point(230-sign*(reach+3),188)];
    for (let finger=-2;finger<=2;finger++) for (let joint=0;joint<4;joint++) {
      const length=16+joint*6-Math.abs(finger)*2;
      landmarks.push(point(230-sign*(reach+length+finger*4),188-length+finger*4));
    }
    hands.push({landmarks,handedness:side ? 'Left' : 'Right',score:.94});
  }
  return {pose,hands,read:()=>handEvidence([pose],hands,width,height)};
}

test('same-frame wrists corroborate a covered face X without moving the Pose joints',()=>{
  for (const [w,h] of [[640,480],[480,800]]) {
    const {pose,hands,read}=sample(w,h);
    hands.reverse();
    const original=structuredClone({pose,hands});
    assert.deepEqual(fromLandmarks([pose],w,h),[]);
    const poses=read();
    assert.equal(poses.length,1);
    assert.deepEqual(poses[0].arms,[13,14,15,16].map(i=>[pose[i].x*w,pose[i].y*h]));
    assert.deepEqual({pose,hands},original);
    const detector=new Detector();
    const events=Array.from({length:16},(_,i)=>detector.observe(poses,i/10)).flatMap(r=>r.events);
    assert.deepEqual(events.map(e=>[e.time,e.level]),[[1.2,'head']]);
  }
});

test('requires two distinct reliable sides and two measurable Pose wrists',()=>{
  for (const edit of [
    (p,h)=>{h[1].score=.53;},
    (p,h)=>{h[0].score=NaN;},
    (p,h)=>{h[0].handedness=h[1].handedness;},
    (p,h)=>{[h[1].handedness,h[0].handedness]=['Right','Left'];},
    (p,h)=>{h.pop();},
    (p,h)=>{h[1].landmarks.pop();},
    (p,h)=>{delete h[0].landmarks[4];},
    (p,h)=>{h[0].landmarks[9].x=NaN;},
    (p,h)=>{h[0].landmarks[0].x+=.05;},
    p=>{p[16].visibility=.02;},
    p=>{p[15].presence=.01;},
    p=>{p[16]=null;},
    p=>{p[13].visibility=.3;},
    p=>{p[12].presence=.42;},
  ]) {
    const {pose,hands,read}=sample();
    edit(pose,hands);
    assert.deepEqual(read(),[],String(edit));
  }
});

test('a nearby root cannot redeem a detached, collapsed or backwards palm',()=>{
  for (const factor of [-1,0,4]) {
    const {hands,read}=sample();
    const [root,...points]=hands[0].landmarks;
    for (const p of points) {
      p.x=root.x+factor*(p.x-root.x);
      p.y=root.y+factor*(p.y-root.y);
    }
    assert.deepEqual(read(),[],String(factor));
  }
  const {pose,hands,read}=sample();
  pose[15].x=pose[16].x=.36;
  hands[0].landmarks[0].x=hands[1].landmarks[0].x=.36;
  assert.deepEqual(read(),[],'one wrist claimed by both hands');
});

test('never assigns hands across people or duplicates a usable Pose',()=>{
  const {pose,hands,read}=sample();
  const partial=[];
  partial[16]=pose[16];
  for (const poses of [[],[pose,partial],[partial,pose],[pose,structuredClone(pose)]]) {
    assert.deepEqual(handEvidence(poses,hands,640,480),[]);
  }
  pose[15].visibility=.95;
  assert.equal(read().length,1,'one uncertain wrist');
  pose[16].visibility=.95;
  assert.deepEqual(read(),[],'ordinary Pose already available');
});

test('V, applause and chest crossing do not trigger, even with both hands',()=>{
  for (const [label,reach,drop] of [['V',-72,0],['applause',7,0],['chest',32,125]]) {
    const {pose,hands,read}=sample(640,480,reach);
    for (const p of [...pose.slice(13),...hands.flatMap(h=>h.landmarks)]) p.y+=drop/480;
    const poses=read(), detector=new Detector();
    assert.equal(poses.length,1,label);
    for (let i=0;i<20;i++) {
      const result=detector.observe(poses,i/10);
      assert.equal(result.active.length,0,label);
      assert.equal(result.event,false,label);
    }
  }
});

test('a plausible palm centre cannot hide an incoherent knuckle span',()=>{
  const {hands,read}=sample();
  hands[0].landmarks[5].x+=.14;
  hands[0].landmarks[17].x-=.14;
  assert.deepEqual(read(),[]);
});

test('wider hand landmarks alone cannot turn touching forearms into an X',()=>{
  const {pose}=sample(640,480,7);
  const {hands}=sample(640,480,22);
  const poses=handEvidence([pose],hands,640,480);
  assert.equal(poses.length,1);
  assert.equal(new Detector().observe(poses,0).active.length,0);
  // A contradictory pair of visible Pose fingertips still vetoes the arm.
  pose[17]=pose[19]={...pose[16],visibility:.96};
  assert.deepEqual(handEvidence([pose],hands,640,480),[]);
});
