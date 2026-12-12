import test from 'node:test'
import assert from 'node:assert/strict'
import { findCrosses } from '../pixel-search.js'

// All pixels and reference coordinates are generated here. No video, model or DOM.
function scene(bg = [40, 47, 54], width = 960, height = 540) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = bg[0]
    data[i + 1] = bg[1]
    data[i + 2] = bg[2]
    data[i + 3] = 255
  }
  return { width, height, data }
}

function stroke({ width, height, data }, [x, y], [u, v], radius, rgb) {
  const dx = u - x, dy = v - y
  const square = dx * dx + dy * dy || 1
  const bottom = Math.min(height - 1, Math.ceil(Math.max(y, v) + radius))
  const right = Math.min(width - 1, Math.ceil(Math.max(x, u) + radius))
  for (let j = Math.max(0, Math.floor(Math.min(y, v) - radius)); j <= bottom; j++) {
    for (let i = Math.max(0, Math.floor(Math.min(x, u) - radius)); i <= right; i++) {
      const t = Math.max(0, Math.min(1, ((i - x) * dx + (j - y) * dy) / square))
      if ((i - x - dx * t) ** 2 + (j - y - dy * t) ** 2 <= radius * radius) {
        data.set(rgb, 4 * (j * width + i))
      }
    }
  }
}

function cross(frame, x, y, s, { a = 45, b = 45, top = 0.75, r = 0.095,
  colors = [[212, 177, 80], [140, 171, 210]] } = {}) {
  const point = (side, angle, reach) => [x + side * reach * s / 2,
    y + reach * s / 2 * Math.tan(angle * Math.PI / 180)]
  const points = [point(-1, a, 1), point(1, b, 1), point(-1, a, -top), point(1, b, -top)]
  stroke(frame, points[0], points[2], s * r, colors[0])
  stroke(frame, points[1], points[3], s * r, colors[1])
  return points
}

test('one visible X yields its intersection and ordered elbow and hand estimates', () => {
  const frame = scene()
  const points = cross(frame, 437, 264, 196)
  const [hit] = findCrosses(frame)
  assert.ok(hit)
  assert.ok(Math.hypot(hit.x - 437, hit.y - 264) < 14)
  assert.ok(Math.abs(hit.s - 196) < 44)
  assert.equal(hit.points.length, 4)
  for (const [i, [x, y]] of hit.points.entries()) {
    assert.ok(Math.hypot(x - points[i][0], y - points[i][1]) < 40)
  }
  assert.ok(hit.quality > 0 && hit.quality <= 1)
})

test('a V, a single diagonal, flat frames and a rectangle give no proposals', () => {
  const frame = scene()
  const white = [230, 230, 230]
  assert.deepEqual(findCrosses(frame), [])
  stroke(frame, [483, 345], [299, 125], 27, white)
  assert.deepEqual(findCrosses(frame), [])
  stroke(frame, [483, 345], [662, 125], 27, white)
  assert.deepEqual(findCrosses(frame), [])
  const box = scene()
  for (let y = 110; y < 360; y++) box.data.fill(255, 4 * (y * 960 + 300), 4 * (y * 960 + 580))
  assert.deepEqual(findCrosses(box), [])
})

test('inverted contrast at both ends of the scale range', () => {
  for (const [s, a, b] of [[45, 45, 45], [816, 26, 29]]) {
    const frame = scene([239, 230, 219])
    cross(frame, 473, 236, s, { a, b, colors: [[28, 38, 48], [28, 38, 48]] })
    const hits = findCrosses(frame)
    assert.equal(hits.length, 1)
    assert.ok(Math.hypot(hits[0].x - 473, hits[0].y - 236) < s * 0.1)
    assert.ok(Math.abs(hits[0].s - s) < s * 0.22, `expected ${s}, got ${hits[0].s}`)
  }
})

function texture(frame, seed = 12122026) {
  const {data} = frame
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const noise = ((seed >>> 24) - 128) * 0.30
    for (let j = 0; j < 3; j++) data[i+j] += noise
  }
  return frame
}

function group() {
  const frame = scene([160, 157, 145])
  const colors = [[52, 50, 62], [65, 81, 92]]
  const hands = cross(frame, 344, 220, 246, {a: 30, b: 55, colors, top: 0.55})
  stroke(frame, hands[2], hands[2], 31, [220, 193, 169])
  const [x,y] = hands[3]
  stroke(frame, [x, y], [x-10,y-12], 26, [220, 193, 169])
  for (let i = 0; i < 4; i++) {
    stroke(frame, [x-26+10*i,y-20], [x-48+14*i,y-56], 4, [220, 193, 169])
  }
  cross(frame, 110, 150, 73, {a: 54, b: 37, colors})
  cross(frame, 725, 235, 305, {a: 48, b: 35, colors})
  return texture(frame)
}

test('inclined sleeves, fist, open hand and two nearby Xs in texture', () => {
  const frame = group()
  const original = frame.data.slice()
  const hits = findCrosses(frame)
  assert.deepEqual(frame.data, original)
  assert.deepEqual(findCrosses(frame), hits)
  for (const [x, y, s] of [[344, 220, 246], [110, 150, 73], [725, 235, 305]]) {
    const near = hits.filter(h => Math.hypot(h.x - x, h.y - y) < s * 0.12)
    assert.equal(near.length, 1, `one local proposal at ${x}, ${y}`)
    assert.ok(Math.abs(near[0].s - s) < 0.25 * s)
  }
})

test('the crossing can be occluded and coordinates stay in the original frame', () => {
  const frame = scene([40, 47, 54], 641, 359)
  cross(frame, 448, 169, 178, { a: 42, b: 50, top: 0.9 })
  stroke(frame, [448, 169], [448, 169], 32, [40, 47, 54])
  const [hit] = findCrosses(frame)
  assert.ok(hit && Math.hypot(hit.x - 448, hit.y - 169) < 14)
  assert.ok(Math.abs(hit.s - 178) < 46)
})

test('the eight highest ranked proposals stay distinct and in bounds', () => {
  const frame = scene()
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < 4; i++) cross(frame, 120 + i * 230, 100 + j * 170, 84)
  }
  const hits = findCrosses(frame)
  assert.equal(hits.length, 8)
  for (const [i, h] of hits.entries()) {
    assert.ok(h.quality > 0 && h.quality <= (hits[i - 1]?.quality ?? 1))
    for (const other of hits.slice(0, i)) assert.ok(Math.hypot(h.x - other.x, h.y - other.y) > 85)
    const [[lx, ly], [rx, ry], [ax, ay], [bx, by]] = h.points
    assert.ok(lx < h.x && bx < h.x && rx > h.x && ax > h.x)
    assert.ok(ly > h.y && ry > h.y && ay < h.y && by < h.y)
    for (const [x, y] of h.points) assert.ok(x >= 0 && x < 960 && y >= 0 && y < 540)
  }
})

test('repeating texture and random grain alone are insufficient', () => {
  const frame = scene()
  assert.deepEqual(findCrosses(texture(frame)), [])
  for (let y = 0; y < frame.height; y++) {
    for (let x = 0; x < frame.width; x++) {
      const i = (y * frame.width + x) * 4
      frame.data.fill((((x >> 3) + (y >> 3)) % 2) * 255, i, i + 3)
    }
  }
  assert.deepEqual(findCrosses(frame), [])
})

test('960 x 540 textured group, steady-state CPU time per frame', t => {
  const frame = group()
  for (let i = 0; i < 12; i++) findCrosses(frame)
  const times = []
  const start = process.cpuUsage()
  for (let i = 0; i < 48; i++) {
    const before = performance.now()
    findCrosses(frame)
    times.push(performance.now() - before)
  }
  const cpu = process.cpuUsage(start)
  const mean = (cpu.user + cpu.system) / (1000 * times.length)
  times.sort((a, b) => a - b)
  t.diagnostic(`CPU mean ${mean.toFixed(2)} ms, wall p50 ${times[24].toFixed(2)} ms, p95 ${times[45].toFixed(2)} ms`)
  assert.ok(mean < 20, `CPU budget exceeded: ${mean.toFixed(2)} ms`)
})
