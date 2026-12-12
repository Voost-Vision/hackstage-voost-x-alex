import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector, fromLandmarks} from '../detector.js';

function raisedX(dx = 0) {
  const pose = [];
  const joints = [[190,300],[290,300],[206,210],[274,210],[265,150],[215,150]];
  joints.forEach(([x,y],i) => {
    pose[11+i] = {x:(x+dx)/512,y:y/512,visibility:1,presence:1};
  });
  return fromLandmarks([pose],512,512);
}

function sample(detector, poses, ms, signals) {
  const {active, event, events} = detector.observe(poses, ms/1000);
  assert.equal(event, events.length > 0);
  assert.equal(active.length, 1, `X absent la ${ms} ms`);
  for (const {time} of events) signals.push(Math.round(time*1000));
  return Math.round(active[0].held*1000);
}

for (const step of [100, 50]) {
  test(`la ${1000/step} Hz, după o analiză omisă, X-ul deplasat cu 20 px are nevoie de 1200 ms proprii`, () => {
    const detector = new Detector(), signals = [];
    const first = raisedX(), second = raisedX(20);
    for (let ms=0; ms<1200; ms+=step) sample(detector, first, ms, signals);
    const resume = 1200 + step;
    for (let ms=resume; ms<=resume+1500; ms+=step) {
      assert.equal(sample(detector, second, ms, signals), ms-resume, `progres la ${ms} ms`);
    }
    assert.deepEqual(signals, [resume+1200]);
  });

  test(`la ${1000/step} Hz, aceeași poziție păstrează doar timpul observat înainte de pauză`, () => {
    const detector = new Detector(), signals = [];
    const pose = raisedX();
    for (let ms=0; ms<1200; ms+=step) sample(detector, pose, ms, signals);
    assert.equal(sample(detector, pose, 1200+step, signals), 1200-step);
    assert.equal(sample(detector, pose, 1200+2*step, signals), 1200);
    assert.deepEqual(signals, [1200+2*step]);
  });
}

test('repetarea cadrului de la 1200 ms nu reia cronometrul și nu dublează semnalarea', () => {
  const detector = new Detector(), signals = [];
  const pose = raisedX();
  for (let ms=0; ms<=1200; ms+=100) sample(detector, pose, ms, signals);
  assert.deepEqual(signals, [1200]);
  const repeated = sample(detector, pose, 1200, signals);
  for (let ms=1300; ms<=2600; ms+=100) sample(detector, pose, ms, signals);
  assert.deepEqual(signals, [1200]);
  assert.equal(repeated, 1200);
});

test('un timestamp repetat nu poate deveni a șasea observație', () => {
  const detector = new Detector(), signals = [];
  const pose = raisedX();
  detector.observe([], 0);
  for (const ms of [300,600,900,1200,1500,1500]) sample(detector, pose, ms, signals);
  assert.deepEqual(signals, []);
  sample(detector, pose, 1800, signals);
  assert.deepEqual(signals, [1800]);
});

test('derularea înapoi șterge progresul și permite o nouă semnalare', () => {
  const detector = new Detector(), signals = [];
  const pose = raisedX();
  for (let ms=0; ms<=1200; ms+=100) sample(detector, pose, ms, signals);
  assert.equal(sample(detector, pose, 400, signals), 0);
  for (let ms=500; ms<=1800; ms+=100) sample(detector, pose, ms, signals);
  assert.deepEqual(signals, [1200, 1600]);
});

test('intervalele alternante de 66 și 100 ms păstrează progresul unui X continuu', () => {
  const detector = new Detector(), signals = [];
  const pose = raisedX();
  let ms = 0;
  for (let i=0; i<16; i++) {
    assert.equal(sample(detector, pose, ms, signals), ms);
    ms += i%2 ? 100 : 66;
  }
  assert.deepEqual(signals, [1228]);
});
