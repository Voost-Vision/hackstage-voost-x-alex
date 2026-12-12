// Original procedural data + a small ReLU classifier, offline on Node 22.
// node train-pixel.mjs         regenerate only the WEIGHTS line in pixel-score.js
// node train-pixel.mjs --check verify it byte for byte without writing
// node train-pixel.mjs --eval  evaluate the shipped model only
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { crossFeatures } from './pixel-score.js'

const TRAIN = 0x121226a1
const EVAL = 0x121226f7
const TRAIN_SIZE = 16384
const negatives = ['empty', 'torso', 'phone', 'window', 'grid', 'thin', 'pole',
  'parallel', 'v', 'single', 'decor', 'bars', 'clap', 'clutter', 'fork', 'triangle', 'missing']
// Oversample near misses to avoid rewarding an isolated, perfectly centered X.
const hard = ['decor', 'decor', 'decor', 'thin', 'fork', 'missing', 'triangle',
  'window', 'clutter', 'clap', 'bars', 'decor', 'thin', 'missing', 'grid']
const positives = ['sleeves', 'short', 'covered', 'tilted']

function random(seed) {
  return (a = 0, b = 1) => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return a + (b - a) * (seed >>> 0) / 4294967296
  }
}

// Draw into RGBA first. Neither rendering parameters nor labels enter crossFeatures.
function scene(rand, kind) {
  const size = 96, data = new Uint8ClampedArray(size * size * 4)
  const frame = { width: size, height: size, data }
  const s = rand(19, 46), x = rand(44, 52), y = rand(36, 44)
  const tilt = rand(-1, 1) * (kind === 'tilted' ? .50 : .32)
  const point = (u, v) => [x + s * (u - tilt * v), y + s * (v + tilt * u)]
  const slope = rand(.56, 1.27), split = rand(.42, .58)
  const a = rand(.22, .52), b = rand(.22, .52), other = slope * rand(.75, 1.25)
  const ends = [point(-split, slope * split), point(1 - split, other * (1 - split)),
    point(a, -slope * a), point(-b, -other * b)]
  const jitter = rand(0, .068) * s
  const shift = ([u, v]) => [u + rand(-jitter, jitter), v + rand(-jitter, jitter)]
  const [px, py] = shift([x, y])
  const proposal = { x: px, y: py, s: s * rand(.84, 1.17), points: ends.map(shift), quality: rand() }
  const rgb = g => [g + rand(-24, 24), g + rand(-24, 24), g + rand(-24, 24)]
  const background = rand(20, 235)
  const bg = rgb(background)
  const cloth = rgb(background + (background < 128 ? 1 : -1) * rand(32, 165))
  const flesh = rand() < .28 ? cloth : rgb(rand(48, 230))
  const blur = rand(.35, 1.95)
  const radius = rand(.049, .114)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = bg[0]; data[i + 1] = bg[1]; data[i + 2] = bg[2]; data[i + 3] = 255
  }

  // Variable-radius capsules also cover disks, blurred edges and foreshortening.
  function stroke([ax, ay], [bx, by], r, color, endRadius = r) {
    const dx = bx - ax, dy = by - ay, den = dx * dx + dy * dy || 1
    const pad = Math.max(r, endRadius) * s + blur
    const top = Math.max(0, Math.floor(Math.min(ay, by) - pad))
    const left = Math.max(0, Math.floor(Math.min(ax, bx) - pad))
    const bottom = Math.min(size, Math.ceil(Math.max(ay, by) + pad))
    const right = Math.min(size, Math.ceil(Math.max(ax, bx) + pad))
    for (let j = top; j < bottom; j++) for (let i = left; i < right; i++) {
      const t = Math.max(0, Math.min(1, ((i - ax) * dx + (j - ay) * dy) / den))
      const dist = Math.sqrt((i - ax - t * dx) ** 2 + (j - ay - t * dy) ** 2)
      const opacity = Math.min(1, .5 + (s * (r + (endRadius - r) * t) - dist) / blur)
      if (opacity <= 0) continue
      const k = (j * size + i) * 4
      for (let c = 0; c < 3; c++) data[k + c] += opacity * (color[c] - data[k + c])
    }
  }
  function box(cx, cy, w, h, r) {
    const p = [[cx-w, cy-h], [cx+w, cy-h], [cx+w, cy+h], [cx-w, cy+h]]
    for (let i = 0; i < 4; i++) stroke(p[i], p[(i+1)%4], r, cloth)
  }
  if (kind === 'clutter' || (kind !== 'empty' && rand() < .39)) {
    const count = kind === 'clutter' ? 22 : rand(1, 8)
    for (let k = 0; k < count; k++) {
      const u = rand(0, size), v = rand(0, size)
      stroke([u, v], [u + rand(-35, 35), v + rand(-40, 40)], rand(.02, .22), rgb(rand(8, 245)))
    }
  }
  const isArm = positives.includes(kind) || ['clap', 'v', 'parallel', 'single'].includes(kind)
  if (kind === 'torso' || (isArm && rand() < .87) || (kind !== 'empty' && rand() < .21)) {
    const head = rand(-.07, .58), offset = rand(-.11, .11)
    stroke(point(offset, head + .65), point(offset, 1.45), rand(.28, .52), rand() < .5 ? cloth : rgb(rand(10, 230)))
    stroke(point(offset, head), point(offset, head + .11), rand(.15, .26), flesh)
  }
  if (kind === 'fork' || kind === 'triangle' || kind === 'missing') {
    const omit = Math.floor(rand() * 4)
    for (let i = 0; i < 4; i++) {
      if (kind === 'fork' ? i < 2 : kind === 'triangle' ? i >= 2 : i === omit) continue
      stroke([x,y], ends[i], radius, cloth)
      if (i >= 2) stroke(ends[i], ends[i], radius * 1.24, flesh)
      else if (rand() < .7) stroke(ends[i], point(i ? .34 : -.34, .94), radius, cloth)
    }
  } else if (isArm) {
    const elbows = ends.slice(0, 2), tips = ends.slice(2)
    if (kind === 'v') { tips[0] = point(-.67, -.49); tips[1] = point(.67, -.49) }
    if (kind === 'parallel') {
      tips[0] = point(-.27, -.55); tips[1] = point(.52, -.53)
    }
    if (kind === 'clap') { tips[0] = point(-.045, -.07); tips[1] = point(.045, -.07) }
    const attached = rand() < .96
    const front = rand() < .5 ? 1 : 0
    for (const i of [front, 1 - front]) {
      if (kind === 'single' && i === front) continue
      const r = radius * rand(.9, 1.15)
      const sleeve = kind === 'short' ? flesh : cloth
      if (attached) stroke(point((i ? 1 : -1) * rand(.23, .48), rand(.65, 1.18)), elbows[i], r * 1.24, sleeve, r)
      stroke(elbows[i], tips[i], r, sleeve, r * rand(.58, 1.02))
      const k = rand(.066, .137)
      stroke(tips[i], shift(tips[i]), k, flesh)
    }
    if (kind === 'covered') stroke(point(-.04, .02), point(.04, -.03), rand(.08, .2), rgb(rand(20, 229)))
  } else if (['thin', 'decor', 'bars', 'pole'].includes(kind)) {
    const r = kind === 'thin' ? rand(.006, .026) : radius
    const extend = p => [x + (p[0] - x) * 2.6, y + (p[1] - y) * 2.6]
    const p = kind === 'bars' ? ends.map(extend) : ends
    stroke(p[0], p[2], r, cloth)
    if (kind !== 'pole') stroke(p[1], p[3], r, cloth)
  } else if (kind === 'window' || kind === 'phone' || kind === 'grid') {
    const phone = kind === 'phone', w = s * (phone ? .16 : .55), h = s * (phone ? .29 : .51)
    const r = rand(.016, .065)
    box(x, y, w, h, r)
    if (phone) {
      stroke([x,y-h+w], [x,y+h-w], .15, rgb(rand(5, 245)))
      stroke(ends[0], [x-w,y], radius, flesh)
      stroke(ends[1], [x+w,y], radius, flesh)
    } else {
      const n = kind === 'window' ? 1 : 5
      for (let i = 1 - n; i < n; i++) {
        const u = x + w * i / n, v = y + h * i / n
        stroke([u,y-h], [u,y+h], r, cloth)
        stroke([x-w,v], [x+w,v], r, cloth)
      }
    }
  }
  const gain = rand(.48, 1.24), bias = rand(-15, 30), gradient = rand(-.65, .65), noise = rand(0, 10)
  for (let j = 0, k = 0; j < size; j++) for (let i = 0; i < size; i++, k += 4) {
    const light = bias + (i + j - size) * gradient + rand(-noise, noise)
    for (let c = 0; c < 3; c++) data[k + c] = data[k + c] * gain + light
  }
  return { frame, proposal }
}

// Fixed order, seed and batch size. Binary cross-entropy, Adam and L2 decay.
// Each hidden unit stores [output coefficient, bias, input coefficients...].
function train() {
  const rand = random(TRAIN), rows = []
  const negTrain = negatives.concat(hard)
  for (let i = 0; i < TRAIN_SIZE; i++) {
    const target = i % 2, types = target ? positives : negTrain
    const { frame, proposal } = scene(rand, types[(i >> 1) % types.length])
    rows.push({ inputs: crossFeatures(frame, proposal), target })
  }
  const stride = rows[0].inputs.length + 2, units = 10
  const w = Float64Array.from({ length: 1 + units * stride }, () => rand(-.25, .25))
  const g = new Float64Array(w.length), m = g.slice(), v = g.slice()
  const h = new Float64Array(units)
  const batch = 64
  let step = 0
  for (let epoch = 0; epoch < 32; epoch++) {
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      const tmp = rows[i]; rows[i] = rows[j]; rows[j] = tmp
    }
    for (let i = 0; i < rows.length; i++) {
      const { inputs, target } = rows[i]
      let z = w[0]
      for (let u = 0, p = 1; u < units; u++, p += stride) {
        let a = w[p + 1]
        for (let j = 0; j < inputs.length; j++) a += inputs[j] * w[p + 2 + j]
        h[u] = Math.max(0, a)
        z += w[p] * h[u]
      }
      const error = 1 / (1 + Math.exp(-z)) - target
      g[0] += error
      for (let u = 0, p = 1; u < units; u++, p += stride) {
        if (h[u] === 0) continue
        g[p] += error * h[u]
        const d = error * w[p]
        g[p + 1] += d
        for (let j = 0; j < inputs.length; j++) g[p + 2 + j] += d * inputs[j]
      }
      if ((i + 1) % batch) continue
      step++
      const rate = .009 * Math.sqrt(1 - .999 ** step) / (1 - .9 ** step)
      for (let k = 0; k < w.length; k++) {
        const d = g[k] / batch + .00006 * w[k]
        m[k] = .9 * m[k] + .1 * d
        v[k] = .999 * v[k] + .001 * d * d
        w[k] -= rate * m[k] / (Math.sqrt(v[k]) + 1e-8)
        g[k] = 0
      }
    }
  }
  if (!w.every(Number.isFinite)) throw Error('Training diverged')
  return Array.from(w, n => +n.toFixed(6))
}

export function evaluate(score, count = 128, seed = EVAL) {
  const rand = random(seed)
  const result = {}
  for (const kind of [...positives, ...negatives]) {
    const row = { positive: positives.includes(kind), count, above65: 0 }
    for (let i = 0; i < count; i++) {
      const { frame, proposal } = scene(rand, kind)
      const value = score(frame, proposal)
      if (!Number.isInteger(value) || value < 0 || value > 100) throw Error('Invalid score')
      if (value > 65) row.above65++
    }
    result[kind] = row
  }
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = new URL('./pixel-score.js', import.meta.url)
  const mode = process.argv[2]
  if (mode && !['--check', '--eval'].includes(mode)) throw Error('Use --check, --eval or no flags')
  if (mode !== '--eval') {
    const source = readFileSync(file, 'utf8')
    const marker = /^const WEIGHTS = \[.*\]$/m
    if (!marker.test(source)) throw Error('Missing WEIGHTS line')
    const next = source.replace(marker, 'const WEIGHTS = ' + JSON.stringify(train()))
    if (mode === '--check' && source !== next) throw Error('Model differs from deterministic training')
    if (next !== source) writeFileSync(file, next)
    console.log('Training seed', TRAIN, '·', TRAIN_SIZE, 'images ·', next === source ? 'byte-identical' : 'updated')
  }
  const { scoreCross } = await import('./pixel-score.js?evaluation')
  console.log('Synthetic evaluation seed', EVAL)
  const times = []
  const rows = evaluate((frame, proposal) => {
    const start = performance.now()
    const score = scoreCross(frame, proposal)
    times.push(performance.now() - start)
    return score
  }, 256)
  console.table(rows)
  for (const positive of [true, false]) {
    const group = Object.values(rows).filter(r => r.positive === positive)
    const total = group.reduce((n, r) => n + r.count, 0)
    const hits = group.reduce((n, r) => n + r.above65, 0)
    console.log(positive ? 'True positives' : 'False positives', hits, '/', total)
  }
  times.sort((a, b) => a - b)
  const mean = times.reduce((a, b) => a + b, 0) / times.length
  console.log('Elapsed ms per proposal, mean', mean.toFixed(3),
    'p95', times[Math.floor(.95 * times.length)].toFixed(3))
}
