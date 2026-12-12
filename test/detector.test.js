import test from 'node:test';
import assert from 'node:assert/strict';
import { Detector, fromLandmarks, markerPoses } from '../detector.js';

const crossed = [[40,100],[160,100],[49,177],[151,177],[145,71],[55,71]];
const open = [...crossed.slice(0,4), [55,71],[145,71]];
const pixels = poses => poses.map(pose => pose.map(point => point.map(Math.round)));

function sample(detector, poses, start, end) {
  const events = [];
  for (let i = start; i <= end; i++) events.push(...detector.observe(poses,i / 10).events);
  return events;
}

test('brief arm crossing is ignored, a sustained X triggers once per gesture', () => {
  const detector = new Detector();
  assert.equal(sample(detector, [crossed], 0, 5).length, 0);
  assert.equal(sample(detector, [open], 6, 20).length, 0);
  const [event, ...extra] = sample(detector, [crossed], 21, 65);
  assert.equal(event.time, 3.3);
  assert.equal(extra.length, 0);
  assert.equal(sample(detector, [open], 66, 78).length, 0);
  assert.equal(sample(detector, [crossed], 79, 112).length, 1);
});

test('missing elbows interrupt the hold without duplicating an already signalled X', () => {
  const detector = new Detector();
  sample(detector, [crossed], 0, 8);
  assert.equal(detector.observe([], 0.9).visible, 0);
  assert.equal(sample(detector, [crossed], 10, 21).length, 0);
  assert.equal(sample(detector, [crossed], 22, 38).length, 1);
  sample(detector, [], 39, 45);
  assert.equal(sample(detector, [crossed], 46, 70).length, 0);
});

test('low confidence or out-of-frame joints yield no visible pose', () => {
  const pose = [];
  crossed.forEach(([x,y],i) => { pose[i+11] = {x:x/200, y:y/200, visibility:.95}; });
  assert.deepEqual(pixels(fromLandmarks([pose], 200, 200)), [crossed]);
  pose[15].visibility = .2;
  assert.deepEqual(fromLandmarks([pose], 200, 200), []);
  pose[15].visibility = .95;
  pose[13].x = -1;
  assert.deepEqual(fromLandmarks([pose], 200, 200), []);
});

test('mirrored camera coordinates and separate poses retain independent holds', () => {
  const mirror = crossed.map(([x,y]) => [520-x,y]);
  const detector = new Detector();
  assert.equal(sample(detector, [crossed, mirror], 0, 40).length, 2);
  assert.equal(sample(detector, [open, mirror], 41, 52).length, 0);
  assert.equal(sample(detector, [crossed, mirror], 53, 75).length, 1);
});

test('synthetic markers need connected forearms in the pixels', () => {
  const frame = {width:200, height:200, data:new Uint8ClampedArray(200 * 200 * 4)};
  const paint = (x,y,color) => frame.data.set(color,4 * (Math.round(y)*200+Math.round(x)));
  crossed.forEach(([x,y],i) => {
    const color = [[255,53,181],[0,237,164],[255,220,32]][Math.floor(i/2)];
    for(let dx=-5;dx<=5;dx++)for(let dy=-5;dy<=5;dy++)paint(x+dx,y+dy,color);
  });
  assert.deepEqual(markerPoses(frame), []);
  for(const i of [2,3]){
    const [x,y] = crossed[i], [u,v] = crossed[i+2];
    for(let j=1;j<=9;j++)paint(x+(u-x)*j/10,y+(v-y)*j/10,[72,200,255]);
  }
  assert.deepEqual(pixels(markerPoses(frame)), [crossed]);
  const detector = new Detector();
  for(let i=0;i<12;i++) assert.equal(detector.step(frame,i/10).event,false);
  assert.equal(detector.step(frame,1.2).event,true);
});
