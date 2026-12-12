import test from 'node:test';
import assert from 'node:assert/strict';
import { SkeletonOverlay } from '../skeleton.js';

const teal = '#62f5d6', amber = '#ffd58c';
const point = (x, y, visibility = 1, presence) => ({x, y, visibility, presence});
const screen = {width: 800, height: 600};

// Record only the current canvas, with paths in backing-store pixels.
function surface() {
  const marks = [], stack = [];
  let path, pen;
  const ctx = {
    lineWidth: 1, strokeStyle: 'black', fillStyle: 'black', dash: [],
    save() { stack.push({...this}); },
    restore() { assert.ok(stack.length); Object.assign(this, stack.pop()); },
    clearRect(x, y, w, h) {
      assert.deepEqual([x, y, w, h], [0, 0, canvas.width, canvas.height]);
      marks.length = 0;
    },
    setLineDash(dash) { this.dash = [...dash]; },
    beginPath() { path = []; },
    moveTo(x, y) { pen = [x, y]; },
    lineTo(x, y) { path.push({line: [...pen, x, y]}); pen = [x, y]; },
    arc(x, y, r) { path.push({circle: [x, y, r]}); },
    rect(x, y, w, h) { path.push({rect: [x, y, w, h]}); },
    clip(rule) {
      assert.equal(rule, 'evenodd');
      assert.deepEqual(path[0].rect, [0, 0, canvas.width, canvas.height]);
      marks.push({cutout: path[1].circle});
    },
    stroke() {
      for (const shape of path) marks.push({...shape, color: this.strokeStyle, width: this.lineWidth, dash: this.dash});
    },
    fill() {
      for (const shape of path) marks.push({...shape, color: this.fillStyle, filled: true});
    },
  };
  const canvas = {width: 1, height: 1, getContext: type => type === '2d' ? ctx : null};
  const overlay = new SkeletonOverlay(canvas);
  return {canvas, ctx, marks, overlay, stack};
}

test('crossed forearms keep each elbow paired with its own wrist', () => {
  const {overlay, marks, canvas, ctx, stack} = surface();
  const pose = [];
  pose[13] = point(.25, .5);
  pose[14] = point(.75, .5);
  pose[15] = point(.625, .125);
  pose[16] = point(.375, .125);
  overlay.draw([pose], screen);
  assert.equal(canvas.width, 800);
  assert.equal(canvas.height, 600);
  const arms = marks.filter(m => m.line && m.color === teal);
  assert.deepEqual(arms.map(m => m.line), [[200, 300, 500, 75], [600, 300, 300, 75]]);
  assert.ok(arms.every(m => !m.dash.length));
  assert.equal(marks.filter(m => m.filled && m.color === teal).length, 4);
  assert.equal(stack.length, 0);
  assert.equal(ctx.strokeStyle, 'black');
  assert.equal(ctx.lineWidth, 1);
});

test('the weaker endpoint sets the bone style and hollow nodes stay open', () => {
  const {overlay, marks} = surface();
  const pose = [];
  pose[11] = point(.25, .75, .72);
  pose[13] = point(.25, .5, .99, .35);
  pose[15] = point(.25, .25, .71);
  overlay.draw([pose], screen);
  const weak = marks.filter(m => m.color === amber);
  assert.equal(weak.filter(m => m.line && m.dash.length).length, 2);
  assert.equal(weak.filter(m => m.circle && !m.filled && !m.dash.length).length, 2);
  assert.ok(weak.every(m => !m.filled));
  assert.equal(marks.filter(m => m.color === teal && m.filled).length, 1);
  assert.ok(weak.filter(m => m.line).every(({line}) => line[3] > 150 && line[3] !== 300));
});

test('missing, faint, invalid or cropped elbows never produce a shoulder-to-wrist shortcut', () => {
  const {overlay, marks} = surface();
  for (const elbow of [undefined, point(.4, .4, .34), point(.4, .4, 1, .2),
    point(1.001, .5), point(.4, -.1), point(NaN, .4), point(.4, .5, Infinity),
    point(.4, .5, 1, NaN), {x: .4, y: .5}]) {
    const pose = [];
    pose[11] = point(.4, .8);
    pose[13] = elbow;
    pose[15] = point(.6, 0);
    overlay.draw([pose], screen);
    assert.ok(!marks.some(m => m.line));
    assert.deepEqual(marks.filter(m => m.filled).map(m => m.circle.slice(0, 2)), [[320, 480], [480, 0]]);
  }
});

test('only the first four bodies are drawn and complementary partial poses stay separate', () => {
  const {overlay, marks} = surface();
  const poses = [[], [], [], [], []];
  poses[0][11] = point(.25, .6);
  poses[1][13] = point(.25, .4);
  poses[2][15] = point(.25, .3);
  poses[3][24] = point(.75, .5);
  poses[3][26] = point(.75, .75);
  poses[3][28] = point(.75, 1);
  poses[4][11] = point(.9, .3);
  poses[4][13] = point(.9, .4);
  overlay.draw(poses, screen);
  assert.deepEqual(marks.filter(m => m.line && m.color === teal).map(m => m.line),
    [[600, 300, 600, 450], [600, 450, 600, 600]]);
  assert.equal(marks.filter(m => m.filled).length, 6);
});

test('phone and 4K use the same normalized positions and thin, contrasting CSS strokes', () => {
  const {overlay, marks, canvas} = surface();
  const pose = [];
  pose[11] = point(.25, .25);
  pose[12] = point(.75, .25);
  pose[23] = point(.375, .5);
  pose[24] = point(.625, .5);
  pose[25] = point(.375, .75, .55);
  pose[27] = point(.375, .95);
  for (const [width, height, clientWidth, clientHeight] of [
    [3840, 2160, 960, 540], [960, 540, 393, 221], [540, 960, 412, 515], [2160, 3840, 393, 699],
  ]) {
    overlay.draw([pose], {width, height, clientWidth, clientHeight});
    assert.deepEqual([canvas.width, canvas.height], [width, height]);
    const scale = Math.max(width / clientWidth, height / clientHeight);
    const lines = marks.filter(m => m.line && m.color === teal);
    assert.equal(lines.length, 4);
    assert.deepEqual(lines[0].line, [width / 4, height / 4, 3 * width / 4, height / 4]);
    assert.ok(lines[0].width / scale >= 1.4 && lines[0].width / scale <= 2);
    assert.ok(marks.some(m => m.line && m.width > lines[0].width && m.width / scale < 3.6));
    const dots = marks.find(m => m.line && m.color === amber).dash;
    assert.ok(dots[1] / scale >= 3 && dots[1] / scale <= 6);
  }
});

test('the head is an empty contour with a short neck, never a guess from shoulders', () => {
  const {overlay, marks} = surface();
  const pose = [];
  pose[11] = point(.375, .5);
  pose[12] = point(.625, .5);
  pose[0] = point(.5, .34);
  pose[7] = point(.4375, .3);
  pose[8] = point(.5625, .3);
  overlay.draw([pose], screen);
  const ring = marks.find(m => m.circle?.[2] > 10 && m.color === teal);
  assert.ok(ring && !ring.filled);
  assert.deepEqual(ring.circle.slice(0, 2), [400, 180]);
  assert.ok(marks.some(m => m.cutout && m.cutout[2] >= ring.circle[2] - 2));
  assert.equal(marks.filter(m => m.filled).length, 2);
  const neck = marks.find(m => m.line?.[0] === 400 && m.line[1] === 300);
  assert.ok(neck && neck.line[3] >= 180 + ring.circle[2] && neck.line[3] < 300);
  for (const hidden of [0, 7, 8]) {
    const partial = pose.slice();
    partial[hidden] = {...pose[hidden], visibility: .3};
    overlay.draw([partial], screen);
    assert.ok(!marks.some(m => m.cutout || m.circle?.[2] > 10));
    assert.equal(marks.filter(m => m.line && m.color === teal).length, 1);
  }
});

test('the most recent pose expires after 180 ms, without a late clear from the previous frame', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {overlay, marks} = surface();
  const pose = [];
  pose[15] = point(.3, .4);
  overlay.draw([pose], screen);
  t.mock.timers.tick(130);
  pose[15] = point(.7, .4);
  overlay.draw([pose], screen);
  t.mock.timers.tick(179);
  assert.deepEqual(marks.filter(m => m.filled).map(m => m.circle[0]), [560]);
  t.mock.timers.tick(1);
  assert.equal(marks.length, 0);
});

test('missing data, empty poses, invalid monitor and clear() remove the previous frame immediately', () => {
  const {overlay, marks} = surface();
  const pose = [];
  pose[24] = point(.2, .5);
  for (const empty of [null, undefined, [], [[]], [null], [[null]]]) {
    overlay.draw([pose], screen);
    assert.ok(marks.length);
    overlay.draw(empty, screen);
    assert.equal(marks.length, 0);
  }
  for (const monitor of [undefined, {width: 0, height: 50}, {width: Infinity, height: 90}]) {
    overlay.draw([pose], screen);
    overlay.draw([pose], monitor);
    assert.equal(marks.length, 0);
  }
  overlay.draw([pose], screen);
  overlay.clear();
  overlay.clear();
  assert.equal(marks.length, 0);
});

test('a missing canvas or unavailable 2D context never interrupts the monitor', () => {
  for (const canvas of [null, {}, {getContext: () => null}, {getContext() { throw Error('unavailable'); }}]) {
    const overlay = new SkeletonOverlay(canvas);
    overlay.draw([[point(.5, .5)]], screen);
    overlay.clear();
  }
});

test('an eye pair can confirm the head, keeping a crossed gesture visible in the original image', () => {
  const {overlay, marks, stack} = surface();
  const pose = [];
  pose[0] = point(.5, .41);
  pose[2] = point(.475, .375);
  pose[5] = point(.525, .375);
  pose[11] = point(.375, .6);
  pose[12] = point(.625, .6);
  pose[13] = point(.25, .5);
  pose[14] = point(.75, .5);
  pose[15] = point(.625, .3125);
  pose[16] = point(.375, .3125);
  overlay.draw([Object.freeze(pose)], screen);
  const mask = marks.findIndex(m => m.cutout);
  assert.ok(mask >= 0);
  const [x, y, r] = marks[mask].cutout;
  const neck = marks.find(m => m.line?.[0] === 400 && m.line[1] === 360);
  assert.ok(neck && Math.abs(neck.line[3] - y - r) < 1e-6);
  const arms = marks.filter(m => m.color === teal && m.line?.[1] === 300);
  assert.equal(arms.length, 2);
  assert.ok(arms.every(m => marks.indexOf(m) > mask));
  assert.deepEqual([x, y], [400, 225]);
  assert.equal(stack.length, 0);
});
