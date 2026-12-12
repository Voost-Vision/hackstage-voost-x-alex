// Pixel proposals only. Neither arm ownership nor the duration of a gesture
// can be inferred from these contours. All geometry below uses screen axes.
// The longest border probe is hypot(7.1, 2.66) at 2x resolution.
const PAD = 16
const angles = [22, 33, 45, 57, 68].map(deg => deg * Math.PI / 180)

// Box averages before subsampling keep patterned sleeves from aliasing to edges.
function reduce(frame, step) {
  const { width, height, data } = frame
  const w = Math.floor(width / step), h = Math.floor(height / step)
  const rgb = new Uint8Array(3 * w * h)
  let p = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0
      for (let j = 0; j < step; j++) {
        let i = 4 * ((y * step + j) * width + x * step)
        const end = i + step * 4
        for (; i < end; i += 4) {
          r += data[i]
          g += data[i + 1]
          b += data[i + 2]
        }
      }
      rgb[p++] = r / (step * step)
      rgb[p++] = g / (step * step)
      rgb[p++] = b / (step * step)
    }
  }
  return { w, h, rgb, step }
}

function smaller({ w, h, rgb, step }) {
  const nw = w >> 1, nh = h >> 1
  const next = new Uint8Array(nw * nh * 3)
  let k = 0
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      const i = 6 * (y * w + x)
      for (let c = i; c < i + 3; c++) {
        next[k++] = (rgb[c] + rgb[c + 3] + rgb[c + 3 * w] + rgb[c + 3 * w + 3]) >> 2
      }
    }
  }
  return { w: nw, h: nh, rgb: next, step: step * 2 }
}

// Two unsigned diagonal derivatives. Subtract their common response so a
// vertical or horizontal boundary cannot vote strongly for either diagonal.
function contours({ w, h, rgb, step }) {
  const pitch = w + 2 * PAD
  const up = new Uint8Array(pitch * (h + 2 * PAD))
  const down = new Uint8Array(up.length)
  const row = 3 * w
  for (let y = 1; y < h - 1; y++) {
    let dst = (y + PAD) * pitch + PAD + 1
    for (let x = 1; x < w - 1; x++, dst++) {
      let a = 0, b = 0
      const start = y * row + x * 3
      for (let i = start; i < start + 3; i++) {
        const dx = rgb[i + 3] - rgb[i - 3]
        const dy = rgb[i + row] - rgb[i - row]
        a = Math.max(a, Math.abs(dx + dy + rgb[i + row + 3] - rgb[i - row - 3]))
        b = Math.max(b, Math.abs(dx - dy + rgb[i - row + 3] - rgb[i + row - 3]))
      }
      if (a > b + 12) up[dst] = Math.min(255, 335 * (a - b - 12) / (a + 84))
      if (b > a + 12) down[dst] = Math.min(255, 335 * (b - a - 12) / (b + 84))
    }
  }
  return { pitch, up, down, w, h, step }
}

// Scan both sides of each half of a band. The central crossing may hide
// either band, so start beyond it. Mirroring the offsets tests the other half.
function taps(pitch, angle, sign) {
  const dx = sign * Math.cos(angle), dy = Math.sin(angle)
  const offsets = []
  for (const r of [-1.5, 1.5]) {
    for (const t of [2.8, 4.1, 5.4, 6.7]) {
      offsets.push(Math.round(t * dx - r * dy) + pitch * Math.round(t * dy + r * dx))
    }
  }
  return offsets
}

function band(e, i, o) {
  const a = e[i + o[0]] + e[i + o[1]] + e[i + o[2]] + e[i + o[3]]
  const b = e[i + o[4]] + e[i + o[5]] + e[i + o[6]] + e[i + o[7]]
  if (a + b < 185) return 0
  const c = e[i - o[0]] + e[i - o[1]] + e[i - o[2]] + e[i - o[3]]
  const d = e[i - o[4]] + e[i - o[5]] + e[i - o[6]] + e[i - o[7]]
  if (c + d < 115) return 0
  const lower = a + b + Math.min(a, b)
  const upper = c + d + Math.min(c, d)
  return lower + upper + Math.min(lower, upper)
}

function search(level, maps) {
  const { pitch, up, down } = maps
  const left = angles.map(a => taps(pitch, a, -1))
  const right = angles.map(a => taps(pitch, a, 1))
  const cols = Math.ceil(level.w / 5)
  const cells = new Array(cols * Math.ceil(level.h / 5))
  for (let y = 2; y < level.h - 2; y++) {
    let i = (y + PAD) * pitch + PAD + 2
    for (let x = 2; x < level.w - 2; x++, i++) {
      let l = 0, r = 0, a = 0, b = 0
      for (let j = 0; j < angles.length; j++) {
        const value = band(up, i, left[j])
        if (value > l) { l = value; a = j }
      }
      if (l < 970) continue
      for (let j = 0; j < angles.length; j++) {
        const value = band(down, i, right[j])
        if (value > r) { r = value; b = j }
      }
      if (r < 970) continue
      const score = l + r + Math.min(l, r)
      const cell = Math.floor(y / 5) * cols + Math.floor(x / 5)
      if (score > 4280 && (!cells[cell] || score > cells[cell].score)) {
        cells[cell] = { x, y, a: angles[a], b: angles[b], score }
      }
    }
  }
  return cells.filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 20)
}

// At the next finer resolution, fit the two borders independently. Their
// midpoint gives the correction along the normal, even for an occluded band.
function fit(e, pitch, x, y, angle, sign, zoom) {
  let best = null
  for (let j = 0; j < 11; j++) {
    const theta = 0.35 + j * 0.088
    const dx = sign * Math.cos(theta), dy = Math.sin(theta)
    let pos = 0, neg = 0, rp = 0, rn = 0
    for (let i = -7; i <= 7; i++) {
      if (Math.abs(i) < 2) continue
      const r = i * 0.38 * zoom
      const cx = x - dy * r, cy = y + dx * r
      let low = 0, high = 0
      for (let k = 0; k < 6; k++) {
        const d = (2.4 + k * 0.94) * zoom
        low += e[(Math.round(cy + d * dy) + PAD) * pitch + Math.round(cx + d * dx) + PAD]
        high += e[(Math.round(cy - d * dy) + PAD) * pitch + Math.round(cx - d * dx) + PAD]
      }
      const value = low + high + Math.min(low, high)
      if (i > 0 && value > pos) { pos = value; rp = r }
      if (i < 0 && value > neg) { neg = value; rn = r }
    }
    const score = (pos + neg + Math.min(pos, neg)) * (1 - 0.18 * Math.abs(theta - angle))
    if (!best || score > best.score) {
      best = { dx, dy, score, shift: (rp + rn) / 2, radius: (rp - rn) / 2 }
    }
  }
  return best
}

function reach(maps, e, x, y, line, half, zoom) {
  const { pitch, w, h } = maps
  const { dx, dy, radius } = line
  const nx = -dy * radius, ny = dx * radius
  let last = 0, count = 0
  for (let t = 1.8; t <= 19; t += 0.7) {
    const cx = x + dx * half * t * zoom, cy = y + dy * half * t * zoom
    if (cx < 0 || cy < 0 || cx > w - 1 || cy > h - 1) break
    const a = e[(Math.round(cy + ny) + PAD) * pitch + Math.round(cx + nx) + PAD]
    const b = e[(Math.round(cy - ny) + PAD) * pitch + Math.round(cx - nx) + PAD]
    if (a + b > 119) {
      last = t
      count++
    }
    if (t > Math.max(4, last + 1.5)) break
  }
  if (count < 2 || last < (half === 1 ? 3.1 : 2.4)) return null
  return [(x + 0.5 + last * dx * half * zoom) * maps.step - 0.5,
    (y + 0.5 + last * dy * half * zoom) * maps.step - 0.5]
}

function proposal(level, maps, seed) {
  const { up, down, pitch, step } = maps
  const zoom = level.step / step
  const sx = (seed.x + 0.5) * zoom - 0.5, sy = (seed.y + 0.5) * zoom - 0.5
  const left = fit(up, pitch, sx, sy, seed.a, -1, zoom)
  const right = fit(down, pitch, sx, sy, seed.b, 1, zoom)
  if (!left.radius || !right.radius) return null
  // Intersection of the corrected center lines in the finer map.
  const det = left.dx * right.dy - left.dy * right.dx
  const cx = sx + (left.shift * right.dx - right.shift * left.dx) / det
  const cy = sy + (left.shift * right.dy - right.shift * left.dy) / det
  const points = [
    reach(maps, up, cx, cy, left, 1, zoom),
    reach(maps, down, cx, cy, right, 1, zoom),
    reach(maps, up, cx, cy, left, -1, zoom),
    reach(maps, down, cx, cy, right, -1, zoom)
  ]
  if (points.includes(null)) return null
  const x = (cx + 0.5) * step - 0.5
  const y = (cy + 0.5) * step - 0.5
  const s = Math.hypot(points[0][0] - points[1][0], points[0][1] - points[1][1])
  const balance = Math.min(left.radius, right.radius) / Math.max(left.radius, right.radius)
  // Both the seed and the combined fits have a maximum of 108 edge votes.
  // Quality ranks local shape support, it is not a calibrated probability.
  const quality = (0.32 * seed.score + 0.68 * (left.score + right.score)) / (108 * 255)
    * (0.76 + 0.24 * balance)
  if (quality < 0.218) return null
  // Dense repeating patterns can place isolated edges under every template.
  // Compare the fitted bands with the surrounding edge activity at this scale.
  let clutter = 0, samples = 0
  for (let j = -10; j <= 10; j++) {
    const row = Math.round(cy + j * zoom)
    if (row < 1 || row >= maps.h - 1) continue
    for (let i = -10; i <= 10; i++) {
      if (Math.max(Math.abs(j), Math.abs(i)) < 7) continue
      const col = Math.round(cx + i * zoom)
      if (col < 1 || col >= maps.w - 1) continue
      const k = (row + PAD) * pitch + col + PAD
      clutter += up[k] + down[k]
      samples++
    }
  }
  if (samples > 20 && quality < 1.65 * clutter / (255 * samples)) return null
  return { x, y, s, points, quality }
}

/**
 * Up to eight proposals from one RGBA frame, in original pixel coordinates.
 * Points are screen-left elbow, screen-right elbow, upper right, upper left.
 * The scale s is the Euclidean separation of the two estimated elbows.
 */
export function findCrosses(frame) {
  const { width, height, data } = frame
  if (width < 16 || height < 16 || !data || data.length < width * height * 4) return []
  const step = Math.max(1, Math.round(Math.max(width, height) / 240))
  const candidates = []
  let level = reduce(frame, step)
  let finer = null
  while (level.w >= 10 && level.h >= 8) {
    const maps = contours(level)
    for (const seed of search(level, maps)) {
      const hit = proposal(level, finer || maps, seed)
      if (hit && hit.s >= width * 0.034 && hit.s <= width * 0.98) candidates.push(hit)
    }
    finer = maps
    level = smaller(level)
  }
  const results = []
  for (const hit of candidates.sort((a, b) => b.quality - a.quality)) {
    if (results.some(other => Math.hypot(other.x - hit.x, other.y - hit.y) <
      0.35 * Math.max(other.s, hit.s))) continue
    results.push(hit)
    if (results.length === 8) break
  }
  return results
}
