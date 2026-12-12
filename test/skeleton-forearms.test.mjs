import test from 'node:test';
import assert from 'node:assert/strict';
import { SkeletonOverlay } from '../skeleton.js';

const monitor = {width: 640, height: 480};
const point = (x, y, visibility = 1) => ({x, y, visibility});
const teal = '#62f5d6', amber = '#ffd58c';

function face() {
  const pose = [];
  pose[0] = point(.5, .4);
  pose[7] = point(.4375, .375);
  pose[8] = point(.5625, .375);
  return pose;
}

// Canvas clips survive beginPath(). Keep the active cutouts at stroke time.
function draw(poses) {
  const lines = [], fills = [], stack = [];
  let path, pen;
  const ctx = {
    holes: [],
    save() { stack.push({...this}); },
    restore() { assert.ok(stack.length); Object.assign(this, stack.pop()); },
    clearRect() {},
    beginPath() { path = []; },
    rect() {},
    arc(x, y, r) { path.push({circle: [x, y, r]}); },
    moveTo(x, y) { pen = [x, y]; },
    lineTo(x, y) { path.push({line: [...pen, x, y]}); pen = [x, y]; },
    clip(rule) {
      assert.equal(rule, 'evenodd');
      this.holes = this.holes.concat(path.map(p => p.circle));
    },
    setLineDash(dash) { this.dash = [...dash]; },
    fill() { fills.push(...path); },
    stroke() {
      for (const {line} of path) {
        if (!line) continue;
        const [x, y, u, v] = line;
        const cut = this.holes.some(([cx, cy, r]) => Math.hypot((x + u) / 2 - cx, (y + v) / 2 - cy) < r);
        lines.push({line, cut, color: this.strokeStyle, width: this.lineWidth, dash: this.dash});
      }
    },
  };
  const overlay = new SkeletonOverlay({getContext: () => ctx});
  overlay.draw(poses, monitor);
  overlay.clear();
  assert.equal(stack.length, 0);
  return {lines, fills};
}

test('both forearms remain visible where the X crosses the center of the head', () => {
  const pose = face();
  pose[11] = point(.25, .75);
  pose[12] = point(.75, .75);
  pose[13] = point(.3125, .5625);
  pose[14] = point(.6875, .5625);
  pose[15] = point(.6875, .1875);
  pose[16] = point(.3125, .1875);
  const {lines, fills} = draw([pose]);
  const arms = lines.filter(m => m.color === teal && m.line[1] === 270);
  assert.deepEqual(arms.map(m => m.line), [[200, 270, 440, 90], [440, 270, 200, 90]]);
  assert.ok(arms.every(m => !m.cut), 'both strokes must reach (320, 180)');
  assert.ok(arms.every(m => !m.dash.length && m.width >= 1.4 && m.width <= 2));
  assert.deepEqual(fills.map(m => m.circle.slice(0, 2)),
    [[160, 360], [480, 360], [200, 270], [440, 270], [440, 90], [200, 90]]);
});

test('a head never cuts the other forearm or shoulder line in either participant order', () => {
  const first = face(), other = [];
  first[11] = point(.3125, .375);
  first[12] = point(.6875, .375);
  other[11] = point(.25, .375);
  other[12] = point(.75, .375);
  other[13] = point(.3125, .5625);
  other[15] = point(.6875, .1875);
  for (const poses of [[first, other], [other, first]]) {
    const {lines} = draw(poses);
    const visible = lines.filter(m => m.color === teal && !m.cut);
    assert.deepEqual(visible.map(m => m.line), [
      [160, 180, 480, 180], [160, 180, 200, 270], [200, 270, 440, 90],
    ]);
  }
});

test('a weak elbow keeps both adjacent segments dotted and the joint hollow over a face', () => {
  const pose = face();
  pose[11] = point(.3125, .75);
  pose[13] = point(.3125, .5625, .35);
  pose[15] = point(.6875, .1875);
  const {lines, fills} = draw([pose]);
  const arm = lines.filter(m => m.color === amber);
  assert.equal(arm.length, 2);
  assert.ok(arm.every(m => !m.cut && m.dash.length && m.width <= 2));
  assert.deepEqual(fills.map(m => m.circle.slice(0, 2)), [[200, 360], [440, 90]]);
});

test('a missing wrist cannot be borrowed from an overlapping pose or inferred from the head', () => {
  const first = face(), other = face();
  first[13] = point(.3125, .5625);
  other[15] = point(.6875, .1875);
  for (const wrist of [undefined, point(.6875, .1875, .34), point(1.1, .1875)]) {
    first[15] = wrist;
    const {lines, fills} = draw([first, other]);
    assert.deepEqual(lines, []);
    assert.deepEqual(fills.map(m => m.circle.slice(0, 2)), [[200, 270], [440, 90]]);
  }
});
