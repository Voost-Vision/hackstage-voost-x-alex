import {findCrosses} from './pixel-search.js'
import {scoreCross} from './pixel-score.js'

// In the wide frame, s is the elbow span. Include all four endpoints even
// when projection shortens this span, and leave room below for the torso.
function upperBody({width, height}, {x, y, s, points}) {
  let half = s, top = y - .85 * s, bottom = y + 1.7 * s
  for (const [px, py] of points) {
    half = Math.max(half, Math.abs(px - x) + .4 * s)
    top = Math.min(top, py - .4 * s)
    bottom = Math.max(bottom, py + s)
  }
  const left = Math.max(0, Math.floor(x - half))
  const right = Math.min(width, Math.ceil(x + half + 1))
  const first = Math.max(0, Math.floor(top))
  return {x: left, y: first, width: right - left, height: Math.min(height, Math.ceil(bottom + 1)) - first}
}

// Native pixels only. The operator can enlarge this region independently
// of the wide view, without interpolating the input to the second search.
function crop(frame, {x, y, width, height}) {
  const data = new Uint8ClampedArray(width * height * 4)
  const stride = 4 * width
  for (let j = 0; j < height; j++) {
    const start = 4 * ((y + j) * frame.width + x)
    data.set(frame.data.subarray(start, start + stride), j * stride)
  }
  return {width, height, data}
}

// PixelAlert separates simultaneous centers by at least .25 * (s1 + s2).
// Staying inside .24 * s keeps the two search areas disjoint in wide pixels.
// Compare the ordered elbow and wrist vectors relative to each intersection.
function match(image, rect, event) {
  let nearest = null, distance = .24 * event.s
  for (const p of findCrosses(image)) {
    const d = Math.hypot(rect.x + p.x - event.x, rect.y + p.y - event.y)
    if (d > distance || Math.max(event.s, p.s) > 1.55 * Math.min(event.s, p.s)) continue
    const agrees = p.points.every(([x, y], i) => {
      const [ex, ey] = event.points[i]
      return Math.hypot((x - p.x) / p.s - (ex - event.x) / event.s,
        (y - p.y) / p.s - (ey - event.y) / event.s) <= .36
    })
    if (agrees) {
      nearest = p
      distance = d
    }
  }
  return nearest
}

function review(frame, ms, {event, rect}) {
  const image = crop(frame, rect)
  const hit = match(image, rect, event)
  const score = hit ? scoreCross(image, hit) : null
  return {event, image, score, ms, confirmed: score > 65, rect}
}

// Compare the entire picture once per batch, even when the camera recycles
// its buffer. A still gesture is allowed to have movement elsewhere.
function fingerprint(data) {
  const bytes = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let hash = 0
  for (let i = 0; i < bytes.byteLength; i += 4) {
    hash = Math.imul(((hash << 7) | (hash >>> 25)) ^ bytes.getUint32(i, true), 0x9e3779b1)
  }
  return hash
}

const limitMs = 600

export class PixelZoom {
  #pending
  #latest = -Infinity

  reset() {
    this.#pending = undefined
    this.#latest = -Infinity
  }

  // Capture timestamps, in milliseconds. One batch per picture. Only the
  // caller owns the returned crops, no camera buffer survives this call.
  observe(frame, ms, events = []) {
    if (!Number.isFinite(ms) || ms < 0 || ms <= this.#latest) return []
    this.#latest = ms
    const prior = this.#pending
    if (!prior && !events.length) return []

    const {width, height, data} = frame ?? {}
    const valid = Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) &&
      height > 0 && ArrayBuffer.isView(data) && data.BYTES_PER_ELEMENT === 1 &&
      data.length === 4 * width * height
    const results = []
    let hash
    if (prior) {
      const elapsed = ms - prior.ms
      const usable = valid && width === prior.width && height === prior.height && elapsed <= limitMs
      if (usable) hash = fingerprint(data)
      if (usable && hash !== prior.hash) {
        for (const item of prior.items) results.push(review(frame, ms, item))
      } else if (elapsed < limitMs) {
        return []
      } else {
        for (const {event, rect} of prior.items)
          results.push({event, image: null, score: null, ms, confirmed: false, rect})
      }
      this.#pending = undefined
    }

    if (valid && events.length) {
      const items = events.filter(event => event.score > 65 && event.score <= 100)
        .map(event => ({event, rect: upperBody(frame, event)}))
      if (items.length) this.#pending = {items, width, height, ms, hash: hash ?? fingerprint(data)}
    }
    return results
  }
}
