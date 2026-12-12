import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector, fromLandmarks} from '../detector.js';

// Same shoulders and elbows throughout. Lowering the wrists by 12 px
// changes the score while both forearms still cross inside the head band
// or above it. The covered face is located from the shoulders.
function pose(level, lift, dx=0) {
  const [y,spread] = level==='above' ? [210,12] : [290,17];
  const joints = [[206,300],[306,300],[220,y],[292,y],[256+spread,y-lift],[256-spread,y-lift]];
  const landmarks = [];
  joints.forEach(([x,y],i) => {
    landmarks[11+i] = {x:(x+dx)/512,y:y/512,visibility:1,presence:1};
  });
  return fromLandmarks([landmarks],512,512);
}

function sample(detector, poses, hz, start, end) {
  const events = [];
  for (let frame=Math.round(start*hz); frame<end*hz; frame++) {
    events.push(...detector.observe(poses,frame/hz).events);
  }
  return events.map(event => event.time);
}

const releases = {
  lowered: [[203,364],[309,364],[195,424],[317,424]],
  V: [[220,210],[292,210],[180,162],[332,162]],
  applause: [[220,210],[292,210],[259,162],[253,162]],
  chest: [[220,356],[292,356],[280,308],[232,308]],
};

for (const hz of [8,10,15]) {
  const first = Math.ceil(1.2*hz)/hz;
  for (const level of ['head','above']) {
    test(`one signal through a weak but visible X at ${hz} Hz (${level})`, () => {
      const detector = new Detector();
      const strong = pose(level,48), weak = pose(level,36);
      assert.deepEqual(sample(detector,strong,hz,0,2),[first]);
      for (let frame=2*hz; frame<4*hz; frame++) {
        const {visible,active,events} = detector.observe(weak,frame/hz);
        assert.equal(visible,1);
        assert.deepEqual(active,[]);
        assert.deepEqual(events,[]);
      }
      const resumed = detector.observe(strong,4);
      assert.equal(resumed.active[0].held,0);
      assert.equal(resumed.event,false);
      assert.deepEqual(sample(detector,strong,hz,4+1/hz,6),[]);
    });
  }

  const strong = pose('above',48), weak = pose('above',36);

  test(`a weak X cannot start or extend confirmation at ${hz} Hz`, () => {
    const detector = new Detector();
    assert.deepEqual(sample(detector,strong,hz,0,1),[]);
    assert.deepEqual(sample(detector,weak,hz,1,3),[]);
    assert.deepEqual(sample(detector,strong,hz,3,5),[3+first]);
  });

  test(`another body can signal beside the weak X at ${hz} Hz`, () => {
    const detector = new Detector(), other = pose('above',48,160);
    assert.deepEqual(sample(detector,strong,hz,0,2),[first]);
    assert.deepEqual(sample(detector,[...weak,...other],hz,2,4),[2+first]);
    assert.deepEqual(sample(detector,[...strong,...other],hz,4,6),[]);
  });

  for (const [name,arms] of Object.entries(releases)) {
    test(`${name} rearms at 850 ms after a weak X at ${hz} Hz`, () => {
      const released = [{...strong[0],arms}];
      for (const ms of [849,850]) {
        const detector = new Detector();
        assert.deepEqual(sample(detector,strong,hz,0,2),[first]);
        assert.deepEqual(sample(detector,weak,hz,2,4),[]);
        assert.deepEqual(sample(detector,released,hz,4,4+ms/1000),[]);
        assert.equal(detector.observe(released,4+ms/1000).event,false);
        assert.deepEqual(sample(detector,strong,hz,5,7),ms===850 ? [5+first] : []);
      }
    });
  }
}

test('one frame of weak X interrupts two short releases', () => {
  const detector = new Detector(), strong = pose('head',48);
  const open = [{...strong[0],arms:releases.V}];
  assert.deepEqual(sample(detector,strong,10,0,2),[1.2]);
  assert.deepEqual(sample(detector,open,10,2,2.6),[]);
  assert.equal(detector.observe(pose('head',36),2.6).event,false);
  assert.deepEqual(sample(detector,open,10,2.7,3.3),[]);
  assert.deepEqual(sample(detector,strong,10,3.3,5),[]);
});

test('a weak X keeps suppression local to the source until the normal 1.5 s timeout', () => {
  const strong = pose('head',48), weak = pose('head',36);
  for (const gap of [1.5,1.501]) {
    const detector = new Detector();
    assert.deepEqual(sample(detector,strong,10,0,2),[1.2]);
    assert.deepEqual(sample(detector,weak,10,2,4),[]);
    assert.deepEqual(sample(new Detector(),strong,10,4,6),[5.2]);
    detector.observe([],4);
    const signals = [];
    for (let frame=0; frame<20; frame++) {
      if (detector.observe(strong,3.9+gap+frame/10).event) signals.push(frame);
    }
    assert.deepEqual(signals,gap===1.5 ? [] : [12]);
  }
});
