import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector, fromLandmarks} from '../detector.js';
import {liveGuidance,RecentAnalysis} from '../guidance.js';

test('manual mark can be late, keeps counts only and expires old sessions',()=>{
  const recent=new RecentAnalysis(), p=posture();
  recent.observe(120,[p],{active:[{held:.87}],event:false});
  p[15].visibility=.1;
  recent.observe(320,[p],{active:[],visible:0,event:false});
  assert.match(recent.summary(4900),/0,8 s.*0 cadre cu semnal.*încheieturi neclare în 1 din 2/);
  assert.deepEqual(Object.keys(recent.samples[0]),['ms','held','issue','event']);
  assert.match(recent.summary(11000),/Fără cadre/);
  recent.observe(12000,[p],{active:[{held:1.2}],event:true});
  assert.match(recent.summary(12100),/1 cadru cu semnal/);
  assert.match(recent.summary(0),/Fără cadre/);
});

function posture() {
  const pose = [];
  const joints = [[.35,.68],[.65,.68],[.39,.42],[.61,.42],[.57,.25],[.43,.25]];
  joints.forEach(([x,y],i) => { pose[i+11] = {x,y,visibility:1,presence:1}; });
  return pose;
}

test('urmărește durata și confirmarea detectorului inclusiv după primul semnal', () => {
  const landmarks = [posture()];
  const detector = new Detector();
  const poses = fromLandmarks(landmarks,800,800);
  const frame = i => liveGuidance(landmarks,detector.observe(poses,i/10));
  assert.match(frame(0),/Menține.*0,0 s.*1,2 s/);
  for (let i=1;i<8;i++) frame(i);
  assert.match(frame(8),/Menține.*0,8 s/);
  for (let i=9;i<12;i++) frame(i);
  assert.match(frame(12),/X menținut.*1,2 s/);
  assert.match(frame(13),/X menținut.*1,3 s/);
});

test('gestul activ are prioritate între mai multe posturi, fără confirmare după timp singur', () => {
  const people = [posture(),posture()];
  const active = Object.freeze([{held:.4,sustained:false},{held:1.19,sustained:false}]);
  assert.match(liveGuidance(people,{active}),/Menține.*1,1 s din 1,2 s/);
  const slow = {held:1.3,sustained:false};
  assert.match(liveGuidance(people,{active:[slow]}),/Menține.*1,3 s\.$/);
  assert.match(liveGuidance(people,{active:[slow,{held:1.2,sustained:true}]}),/X menținut.*1,2 s/);
});

test('cere reîncadrarea fără să atribuie brațele unei persoane la suprapunere', () => {
  const detector = new Detector();
  const guide = landmarks => liveGuidance(landmarks,detector.observe(fromLandmarks(landmarks,800,800),0));
  assert.match(guide([]),/Nicio persoană detectată/);
  assert.match(guide([posture(),posture()]),/o singură persoană/);
  assert.match(liveGuidance(undefined,undefined),/date/i);
});

test('cere mai întâi repere clare pentru umeri, apoi coate, apoi încheieturi', () => {
  const pose = posture();
  pose[12].visibility = .2;
  pose[13].presence = .3;
  pose[16].y = NaN;
  const check = () => liveGuidance([pose],{active:[],visible:0});
  assert.match(check(),/umeri/);
  pose[12].visibility = 1;
  assert.match(check(),/coate/);
  pose[13].presence = 1;
  assert.match(check(),/încheieturi/);
  delete pose[16];
  assert.match(check(),/încheieturi/);
});

test('cere spațiu la marginea cadrului și pentru repere ieșite din cadru', () => {
  for (const [i,position,name] of [[11,{x:.01},/umeri/],[14,{x:1.04},/coate/],[15,{y:.02},/încheieturi/]]) {
    const pose = posture();
    Object.assign(pose[i],position);
    const message = liveGuidance([pose],{active:[],visible:0});
    assert.match(message,name);
    assert.match(message,/margine/);
  }
});

test('diferențiază brațele coborâte de un V și nu confirmă singur niciun X', () => {
  const pose = posture();
  const guide = () => liveGuidance([pose],{active:[],visible:1});
  assert.match(guide(),/X neclar/);
  pose[15].x = .2;
  pose[16].x = .8;
  assert.match(guide(),/Încrucișează antebrațele/);
  pose[15].y = .82;
  assert.match(guide(),/Ridică.*brațe.*capului/);
});
