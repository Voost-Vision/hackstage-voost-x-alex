import test from 'node:test'
import assert from 'node:assert/strict'
import { MotionFocus } from '../motion.js'
import { MotionMap } from '../motion-map.js'
import { Detector, fromLandmarks } from '../detector.js'

const W = 1000, H = 600
function pose(x, y = 300, span = 100) {
  const p = []
  const point = (dx, dy) => ({ x: (x + dx) / W, y: (y + dy) / H, z: 0, visibility: 1 })
  p[11] = point(span / 2, 0)
  p[12] = point(-span / 2, 0)
  p[13] = point(45, 50)
  p[14] = point(-45, 50)
  p[15] = point(-30, -40)
  p[16] = point(30, -40)
  return p
}

function gesture(p, held = 1, sustained = true) {
  return { points: [13, 14, 15, 16].map(i => [p[i].x * W, p[i].y * H]), held, sustained }
}

function scene() {
  const model = new MotionFocus()
  return (time, poses, active = []) => model.observe(poses, active, W, H, time)
}

test('single X is eligible immediately, mobile or still, without face landmarks', () => {
  const frame = scene(), a = pose(500), b = pose(525)
  const first = frame(0, [a], [gesture(a, 0, false)])
  assert.equal(first.focus, first.people[0])
  const { scale, ...person } = first.focus
  assert.ok(Math.abs(scale - 0.1) < 1e-12)
  assert.deepEqual(person, { x: 0.5, y: 0.5,
    motion: null, front: true, xActive: true, priority: false })
  const second = frame(100, [b], [gesture(b)])
  assert.ok(second.focus.motion > 1)
  assert.equal(second.crowdMoving, false)
  assert.equal(frame(200, [b]).focus, null)
})

test('camera translation in both axes is removed despite a moving outlier', () => {
  const frame = scene()
  frame(0, [pose(160), pose(370), pose(610), pose(840)])
  const a = pose(390, 285)
  const r = frame(100, [a, pose(180, 285), pose(630, 285), pose(860, 315)], [gesture(a)])
  assert.deepEqual(r.people.slice(0, 3).map(p => p.motion), [0, 0, 0])
  assert.ok(r.people[3].motion > 2)
  assert.equal(r.crowdMoving, false)
  assert.equal(r.focus.priority, false)
})

test('a pan and independent jumps can coexist in a five-person frame', () => {
  const frame = scene()
  frame(0, [100, 300, 500, 700, 900].map(x => pose(x)))
  const target = pose(520, 310)
  const r = frame(100, [pose(120, 310), pose(320, 340), target, pose(720, 280), pose(920, 310)],
    [gesture(target)])
  assert.equal(r.focus.motion, 0)
  assert.equal(r.focus.priority, true)
  assert.equal(r.crowdMoving, true)
  assert.equal(r.people.filter(p => p.motion > 1).length, 2)
})

test('a stable X amid jumps outranks a longer moving X across reordered frames', () => {
  const frame = scene(), still = pose(500)
  frame(0, [pose(260), still, pose(740)])
  for (let i = 1; i <= 6; i++) {
    const dy = i % 2 ? 30 : -10
    const a = pose(260, 300 + dy), b = pose(740, 300 - dy)
    const poses = i % 2 ? [b, a, still] : [still, b, a]
    const result = frame(i * 100, poses, [gesture(a, 8), gesture(still, 2)])
    assert.equal(result.focus, result.people[poses.indexOf(still)])
    assert.equal(result.focus.priority, true)
    assert.equal(result.crowdMoving, true)
    assert.equal(result.people.filter(p => p.priority).length, 1)
    assert.equal(result.focus.motion, 0)
  }
})

test('two people do not establish camera motion, a non-X cannot be selected', () => {
  const frame = scene(), still = pose(250), moving = pose(675)
  frame(0, [still, pose(650)])
  const r = frame(100, [moving, still], [gesture(moving)])
  assert.equal(r.focus, r.people[0])
  assert.ok(r.focus.motion > 1)
  assert.equal(r.people[1].motion, 0)
  assert.equal(r.people[1].xActive, false)
  assert.equal(r.crowdMoving, false)
  const next = frame(200, [pose(275), pose(700)])
  assert.ok(next.people.every(p => p.motion > 1))
  assert.equal(next.focus, null)
})

test('a stationary person amid moving neighbors is never promoted without X', () => {
  const frame = scene()
  frame(0, [pose(200), pose(500), pose(800)])
  const r = frame(100, [pose(200, 320), pose(500), pose(800, 280)])
  assert.equal(r.crowdMoving, true)
  assert.equal(r.focus, null)
  assert.ok(r.people.every(p => !p.priority))
})

test('loss of one pose, empty frame and return discard previous geometry', () => {
  const frame = scene(), a = pose(180), b = pose(640)
  frame(0, [a, b], [gesture(a)])
  assert.equal(frame(100, [b], [gesture(a)]).focus, null)
  assert.deepEqual(frame(200, [b, a]).people.map(p => p.motion), [0, null])
  assert.deepEqual(frame(300, [], [gesture(a)]), { people: [], focus: null, crowdMoving: false })
  assert.equal(frame(400, [a], [gesture(a)]).focus.motion, null)
})

test('ambiguous arm assignments in either direction and invalid points fail closed', () => {
  const frame = scene(), a = pose(500), b = pose(502)
  assert.equal(frame(0, [a, b], [gesture(a)]).focus, null)
  assert.equal(frame(100, [a], [gesture(a), gesture(b)]).focus, null)
  const bad = gesture(a)
  bad.points[2][1] += 30
  assert.equal(frame(200, [a], [bad, { points: new Array(4) }]).focus, null)
  const swapped = gesture(a)
  swapped.points.reverse()
  assert.equal(frame(300, [a], [swapped]).focus, null)
  const unordered = gesture(a)
  unordered.points = [1, 0, 3, 2].map(i => unordered.points[i])
  assert.equal(frame(400, [a], [unordered]).focus.xActive, true)
})

test('ambiguous temporal matches do not share motion even with a clear current X', () => {
  const frame = scene(), a = pose(480), b = pose(520)
  frame(0, [a])
  const r = frame(100, [b, a], [gesture(b)])
  assert.equal(r.focus, r.people[0])
  assert.ok(r.people.every(p => p.motion === null))
  assert.equal(frame(200, [a]).people[0].motion, null)
  assert.equal(frame(300, [pose(480, 300, 50)]).people[0].motion, null)
})

test('unknown depth, opposed shoulders, occluded wrist and missing shoulders', () => {
  const frame = scene(), a = pose(180), b = pose(400), c = pose(660), d = pose(850)
  delete a[11].z
  ;[b[11], b[12]] = [b[12], b[11]]
  c[11].z = 0.2
  c[15].presence = 0.1
  d[12].visibility = 0.1
  const r = frame(0, [a, b, c, d], [gesture(c)])
  assert.deepEqual(r.people.map(p => p.front), [false, false, false])
  assert.equal(r.focus, null)
  assert.equal(frame(100, [a], [gesture(a)]).focus.front, false)
})

test('reset, clock discontinuity, resize and history limit', () => {
  const model = new MotionFocus(), p = pose(500)
  const read = (t, width = W) => model.observe([p], [gesture(p)], width, H, t).people[0].motion
  assert.equal(read(0), null)
  assert.equal(read(100), 0)
  model.reset()
  assert.equal(read(200), null)
  assert.equal(read(200), null)
  assert.equal(read(10), null)
  assert.equal(read(1000), null)
  assert.equal(read(1100, 800), null)
  const many = [p, ...Array.from({ length: 128 }, () => pose(150))]
  assert.equal(model.observe(many, [], W, H, 1200).people.length, 129)
  assert.equal(read(1300), null)
})

test('front-facing shoulders break a tie but never exclude another X', () => {
  const frame = scene(), side = pose(230), front = pose(750)
  side[11].z = 0.1
  const pair = frame(0, [side, front], [gesture(side), gesture(front)])
  assert.equal(pair.focus, pair.people[1])
  assert.ok(pair.people.every(person => person.xActive && !person.priority))
  const solo = frame(100, [side, front], [gesture(side)])
  assert.equal(solo.focus, solo.people[0])
  assert.equal(solo.focus.front, false)
})

// Canvas spy limited to the source rectangle requested by the lens.
function panel() {
  const crops = []
  const context = { clearRect() {}, drawImage(...args) { crops.push(args) } }
  const doc = { createElement: () => ({
    ownerDocument: doc, appendChild() {}, setAttribute() {}, addEventListener() {},
    clientWidth: 0, clientHeight: 0, getContext: () => context
  }) }
  return { map: new MotionMap(doc.createElement()), crops }
}

test('lens includes a high crossing and both raised hands from the same unmarked frame', () => {
  const { map, crops } = panel(), frame = scene(), p = pose(500)
  const source = { width: W, height: H }
  const joints = [[536,197],[464,197],[476,115],[524,115],[454,76],[546,76]]
  joints.forEach(([x, y], i) => { p[i+13] = { x: x/W, y: y/H, visibility: 1 } })
  const result = new Detector().observe(fromLandmarks([p], W, H), 0)
  assert.equal(result.active[0].level, 'above')
  assert.equal(result.events.length, 0)
  map.draw(frame(0, [p], result.active), source)
  const [canvas, left, top, width, height] = crops[0]
  assert.equal(canvas, source)
  for (const [x, y] of joints) {
    assert.ok(x >= left && x <= left + width && y >= top && y <= top + height, 'outside lens: ' + [x, y])
  }
  map.draw(frame(100, [], []), source)
  assert.equal(map.detail.hidden, true)
  assert.equal(map.lens.width, 0)
})

test('only the prioritized X gets the stable label, even while the group keeps moving', () => {
  const { map } = panel(), frame = scene(), p = pose(500)
  const source = { width: W, height: H }
  const priority = 'X stabil între persoane în mișcare'
  const group = dy => [pose(230, 300 + dy), p, pose(770, 300 - dy)]
  map.draw(frame(0, group(0), [gesture(p)]), source)
  assert.equal(map.moving.hidden, true)
  map.draw(frame(100, group(25), [gesture(p)]), source)
  assert.equal(map.moving.hidden, false)
  assert.equal(map.moving.textContent, priority)
  map.draw(frame(200, group(0)), source)
  assert.equal(map.moving.textContent, 'Grup în mișcare')
  assert.equal(map.detail.hidden, true)
  map.draw(frame(300, group(25), [gesture(p)]), source)
  map.clear()
  assert.equal(map.moving.hidden, true)
  assert.notEqual(map.moving.textContent, priority)
  assert.equal(map.lens.width, 0)
  assert.equal(map.plot.width, 0)
})
