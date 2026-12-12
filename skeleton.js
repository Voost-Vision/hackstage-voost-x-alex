// MediaPipe Pose indices, always within one detection from this frame.
const BODY = {
  joints: [11, 12, 23, 24, 25, 26, 27, 28],
  bones: [
    [11, 12], [11, 23], [12, 24], [23, 24],
    [23, 25], [24, 26], [25, 27], [26, 28],
    [11, 13], [12, 14],
  ],
};
const FOREARMS = {joints: [13, 14, 15, 16], bones: [[13, 15], [14, 16]]};
const FULL = {joints: [...BODY.joints, ...FOREARMS.joints], bones: [...BODY.bones, ...FOREARMS.bones]};
const TEAL = '#62f5d6', AMBER = '#ffd58c', INK = '#05181bd9';
const TAU = Math.PI * 2;
const EXPIRY_MS = 180;
const WEAK = 1, STRONG = 2, SOLID = [];

function quality(p) {
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
      p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return 0;
  const presence = p.presence === undefined ? 1 : p.presence;
  if (!Number.isFinite(p.visibility) || !Number.isFinite(presence) ||
      p.visibility > 1 || presence > 1) return 0;
  const score = Math.min(p.visibility, presence);
  return score >= .72 ? STRONG : score >= .35 ? WEAK : 0;
}

function stroke(ctx, color, width, rim) {
  ctx.strokeStyle = INK;
  ctx.lineWidth = width + 2 * rim;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

// A nose and a reliable bilateral pair are required. No face landmarks are painted.
function head(ctx, pose, w, h, unit) {
  const nose = pose[0];
  if (quality(nose) !== STRONG) return false;
  const ears = quality(pose[7]) === STRONG && quality(pose[8]) === STRONG;
  const a = pose[ears ? 7 : 2], b = pose[ears ? 8 : 5];
  if (quality(a) !== STRONG || quality(b) !== STRONG) return false;
  const x = (a.x + b.x) * w / 2, y = (a.y + b.y) * h / 2;
  const r = Math.hypot((a.x - b.x) * w, (a.y - b.y) * h) * (ears ? .62 : 1.4);
  if (r < 5 * unit || r > Math.min(x, y, w - x, h - y) ||
      Math.hypot(nose.x * w - x, nose.y * h - y) > .85 * r) return false;

  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  const left = pose[11], right = pose[12];
  if (quality(left) === STRONG && quality(right) === STRONG) {
    const sx = (left.x + right.x) * w / 2, sy = (left.y + right.y) * h / 2;
    const d = Math.hypot(x - sx, y - sy);
    if (d > r && d <= 2.5 * r) {
      const t = 1 - r / d;
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + (x - sx) * t, sy + (y - sy) * t);
    }
  }
  stroke(ctx, TEAL, 1.1 * unit, .55 * unit);

  // Leave the cutout path ready for this participant's body only.
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.moveTo(x + r, y);
  ctx.arc(x, y, r, 0, TAU);
  return true;
}

function bones(ctx, pose, edges, levels, level, w, h, unit, dots) {
  let drawn = false;
  ctx.beginPath();
  for (const [a, b] of edges) {
    if (Math.min(levels[a], levels[b]) !== level) continue;
    const x = pose[a].x * w, y = pose[a].y * h;
    const bx = pose[b].x * w, by = pose[b].y * h;
    if (level === STRONG) {
      ctx.moveTo(x, y);
      ctx.lineTo(bx, by);
      drawn = true;
      continue;
    }
    const dx = bx - x, dy = by - y;
    const length = Math.hypot(dx, dy);
    // Stop at the outer edge of hollow joints, including the round caps.
    const start = levels[a] === WEAK ? 4 * unit : 0;
    const end = levels[b] === WEAK ? 4 * unit : 0;
    if (length <= start + end) continue;
    ctx.moveTo(x + dx * start / length, y + dy * start / length);
    ctx.lineTo(x + dx * (1 - end / length), y + dy * (1 - end / length));
    drawn = true;
  }
  if (!drawn) return;
  if (level === WEAK) ctx.setLineDash(dots);
  stroke(ctx, level === WEAK ? AMBER : TEAL, 1.65 * unit, .8 * unit);
  if (level === WEAK) ctx.setLineDash(SOLID);
}

function joints(ctx, pose, indices, levels, level, w, h, unit) {
  let drawn = false;
  ctx.beginPath();
  const r = 2.7 * unit;
  for (const i of indices) {
    if (levels[i] !== level) continue;
    const p = pose[i];
    ctx.moveTo(p.x * w + r, p.y * h);
    ctx.arc(p.x * w, p.y * h, r, 0, TAU);
    drawn = true;
  }
  if (!drawn) return;
  if (level === WEAK) return stroke(ctx, AMBER, 1.35 * unit, .65 * unit);
  ctx.fillStyle = TEAL;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = unit;
  ctx.stroke();
}

export class SkeletonOverlay {
  #canvas;
  #ctx;
  #levels = new Uint8Array(29);
  #dots = [0, 0];
  #timer;
  #expire = () => this.clear();

  constructor(canvas) {
    this.#canvas = canvas;
    try {
      this.#ctx = canvas?.getContext?.('2d');
    } catch {
      // The optional display can be unavailable on this device.
    }
  }

  clear() {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#ctx?.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
  }

  #drawPart(pose, part, visible, w, h, unit) {
    const ctx = this.#ctx, levels = this.#levels;
    if (visible & WEAK) bones(ctx, pose, part.bones, levels, WEAK, w, h, unit, this.#dots);
    if (visible & STRONG) bones(ctx, pose, part.bones, levels, STRONG, w, h, unit);
    if (visible & WEAK) joints(ctx, pose, part.joints, levels, WEAK, w, h, unit);
    if (visible & STRONG) joints(ctx, pose, part.joints, levels, STRONG, w, h, unit);
  }

  draw(landmarks, monitor) {
    const canvas = this.#canvas, ctx = this.#ctx;
    if (!ctx || monitor === canvas) return;
    const w = monitor?.width, h = monitor?.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) return this.clear();
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    this.clear();
    if (!Array.isArray(landmarks) || !landmarks.length) return;

    let painted = false;
    ctx.save();
    try {
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.setLineDash(SOLID);
      // object-fit: contain uses whichever dimension limits the display.
      const cw = monitor.clientWidth || canvas.clientWidth || Math.min(w, 960);
      const ch = monitor.clientHeight || canvas.clientHeight || Math.min(h, 960);
      const unit = Math.min(w / 180, h / 120, Math.max(w / cw, h / ch));
      this.#dots[0] = .2 * unit;
      this.#dots[1] = 4.5 * unit;
      const count = Math.min(landmarks.length, 4);
      for (let i = 0; i < count; ++i) {
        const pose = landmarks[i];
        if (!Array.isArray(pose)) continue;
        const levels = this.#levels;
        let visible = 0;
        for (const j of FULL.joints) {
          levels[j] = quality(pose[j]);
          visible |= levels[j];
        }
        const hasHead = head(ctx, pose, w, h, unit);
        if (hasHead) painted = true;
        if (!visible) continue;
        painted = true;
        if (hasHead) {
          ctx.save();
          try {
            ctx.clip('evenodd');
            this.#drawPart(pose, BODY, visible, w, h, unit);
          } finally {
            ctx.restore();
          }
        }
        // A real elbow-to-wrist segment may cross the head, even at its center.
        this.#drawPart(pose, hasHead ? FOREARMS : FULL, visible, w, h, unit);
      }
    } finally {
      ctx.restore();
    }
    if (painted) {
      this.#timer = setTimeout(this.#expire, EXPIRY_MS);
      this.#timer?.unref?.();
    }
  }
}
