// All geometry is in pixels, including the vertical axis.
const MAX_HISTORY = 128
const MAX_GAP_MS = 500
const WINDOW_SECONDS = 0.32
const MAX_STEPS = 12
const STEP_SECONDS = 0.08
const AMBIGUOUS = -2
const STILL = 0.30       // shoulder widths per second
const MOVING = 0.65

function visible(p) {
  return Number.isFinite(p?.x) && Number.isFinite(p.y) &&
    (p.visibility == null || p.visibility >= 0.5) &&
    (p.presence == null || p.presence >= 0.5)
}

function readPose(pose, width, height) {
  const left = pose?.[11], right = pose?.[12]
  if (!visible(left) || !visible(right)) return null
  const x = (left.x + right.x) / 2, y = (left.y + right.y) / 2
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null
  const sx = (left.x - right.x) * width, sy = (left.y - right.y) * height
  const span = Math.hypot(sx, sy)
  if (!Number.isFinite(span) || span < 1) return null

  // Weak cue for unmirrored MediaPipe input. Unknown depth gives no positive cue.
  const front = sx > 0.8 * span && Number.isFinite(left.z) && Number.isFinite(right.z)
    && Math.abs(left.z - right.z) * width < 0.5 * span
  const person = { x, y, scale: span / width, motion: null, front, xActive: false, priority: false }
  const arms = [13, 14, 15, 16].map(i => pose[i])
  return {
    person, center: { px: x * width, py: y * height, span, sx, sy },
    arms: arms.every(visible) ? arms.map(p => [p.x * width, p.y * height]) : null
  }
}

// Only isolated one-to-one edges survive. Never break a contested match by array order.
function uniquePairs(rows, columns, compatible) {
  const matches = new Array(rows.length).fill(-1)
  const used = new Uint32Array(columns.length)
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < columns.length; j++) {
      if (!compatible(rows[i], columns[j])) continue
      used[j]++
      matches[i] = matches[i] === -1 ? j : AMBIGUOUS
    }
  }
  return matches.map(j => j >= 0 && used[j] > 1 ? AMBIGUOUS : j)
}

function validGesture(g) {
  return Array.isArray(g?.points) && g.points.length === 4 &&
    [0, 1, 2, 3].every(i => Array.isArray(g.points[i]) &&
      Number.isFinite(g.points[i][0]) && Number.isFinite(g.points[i][1]))
}

function sameArms({ arms, center }, { points }) {
  if (!arms) return false
  const tolerance = Math.max(1.5, center.span * 0.04)
  const near = (a, b) => Math.hypot(arms[a][0] - points[b][0], arms[a][1] - points[b][1]) <= tolerance
  const pair = i => (near(i, i) && near(i + 1, i + 1)) || (near(i, i + 1) && near(i + 1, i))
  return pair(0) && pair(2)
}

function plausibleStep(a, b, seconds) {
  const size = Math.min(a.span, b.span)
  if (Math.max(a.span, b.span) > 1.35 * size) return false
  if (a.sx * b.sx + a.sy * b.sy < 0.75 * a.span * b.span) return false
  return Math.hypot(a.px - b.px, a.py - b.py) <= size * Math.min(1, 0.32 + 5 * seconds)
}

function median(values) {
  values.sort((a, b) => a - b)
  const i = values.length >> 1
  return (values[i] + values[values.length - 1 - i]) / 2
}

function cameraShift(steps) {
  if (steps.length < 3) return [0, 0]
  const dx = median(steps.map(s => s.dx)), dy = median(steps.map(s => s.dy))
  const support = steps.filter(s => Math.hypot(s.dx - dx, s.dy - dy) <= Math.max(1.5, 0.04 * s.size))
  if (support.length < 3 || support.length * 2 <= steps.length) return [0, 0]
  return [median(support.map(s => s.dx)), median(support.map(s => s.dy))]
}

// Sum camera-corrected travel across completed steps, including reversals.
function recentMotion(center, prior, dx, dy, size, seconds) {
  const recent = prior.recent ?? []
  // Combine tiny changes at high frame rates. Only the unfinished step
  // needs an offset. Completed steps retain just duration and path length.
  const last = recent[0]
  if (last?.pending && seconds < STEP_SECONDS) {
    recent.shift()
    dx += last.pending.dx
    dy += last.pending.dy
    seconds += last.seconds
  } else if (last) {
    last.pending = null
  }
  const jitter = Math.max(0.5, 0.008 * size)
  const travel = Math.max(0, Math.hypot(dx, dy) - jitter) / size
  const sample = { travel, seconds }
  if (seconds < STEP_SECONDS && travel < MOVING * STEP_SECONDS) sample.pending = { dx, dy }
  recent.unshift(sample)

  let elapsed = 0, distance = 0, count = 0
  for (const step of recent) {
    const dt = Math.min(step.seconds, WINDOW_SECONDS - elapsed)
    distance += step.travel * (dt / step.seconds)
    elapsed += dt
    count++
    if (count === MAX_STEPS || elapsed >= WINDOW_SECONDS) break
  }
  recent.length = count
  center.recent = recent
  // React to a new jump immediately, without amplifying a very short step.
  const interval = Math.max(seconds, Math.min(STEP_SECONDS, elapsed))
  return Math.max(travel / interval, distance / elapsed)
}

function measure(centers, previous, seconds, people) {
  const pairs = uniquePairs(centers, previous, (a, b) => plausibleStep(a, b, seconds))
  const steps = []
  pairs.forEach((j, i) => {
    if (j < 0) return
    const a = centers[i], b = previous[j]
    steps.push({ i, prior: b, dx: a.px - b.px, dy: a.py - b.py, size: (a.span + b.span) / 2 })
  })
  const [panX, panY] = cameraShift(steps)
  for (const { i, prior, dx, dy, size } of steps) {
    people[i].motion = recentMotion(centers[i], prior, dx - panX, dy - panY, size, seconds)
  }
}

function nearby(a, b) {
  return Math.hypot(a.px - b.px, a.py - b.py) <= 5 * Math.sqrt(a.span * b.span)
}

function preferred(a, b) {
  return (a.person.priority - b.person.priority ||
    Number(!!a.gesture.sustained) - Number(!!b.gesture.sustained) ||
    a.held - b.held || a.person.front - b.person.front ||
    b.person.x - a.person.x || b.person.y - a.person.y) > 0
}

export class MotionFocus {
  #previous = null

  reset() {
    this.#previous = null
  }

  observe(landmarks, active, width, height, timeMs) {
    const previous = this.#previous
    this.reset()
    if (!Array.isArray(landmarks) || !Number.isFinite(width) || !Number.isFinite(height)
        || width < 1 || height < 1) {
      return { people: [], focus: null, crowdMoving: false }
    }
    const rows = landmarks.map(p => readPose(p, width, height)).filter(Boolean)
    const people = rows.map(r => r.person)
    const centers = rows.map(r => r.center)
    // Only this frame's shoulder geometry and bounded motion samples survive.
    if (centers.length && centers.length <= MAX_HISTORY && Number.isFinite(timeMs)) {
      const dt = timeMs - previous?.timeMs
      if (dt > 0 && dt <= MAX_GAP_MS && previous.width === width && previous.height === height) {
        measure(centers, previous.centers, dt / 1000, people)
      }
      this.#previous = { centers, width, height, timeMs }
    }

    const gestures = Array.isArray(active) ? active.filter(validGesture) : []
    const matches = uniquePairs(rows, gestures, sameArms)
    // An ordinary neighbor needs no X. A contested gesture must break the window.
    matches.forEach((j, i) => {
      if (j !== AMBIGUOUS) return
      centers[i].recent = undefined
      people[i].motion = null
    })
    const moving = centers.filter((_, i) => people[i].motion >= MOVING)
    let best = null
    matches.forEach((j, i) => {
      if (j < 0) return
      const { person, center } = rows[i], gesture = gestures[j]
      person.xActive = true
      person.priority = person.motion !== null && person.motion <= STILL &&
        moving.filter(other => nearby(center, other)).length >= 2
      const candidate = { person, gesture, held: Number.isFinite(gesture.held) ? Math.max(0, gesture.held) : 0 }
      if (!best || preferred(candidate, best)) best = candidate
    })
    const result = { people, focus: best?.person ?? null, crowdMoving: moving.length >= 2 }
    // The lens needs only the upper wrist of the selected X on this frame.
    if (best) result.wristY = Math.min(best.gesture.points[2][1], best.gesture.points[3][1]) / height
    return result
  }
}
