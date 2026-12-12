import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector, enableSensitiveCamera, fistAxis, foregroundPoses} from '../detector.js';
import {poseResult} from '../vision.js';
import {features,score} from '../geometry.js';
import {weights,threshold} from '../classifier.js';

const monitor={width:640,height:480};
function crossed(confidence=1,lift=30) {
  const pose=[];
  const joints=[[200,300],[300,300],[210,275],[290,275],[266,275-lift],[234,275-lift]];
  joints.forEach(([x,y],i)=>{
    pose[11+i]={x:x/640,y:y/480,visibility:confidence,presence:confidence};
  });
  return pose;
}

function camera(landmarks,foreground=false) {
  const restore=enableSensitiveCamera();
  try {
    const {poses}=poseResult(landmarks,monitor);
    return foreground ? foregroundPoses(poses,landmarks,640,480) : poses;
  } finally { restore(); }
}

test('un X cu fața acoperită și scor între 0,50 și 0,65 trece în grup și în prim-plan',()=>{
  const poses=camera([crossed()]);
  const value=score(features(poses[0]).vector,weights);
  assert.ok(value>=.50 && value<threshold);
  for (const frame of [poses,camera([crossed()],true)]) {
    const detector=new Detector();
    assert.equal(detector.observe(frame,0).active[0]?.level,'head');
  }
  const low=camera([crossed(1,29)]);
  assert.ok(features(low[0]).candidate && score(features(low[0]).vector,weights)<.50);
  assert.deepEqual(new Detector().observe(low,0).active,[]);
  // The same geometry outside the camera read still uses the trained threshold.
  const classic=poseResult([crossed()],monitor).poses;
  assert.deepEqual(new Detector().observe(classic,0).active,[]);
  assert.deepEqual(poseResult([crossed(.50)],monitor).poses,[]);
});

test('fiecare umăr, cot și încheietură cere 0,50 inclusiv, cu sau fără față',()=>{
  for (const visible of [false,true]) {
    const pose=crossed(.50);
    if (visible) for (const [i,x,y] of [[0,250,265],[2,241,255],[5,259,255]]) {
      pose[i]={x:x/640,y:y/480,visibility:1};
    }
    const poses=camera([pose]);
    assert.equal(poses.length,1);
    assert.equal(new Detector().observe(poses,0).active[0].inferredHead,!visible);
    for (let i=11;i<=16;i++) for (const key of ['visibility','presence']) {
      const weak=structuredClone(pose);
      weak[i][key]=.499;
      assert.deepEqual(camera([weak],true),[],key+' '+i);
    }
  }
});

test('confirmarea cere în continuare 1,2 s și șase observații distincte',()=>{
  for (const [step,count,expected] of [[.24,6,[1.2]],[.30,5,[]],[.20,6,[]]]) {
    const detector=new Detector(), events=[];
    detector.observe([],-step);
    for (let i=0;i<count;i++) {
      const poses=camera([crossed(.50)]);
      events.push(...detector.observe(poses,i*step).events);
      assert.equal(detector.observe(poses,i*step).event,false);
    }
    assert.deepEqual(events.map(e=>e.time),expected);
  }
});

test('un V, brațele jos și o articulație revendicată de altă persoană nu formează un X',()=>{
  const vee=crossed(.50), down=crossed(.50);
  vee[15].x=180/640;
  vee[16].x=320/640;
  down[13].y=down[14].y=365/480;
  down[15].y=down[16].y=420/480;
  for (const pose of [vee,down]) {
    const frame=camera([pose],true);
    assert.equal(frame.length,1);
    assert.deepEqual(new Detector().observe(frame,0).active,[]);
  }
  const x=crossed(.50);
  for (let i=11;i<=16;i++) {
    const other=[];
    other[i]={...x[i]};
    assert.deepEqual(camera([x,other]),[]);
    assert.deepEqual(camera([other,x]),[]);
  }
  const separate=down.map(p=>({...p,x:p.x+.40}));
  assert.equal(new Detector().observe(camera([x,separate]),0).active.length,1);
});

test('în prim-plan degetele și pumnii păstrează pragurile mai mici pentru brațe',()=>{
  for (const fists of [false,true]) {
    const pose=crossed(.50);
    for (const i of [0,1]) {
      const point=(dx,y,q)=>({x:(250+(i ? -dx : dx))/640,y:y/480,visibility:q,presence:q});
      pose[13+i]=point(-40,fists ? 273 : 275,.40);
      pose[15+i]=point(fists ? 2 : 16,fists ? 215 : 245,fists ? .08 : .45);
      for (const [j,d] of [[17,-2],[19,2],[21,0]]) {
        pose[j+i]=point((fists ? 12 : 26)+d,(fists ? 204 : 234)+d,fists ? .10 : .75);
      }
    }
    assert.deepEqual(camera([pose]),[]);
    const recovered=camera([pose],true);
    assert.equal(new Detector().observe(recovered,0).active.length,1);
    const restore=enableSensitiveCamera();
    try {
      const vector=fists ? fistAxis([pose],640,480).vector : features(recovered[0]).vector;
      const value=score(vector,weights);
      assert.ok(value>=.50 && value<threshold);
    } finally { restore(); }
    pose[11].presence=.499;
    assert.deepEqual(camera([pose],true),[]);
  }
});
