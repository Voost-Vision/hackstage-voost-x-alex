import test from 'node:test'
import assert from 'node:assert/strict'
import { MotionFocus } from '../motion.js'

const width = 960, height = 540

function pose(x, dy = 0) {
  const points = []
  const joint = (u, v) => ({ x: (x + u) / width, y: (300 + dy + v) / height })
  points[11] = joint(40, 0)
  points[12] = joint(-40, 0)
  points[13] = joint(36, -56)
  points[14] = joint(-36, -56)
  points[15] = joint(-25, -124)
  points[16] = joint(25, -124)
  return points
}

function cross(p, held = 1) {
  return { points: p.slice(13, 17).map(({ x, y }) => [x * width, y * height]), held }
}

test('the stable X keeps the lens while two jumping neighbors reverse direction', () => {
  const model = new MotionFocus()
  const still = pose(480)
  for (let i = 0; i <= 24; i++) {
    const lift = 22 * Math.sin(i * Math.PI / 3)
    const a = pose(270, lift), b = pose(690, -lift)
    const group = i % 2 ? [a, still, b] : [b, a, still]
    const result = model.observe(group, [cross(a, 5), cross(still)], width, height, 80 * i)
    if (!i) {
      assert.equal(result.focus, result.people[group.indexOf(a)])
      continue
    }
    assert.equal(result.focus, result.people[group.indexOf(still)], 'frame ' + i)
    assert.equal(result.focus.priority, true)
    assert.equal(result.crowdMoving, true)
    assert.equal(result.people[group.indexOf(a)].xActive, true)
  }
})

test('a moving X stays visible without a stable label at the top of a jump', () => {
  const model = new MotionFocus()
  const offsets = [0, -16, -24, -24, -16, 0]
  for (const [i, offset] of offsets.entries()) {
    const dancer = pose(480, offset)
    const dy = i % 2 ? 10 : -10
    const group = [pose(255, dy), dancer, pose(705, -dy)]
    const result = model.observe(group, [cross(dancer)], width, height, 60 * i)
    assert.equal(result.focus, result.people[1])
    assert.equal(result.focus.priority, false, 'frame ' + i)
    if (i) assert.equal(result.crowdMoving, true)
  }
})

test('small high-rate shoulder jitter keeps priority until the X itself moves', () => {
  const model = new MotionFocus()
  for (let i = 0; i <= 25; i++) {
    const jitter = i === 0 ? 0 : (i % 2 ? 1 : -1)
    const target = pose(480, i === 25 ? 18 : jitter)
    const dy = 20 * Math.sin(i * Math.PI / 10)
    const group = [target, pose(260, dy), pose(700, -dy)]
    const result = model.observe(group, [cross(target)], width, height, 25 * i)
    assert.equal(result.focus, result.people[0])
    assert.equal(result.focus.priority, i > 0 && i < 25, 'frame ' + i)
  }
})

test('movement expires by elapsed time even with irregular sampling', () => {
  const model = new MotionFocus()
  const speed = (t, y) => model.observe([pose(480, y)], [], width, height, t).people[0].motion
  speed(0, 28)
  assert.ok(speed(60, 0) > 1)
  assert.ok(speed(100, 0) > 0)
  assert.equal(speed(420, 0), 0)
})

test('old motion cannot follow a missing or contested pose', () => {
  const p = pose(480), far = pose(750)
  for (const interruption of [[], [far], [p, pose(490)]]) {
    const model = new MotionFocus()
    const frame = (ms, poses) => model.observe(poses, [], width, height, ms).people
    frame(0, [pose(480, 28), far])
    assert.ok(frame(60, [p, far])[0].motion > 1)
    frame(100, interruption)
    assert.equal(frame(140, [p])[0].motion, null)
    assert.equal(frame(180, [p])[0].motion, 0)
  }
})

test('a contested X discards motion accumulated before the conflict', () => {
  const model = new MotionFocus()
  const p = pose(480)
  model.observe([pose(480, 24)], [], width, height, 0)
  model.observe([p], [cross(p)], width, height, 60)
  const conflict = model.observe([p], [cross(p), cross(p)], width, height, 100)
  assert.equal(conflict.focus, null)
  assert.equal(conflict.people[0].motion, null)
  const next = model.observe([p], [cross(p)], width, height, 140)
  assert.equal(next.focus.motion, 0)
})
