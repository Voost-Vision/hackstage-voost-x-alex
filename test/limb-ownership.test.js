import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector, fromLandmarks} from '../detector.js';

// Pixel coordinates, paired by anatomical side from shoulders to wrists.
const crossed = [[190,260],[290,260],[201,187],[279,187],[269,119],[211,119]];
const neighbour = [[308,254],[408,254],[302,178],[430,306],[247,102],[436,371]];

function observe(bodies, mirror=false, scale=1) {
  const landmarks = bodies.map(body => {
    const pose = [];
    body.forEach((point,i) => {
      if (!point) return;
      const [x,y] = point;
      pose[11+i] = {x:(mirror ? 800-x : x)/800,y:y/480,visibility:.99};
    });
    return pose;
  });
  const detector = new Detector(), events = [];
  const poses = fromLandmarks(landmarks,800*scale,480*scale);
  for (let frame=0;frame<=18;frame++) {
    events.push(...detector.observe(poses,frame/10).events);
  }
  return events.map(event => event.time);
}

test('a raised arm shared by adjacent bodies cannot complete an X even with distinct wrists', () => {
  for (const mirror of [false,true]) for (const scale of [.5,2]) {
    assert.deepEqual(observe([crossed],mirror,scale),[1.2]);
    assert.deepEqual(observe([crossed,neighbour],mirror,scale),[]);
    assert.deepEqual(observe([neighbour,crossed],mirror,scale),[]);
  }
});

test('a second shoulder plus either joint can contest an arm even without a complete pose', () => {
  for (const joint of [2,4]) {
    const fragment = [];
    fragment[0] = neighbour[0];
    fragment[joint] = neighbour[joint];
    assert.deepEqual(observe([crossed,fragment]),[]);
  }
});

test('an adjacent person with lowered arms leaves the X observable', () => {
  const lowered = [...neighbour];
  lowered[2] = [316,330];
  lowered[4] = [304,401];
  assert.deepEqual(observe([crossed,lowered]),[1.2]);
});

test('two clearly separated people can each signal once', () => {
  const second = crossed.map(([x,y]) => [x+325,y+12]);
  assert.deepEqual(observe([second,crossed]),[1.2,1.2]);
});
