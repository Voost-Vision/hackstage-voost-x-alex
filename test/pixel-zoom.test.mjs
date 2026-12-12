import test from 'node:test'
import assert from 'node:assert/strict'
import {PixelAlert} from '../pixel-alert.js'
import {PixelZoom} from '../pixel-zoom.js'
import {findCrosses} from '../pixel-search.js'
import {scoreCross} from '../pixel-score.js'

// Synthetic upper bodies. The shoulder offset and projected arm span vary
// independently so a side view still shows all four branches.
function scene(people, light = 30) {
  const width = 640, height = 360
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = light
    data[i + 1] = 38
    data[i + 2] = 46
    data[i + 3] = 255
  }
  function bar(x, y, dx, dy, radius, value) {
    const n = Math.ceil(Math.hypot(dx, dy)) || 1
    for (let k = 0; k <= n; k++) {
      const cx = x + dx * k / n, cy = y + dy * k / n
      for (let j = Math.max(0, Math.ceil(cy - radius)); j <= Math.min(height - 1, cy + radius); j++) {
        const half = Math.sqrt(radius ** 2 - (j - cy) ** 2)
        for (let i = Math.max(0, Math.ceil(cx - half)); i <= Math.min(width - 1, cx + half); i++) {
          const index = 4 * (j * width + i)
          data.fill(value, index, index + 3)
        }
      }
    }
  }
  for (const {x, y = 124, span = 100, offset = 0, arms = true} of people) {
    bar(x + offset, y + 100, 0, 100, 35, 91)
    bar(x + offset, y + 24, 0, 14, 21, 143)
    if (!arms) continue
    for (const side of [-1, 1]) {
      const dx = side * span / 2
      bar(x + dx, y + 50, offset - dx / 2, 45, 9, 222)
      bar(x + dx, y + 50, -dx * 1.8, -90, 8, 222)
      bar(x - .8 * dx, y - 40, 0, 0, 10, 161)
    }
  }
  return {width, height, data}
}

function alertFor(people) {
  const analyzer = new PixelAlert()
  const zoom = new PixelZoom()
  let events, frame
  for (const ms of [0, 40, 80]) {
    frame = scene(people, 30 + ms / 40)
    events = analyzer.observe(frame, ms).events
    assert.equal(zoom.observe(frame, ms, events).length, 0)
  }
  assert.equal(events.length, people.length)
  return {zoom, events, frame, analyzer}
}

test('X la 45° — reanalizează doar decupajul nou și păstrează cheia evenimentului', () => {
  const person = {x: 264, span: 74, offset: 20}
  const {zoom, events, analyzer} = alertFor([person])
  const next = scene([{...person, x: 268}], 45)
  const results = zoom.observe(next, 120, analyzer.observe(next, 120).events)
  assert.equal(results.length, 1)
  const {event, image, score, ms, confirmed, rect} = results[0]
  assert.equal(event, events[0])
  assert.equal(ms, 120)
  assert.ok(confirmed && Number.isInteger(score) && score > 65 && score <= 100)
  assert.ok(findCrosses(image).some(p => scoreCross(image, p) === score))
  assert.ok(rect.width < next.width && rect.height < next.height)
  for (const [x, y] of [...event.points, [288, 228]]) {
    assert.ok(x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height)
  }
  assert.ok(image.data instanceof Uint8ClampedArray)
  assert.equal(image.width, rect.width)
  assert.equal(image.height, rect.height)
  for (let j = 0; j < rect.height; j++) {
    const start = 4 * ((rect.y + j) * next.width + rect.x)
    const row = 4 * rect.width
    assert.deepEqual(image.data.subarray(j * row, (j + 1) * row), next.data.subarray(start, start + row))
  }
  next.data.fill(0)
  assert.equal(image.data[0], 45)
  assert.equal(zoom.observe(next, 160, []).length, 0)
})

test('Profil cu ramurile vizibile — o copie înghețată nu contează, un buffer rescris da', () => {
  const person = {x: 264, span: 50, offset: 37}
  const {zoom, events, frame} = alertFor([person])
  assert.equal(zoom.observe({...frame, data: frame.data.slice()}, 120, []).length, 0)
  frame.data.set(scene([{...person, x: 266}], 40).data)
  assert.equal(zoom.observe(frame, 120, []).length, 0)
  assert.equal(zoom.observe(frame, 100, []).length, 0)
  const [result] = zoom.observe(frame, 680, [])
  assert.equal(result.event, events[0])
  assert.equal(result.confirmed, true)
  assert.equal(result.ms, 680)
})

test('Două evenimente simultane — X-ul vecinului din decupaj nu confirmă gestul dispărut', () => {
  const people = [{x: 210}, {x: 465}]
  const {zoom, events} = alertFor(people)
  const next = scene([{x: 210, arms: false}, {x: 260, span: 74, offset: 20}, people[1]], 45)
  const results = zoom.observe(next, 120, [])
  assert.equal(results.length, 2)
  const byEvent = new Map(results.map(result => [result.event, result]))
  const left = byEvent.get(events.find(e => e.x < 300))
  const right = byEvent.get(events.find(e => e.x > 300))
  assert.ok(findCrosses(left.image).some(p => scoreCross(left.image, p) > 65))
  assert.equal(left.confirmed, false)
  assert.equal(left.score, null)
  assert.equal(right.confirmed, true)
  assert.notEqual(left.image.data.buffer, right.image.data.buffer)
})

test('La expirare nu se folosește nici cadrul original, nici unul întârziat', () => {
  const {zoom, frame, events} = alertFor([{x: 210}])
  const shifted = new Uint8ClampedArray(frame.data.length + 1).subarray(1)
  shifted.set(frame.data)
  assert.equal(zoom.observe({...frame, data: shifted}, 679, []).length, 0)
  const [expired] = zoom.observe(frame, 680, [])
  assert.equal(expired.event, events[0])
  assert.equal(expired.image, null)
  assert.equal(expired.score, null)
  assert.equal(expired.confirmed, false)
  assert.ok(expired.rect.width > 0)
  assert.equal(zoom.observe(frame, 701, events).length, 0)
  const [late] = zoom.observe(scene([{x: 210}], 50), 1302, [])
  assert.equal(late.image, null)
  assert.equal(late.confirmed, false)
  assert.equal(zoom.observe(frame, 1400, []).length, 0)
})

test('Pragul strict se aplică și evenimentului inițial, și scorului local', () => {
  const people = [{x: 210}]
  const {zoom, events, frame} = alertFor(people)
  zoom.reset()
  assert.equal(zoom.observe(frame, 0, [{...events[0], score: 65}]).length, 0)
  assert.equal(zoom.observe(scene(people), 40, [{...events[0], score: 66}]).length, 0)
  // Reduce contrast below the crossing while retaining all four branches.
  const faded = scene(people, 35)
  for (let i = 4 * faded.width * 170; i < faded.data.length; i += 4) {
    if (faded.data[i] === 222) faded.data.fill(26, i, i + 3)
  }
  const [weak] = zoom.observe(faded, 80, events)
  assert.equal(weak.score, 65)
  assert.equal(weak.confirmed, false)
  const [strong] = zoom.observe(frame, 120, [])
  assert.equal(strong.event, events[0])
  assert.equal(strong.confirmed, true)
})

test('Un cadru nou fără X returnează imediat imaginea, iar reset anulează cererea', () => {
  const {zoom, events, frame} = alertFor([{x: 210}])
  const empty = scene([], 47)
  const [miss] = zoom.observe(empty, 105, [])
  assert.equal(miss.event, events[0])
  assert.equal(miss.image.data[0], 47)
  assert.equal(miss.score, null)
  assert.equal(miss.confirmed, false)
  assert.equal(zoom.observe(frame, 110, events).length, 0)
  zoom.reset()
  assert.equal(zoom.observe(empty, 115, []).length, 0)
})

test('Două X-uri vizibile la marginile cadrului au decupaje valide și confirmări distincte', () => {
  const people = [{x: 77}, {x: 560}]
  const {zoom, events} = alertFor(people)
  const next = scene(people, 36)
  const results = zoom.observe(next, 120, [])
  assert.equal(results.length, 2)
  for (const [i, {event, confirmed, rect}] of results.entries()) {
    assert.equal(event, events[i])
    assert.equal(confirmed, true)
    assert.ok(rect.x >= 0 && rect.x + rect.width <= next.width)
    assert.ok(rect.y >= 0 && rect.y + rect.height <= next.height)
  }
})
