// Voost X · independent RGBA verifier. Coordinates refer to the unscaled frame.
// The score ranks single-frame candidates. It cannot verify identity, intent or duration.
// Regenerate with Node 22: node train-pixel.mjs
const WEIGHTS = [0.084049,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.000186,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,-1.930542,0.405538,-0.129599,0.828589,-0.909614,0.643056,0.278975,-0.539046,-0.136055,0.070516,0.797974,0.251751,-1.369623,-0.204195,0.483147,-0.18608,-0.388923,-0.00816,-1.487099,0.0909,0.005566,-1.212962,1.125231,-0.174037,-0.520447,0.864148,-1.950192,0.035558,0.24106,0.6527,0.614397,0.901591,-0.835722,0.194386,-1.504107,1.437838,-0.858848,-0.348003,0.042858,0.4064,-0.148647,0.737877,0.523824,-0.390622,-0.16974,-0.000516,-0.000005,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,-4.218151,-0.254365,-0.111083,-0.30761,-0.348539,0.241446,-0.503925,-3.219726,-0.30071,1.240257,1.351815,0.31425,1.499612,-0.493849,0.041534,-1.318881,-0.541664,1.928051,3.132593,-0.032837,1.445207,0.789455,1.950998,0.113652,0.311501,0.476633,-0.329875,-1.046705,-0.160079,-0.500659,0.852747,-0.659851,-0.442586,1.173211,0.847367,-0.234081,-0.44016,1.90445,0.024471,-1.79924,0.576864,1.435136,0.706094,-1.019283,0.360471,-1.63526,0.004862,-0.28518,0.529962,-1.021674,0.18188,0.704532,-0.760945,1.293224,0.017751,1.418185,0.11635,-0.547515,-0.110105,1.215393,-0.059265,0.379716,-0.252826,-2.025378,-0.690272,0.076392,-1.056487,-0.130877,-1.249899,0.13506,0.639642,-0.930836,-0.026947,0.740197,0.456127,0.436044,0.466784,-0.457312,-0.628574,-0.774636,-0.305411,-0.425581,-1.171659,0.285522,-0.432044,0.229074,0.437446,0.369682,-0.6807,-0.007615,0.102424,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1.451662,0.200586,0.643508,-0.198183,0.94333,0.209315,0.87822,1.44303,-0.23716,0.118028,-0.423641,0.1146,0.866775,0.560334,-0.149578,0.768065,0.034247,-0.129547,1.038782,0.462071,0.107837,0.505918,-1.488692,-0.184167,0.065859,-0.78743,2.338654,0.583866,-1.094011,-0.857999,-0.965961,-0.570887,-0.599553,-0.514825,1.521164,-0.003587,-0.851952,0.459261,0.195705,0.344367,0.272721,-0.272039,0.671343,1.211957,-0.103181,-4.342878,0.314966,-0.312628,0.543804,-2.058764,-0.246594,1.119695,-0.543063,0.175994,0.079847,1.474456,0.160494,-1.950349,-0.325912,1.241797,0.146108,-0.871579,1.028812,-6.088215,-0.508035,0.290076,-0.483808,-0.95455,-1.119675,0.12039,0.425417,-1.363357,0.085527,-0.708654,0.400976,-0.450047,-0.003846,0.24881,1.006944,-0.190298,2.466792,0.730873,-1.637506,0.830646,0.256778,0.405247,0.466728,0.960915,-0.05651,0.227507,0.142597,-0.001146,-0.000062,-0.000003,0,-0.000001,-0.000007,0,0,0,0,0,0,-0.000044,-0.000014,-0.000003,0,0,0,0,0,0,0,0,0,-0.000001,-0.000012,0,0,0,0,0,0,0,0,0,0,-0.000001,0,0,0,-0.000061,-0.000029,-0.000015,0]

function valid(frame, proposal) {
  if (!frame || !proposal) return false
  const { width, height, data } = frame
  const { x, y, s, points } = proposal
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2 ||
      data?.length !== width * height * 4 || data.BYTES_PER_ELEMENT !== 1 ||
      !Number.isFinite(s) || s < 8 || s > 2 * Math.max(width, height) ||
      !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x >= width || y < 0 || y >= height ||
      !Array.isArray(points) || points.length !== 4) return false
  for (const p of points) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) ||
        p[0] < 0 || p[0] >= width || p[1] < 0 || p[1] >= height) return false
    const d = Math.hypot(p[0] - x, p[1] - y) / s
    if (d < .10 || d > 2) return false
  }
  const [a, b, c, d] = points
  if (b[0] <= a[0] || c[0] <= d[0] || a[1] <= c[1] || b[1] <= d[1]) return false
  for (const [u, v] of [[a, c], [b, d]]) {
    const dx = v[0] - u[0], dy = v[1] - u[1]
    if (Math.abs(dx * (y - u[1]) - dy * (x - u[0])) > .16 * s * Math.hypot(dx, dy) ||
        (u[0] - x) * (v[0] - x) + (u[1] - y) * (v[1] - y) >= 0) return false
  }
  return true
}

// Bilinear sampling in RGB keeps isoluminant boundaries. Clamp at the frame edge
// so that padding a crop cannot manufacture a silhouette.
function read(frame, x, y, buf, i) {
  const { data, width, height } = frame
  x = Math.max(0, Math.min(width - 1, x))
  y = Math.max(0, Math.min(height - 1, y))
  const ix = Math.min(x | 0, width - 2), iy = Math.min(y | 0, height - 2)
  const p = 4 * (iy * width + ix), q = p + 4 * width
  const fx = x - ix, fy = y - iy
  const a = (1 - fx) * (1 - fy) * data[p + 3] / 255
  const b = fx * (1 - fy) * data[p + 7] / 255
  const c = (1 - fx) * fy * data[q + 3] / 255
  const d = fx * fy * data[q + 7] / 255
  for (let k = 0; k < 3; k++) buf[i + k] =
    a * data[p + k] + b * data[p + 4 + k] + c * data[q + k] + d * data[q + 4 + k]
}

function diff(buf, i, j) {
  return (Math.abs(buf[i] - buf[j]) + Math.abs(buf[i + 1] - buf[j + 1]) +
    Math.abs(buf[i + 2] - buf[j + 2])) / 3
}

// A ribbon needs contrast on BOTH flanks and a coherent interior. Search a small
// range of offsets and widths, independently of the sign of either edge.
function section(row, at) {
  let best = 0, width = 0, offset = 0
  for (let k = -3; k <= 3; k++) {
    const mid = at + k * 3
    for (let w = 2; w <= 5; w++) {
      const inside = diff(row, mid, mid - w * 3) + diff(row, mid, mid + w * 3)
      const flank = w * 6 + 3
      const left = diff(row, mid, mid - flank), right = diff(row, mid, mid + flank)
      // A linear ramp gives zero excess. The two sides can still have
      // different colors when a sleeve crosses a face or another sleeve.
      const excess = Math.max(0, left + right - diff(row, mid - flank, mid + flank))
      const edge = .43 * excess + .14 * Math.min(left, right)
      const score = edge / (edge + inside + 12) * (1 - .075 * Math.abs(k))
      if (score > best) { best = score; width = w / 5; offset = k }
    }
  }
  return [best, width, offset]
}

function ray(frame, { x, y, s }, [ex, ey], buf) {
  const length = Math.hypot(ex - x, ey - y)
  const ux = (ex - x) / length, uy = (ey - y) / length
  let band = 0, broad = 0, edge = 0, rough = 0, narrow = 0, jitter = 0
  let tip = 0, continuation = 0, change = 0, cap = 0, last = 0
  // Each row has 29 samples, spaced at 2% of the proposal scale.
  for (let j = 0; j < 14; j++) {
    const r = j < 8 ? length * (.30 + j * .085) :
      length + s * (j <= 10 ? (j - 9) * .058 : .16 + (j - 11) * .095)
    const at = j * 87 + 42
    for (let k = -14; k <= 14; k++) {
      const t = k * .02 * s
      read(frame, x + ux * r - uy * t, y + uy * r + ux * t, buf, at + k * 3)
    }
    const [strength, width, offset] = section(buf, at)
    const across = (diff(buf, at, at - 24) + diff(buf, at, at + 24)) * .5
    if (j < 8) {
      band += strength
      broad += strength * width
      edge += across
      narrow += .5 * (diff(buf, at, at - 6) + diff(buf, at, at + 6))
      if (j) {
        rough += diff(buf, at, at - 87)
        jitter += Math.abs(offset - last)
      }
      last = offset
    } else if (j <= 10) {
      tip += strength
      change += diff(buf, at, 5 * 87 + 42)
    } else {
      continuation += strength
      cap += diff(buf, at, 9 * 87 + 42)
    }
  }
  const contrast = edge / 8
  return [band / 8, broad / 8, edge / (edge + narrow * 2 + 96),
    rough / (rough + edge + 96), jitter / 42, tip / 3, continuation / 3,
    change / (change + 3 * contrast + 36), cap / (cap + 3 * contrast + 36),
    contrast / (contrast + 20)]
}

// Below each elbow, look for a turn away from the straight continuation of a bar.
// The sweep allows the body to be offset or partially hidden.
function context(frame, { x, s, points }, buf) {
  let below = 0, turn = 0, connection = 0
  for (let side = 0; side < 2; side++) {
    const [ex, ey] = points[side]
    const sign = side ? -1 : 1
    read(frame, ex, ey, buf, 0)
    // Prefer a continuous bend into the upper arm over an unrelated object
    // somewhere below the elbow. Score whole paths before taking a maximum.
    let bend = 0
    for (let k = -2; k <= 5; k++) {
      let path = 0
      for (let j = 0; j < 4; j++) {
        const d = s * (.105 + .055 * j)
        const u = ex + sign * .22 * k * d
        read(frame, u, ey + d, buf, 3)
        read(frame, ex - sign * s * .23, ey + d, buf, 6)
        const outside = diff(buf, 3, 6)
        path += outside / (outside + diff(buf, 0, 3) * 2 + 12)
      }
      bend = Math.max(path, bend)
    }
    connection += bend
    for (let j = 0; j < 4; j++) {
      const y = ey + s * (.14 + .09 * j)
      read(frame, ex - sign * s * .26, y, buf, 3)
      let best = 0
      for (let k = -1; k <= 4; k++) {
        read(frame, ex + sign * s * k * .065, y, buf, 6)
        const edge = diff(buf, 3, 6)
        best = Math.max(best, edge / (edge + diff(buf, 0, 6) + 15))
      }
      read(frame, x, y, buf, 6)
      const delta = diff(buf, 3, 6)
      below += delta / (delta + 24)
      turn += best
    }
  }
  return [below / 8, turn / 8, connection / 8]
}

// Shared by offline training and inference. quality is deliberately excluded:
// even a perfect geometric fit has to be supported by this frame.
export function crossFeatures(frame, proposal) {
  const buf = new Float32Array(14 * 87)
  const rays = proposal.points.map(p => ray(frame, proposal, p, buf))
  const f = context(frame, proposal, buf)
  for (let k = 0; k < rays[0].length; k++) {
    const a = rays[0][k], b = rays[1][k], c = rays[2][k], d = rays[3][k]
    f.push((a + b) / 2, (c + d) / 2, Math.min(a, b, c, d), Math.abs(a - b) + Math.abs(c - d))
  }
  return f
}

export function scoreCross(frame, proposal) {
  if (!valid(frame, proposal)) return 0
  const f = crossFeatures(frame, proposal)
  // Feature 5 is the weakest of the four mean ribbon responses.
  if (f[5] < .12) return 0
  let margin = WEIGHTS[0]
  for (let i = 1; i < WEIGHTS.length;) {
    const output = WEIGHTS[i++]
    let hidden = WEIGHTS[i++]
    for (let k = 0; k < f.length; k++) hidden += f[k] * WEIGHTS[i++]
    margin += output * Math.max(0, hidden)
  }
  return Math.round(100 / (1 + Math.exp(-margin)))
}
