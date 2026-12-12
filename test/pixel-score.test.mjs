import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'

// The delivery directory is flat. The project's Node test runner uses test/.
const root = new URL(existsSync(new URL('./pixel-score.js', import.meta.url)) ? './' : '../', import.meta.url)
const { scoreCross } = await import(new URL('pixel-score.js', root))
const { evaluate } = await import(new URL('train-pixel.mjs', root))

// Independent rasterizer for behavioral tests. Same geometry even for empty scenes.
function draw(kind, { bg = 200, cloth = 42, gain = 1, hidden = false, s = 90, tilt = 0 } = {}) {
  const width = 2 * s, height = width
  const data = new Uint8ClampedArray(width * height * 4)
  const point = (x, y) => [s * (1 + x - y * tilt), s * (0.87 + y + x * tilt)]
  const [x, y] = point(0, 0)
  const points = [point(-.52, .45), point(.48, .54), point(.39, -.3375), point(-.32, -.36)]
  const proposal = { x, y, s, points, quality: 1 }
  function disk([cx, cy], r, grey) {
    for (let j = Math.max(0, Math.ceil(cy - r)); j <= cy + r && j < height; j++) {
      for (let i = Math.max(0, Math.ceil(cx - r)); i <= cx + r && i < width; i++) {
        if ((i - cx) ** 2 + (j - cy) ** 2 > r * r) continue
        const k = 4 * (j * width + i)
        data[k] = data[k + 1] = data[k + 2] = grey * gain
        data[k + 3] = 255
      }
    }
  }
  function line(a, b, r, color = cloth) {
    for (let j = 0; j <= 3 * s; j++) {
      const t = j / (3 * s)
      disk([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], r * s, color)
    }
  }
  disk([s, s], 2 * s, bg)
  if (kind === 'decor' || kind === 'lines') {
    for (let i = 0; i < 2; i++) line(points[i], points[i+2], kind === 'lines' ? .016 : .072)
  }
  if (kind === 'V' || kind === 'lambda' || kind === 'three') {
    for (let i = 0; i < 4; i++) {
      if ((kind === 'V' && i >= 2) || (kind === 'lambda' && i < 2) || (kind === 'three' && i !== 3)) {
        line([x, y], points[i], .073)
        if (i >= 2) disk(points[i], .089 * s, 136)
      }
    }
  }
  if (kind === 'cross') {
    disk(point(0, .23), .215 * s, 126)
    for (let i = 0; i < 2; i++) {
      line(point(i ? .32 : -.32, .91), points[i], .091)
      line(points[i], points[i + 2], .072)
      disk(points[i + 2], .1 * s, 138)
    }
    if (hidden) disk([x, y], .16 * s, 113)
  }
  return [{ width, height, data }, proposal]
}

test('the pixels determine the score for an identical proposal', () => {
  const [frame, proposal] = draw('cross')
  const original = frame.data.slice()
  const score = scoreCross(frame, proposal)
  assert.ok(Number.isInteger(score) && score > 65 && score <= 100, String(score))
  assert.deepEqual(frame.data, original)
  frame.data.fill(255)
  assert.equal(scoreCross(frame, proposal), 0)
})

test('inverted contrast, scale, unequal lengths, tilt, exposure and central occlusion', () => {
  for (const [bg, cloth] of [[214, 17], [20, 230]]) {
    for (const gain of [.42, .76, 1.12]) for (const tilt of [-.35, 0, .35]) {
      for (const s of [24, 57, 110]) {
        const score = scoreCross(...draw('cross', { bg, cloth, gain, tilt, s, hidden: true }))
        assert.ok(score > 65, JSON.stringify({ bg, cloth, gain, tilt, s, score }))
      }
    }
  }
})

test('thin lines and the same thick X without arms are rejected', () => {
  for (const kind of ['lines', 'decor']) for (const s of [22, 38, 68, 122]) {
    const score = scoreCross(...draw(kind, { s }))
    assert.ok(score <= 65, JSON.stringify({ kind, s, score }))
  }
})

test('two or three branches ending at the intersection do not complete a cross', () => {
  for (const kind of ['V', 'lambda', 'three']) for (const tilt of [-.25, 0, .28]) {
    const score = scoreCross(...draw(kind, { tilt }))
    assert.ok(score <= 65, JSON.stringify({ kind, tilt, score }))
  }
})

test('smooth lighting gradients do not form ribbons', () => {
  const [frame, proposal] = draw('empty')
  for (let i = 0; i < frame.data.length; i += 4) {
    const value = (i / 4) % frame.width
    frame.data.fill(value, i, i + 3)
  }
  assert.ok(scoreCross(frame, proposal) < 10)
})

test('invalid, off-frame and transparent input cannot produce a positive score', () => {
  const [frame, proposal] = draw('cross')
  for (const bad of [null, {}, { ...proposal, s: 0 }, { ...proposal, x: NaN },
    { ...proposal, points: [[-1, 1], ...proposal.points.slice(1)] },
    { ...proposal, points: proposal.points.slice(1) },
    { ...proposal, points: proposal.points.map(() => [10, 10]) }]) {
    assert.equal(scoreCross(frame, bad), 0)
  }
  assert.equal(scoreCross(null, proposal), 0)
  assert.equal(scoreCross({ ...frame, data: frame.data.subarray(4) }, proposal), 0)
  for (let i = 3; i < frame.data.length; i += 4) frame.data[i] = 0
  assert.equal(scoreCross(frame, proposal), 0)
})

test('the decision boundary is strictly above 65', () => {
  assert.deepEqual(evaluate(() => 65, 1, 17).sleeves, { positive: true, count: 1, above65: 0 })
  assert.equal(evaluate(() => 66, 1, 17).sleeves.above65, 1)
})

test('synthetic regression suite with a separate seed, including clutter and near misses', () => {
  const rows = evaluate(scoreCross, 128, 12122026)
  let hits = 0, positives = 0, errors = 0, negatives = 0
  for (const [kind, { positive, count, above65 }] of Object.entries(rows)) {
    if (positive) {
      hits += above65
      positives += count
      assert.ok(above65 >= .90 * count, kind)
    } else {
      errors += above65
      negatives += count
      assert.ok(above65 <= (kind === 'decor' ? .16 : .06) * count, kind)
    }
  }
  assert.ok(hits >= .94 * positives)
  assert.ok(errors <= .02 * negatives)
})
