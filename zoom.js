const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const fraction = n => Number.isFinite(n) ? clamp(n, 0, 1) : .5;

// Coordinates stay in the decoded video, before the monitor's size limit.
export function cropFor(width, height, zoom = 1, cx = .5, cy = .5) {
  const factor = Number.isFinite(zoom) ? clamp(zoom, 1, 12) : 1;
  const w = Math.max(1, Math.round(width / factor));
  const h = Math.max(1, Math.round(height / factor));
  const x = clamp(Math.round(fraction(cx) * width - w / 2), 0, width - w);
  const y = clamp(Math.round(fraction(cy) * height - h / 2), 0, height - h);
  return {x, y, w, h};
}

// Canvas elements use object-fit: contain. Ignore taps in either black bar.
export function pointInImage({left, top, width, height}, image, clientX, clientY) {
  const scale = Math.min(width / image.width, height / image.height);
  if (!(scale > 0)) return null;
  const x = .5 + (clientX - left - width / 2) / (image.width * scale);
  const y = .5 + (clientY - top - height / 2) / (image.height * scale);
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? {x, y} : null;
}

export class Framing {
  constructor(onChange) {
    this.onChange = onChange;
    this.width = this.height = 0;
    this.zoom = 1;
    this.individual = false;
    this.cx = this.cy = .5;
  }
  get crop() {
    const crop = cropFor(this.width, this.height, this.zoom, this.cx, this.cy);
    if (this.individual) {
      // Preserve the vertical field of view, including hands above the head.
      crop.w = Math.min(crop.w, Math.max(1, Math.round(crop.h * .75)));
      crop.x = clamp(Math.round(this.cx * this.width - crop.w / 2), 0, this.width - crop.w);
    }
    return crop;
  }
  get monitor() {
    return monitorSize(this.width, this.height, this.individual);
  }
  setIndividual(enabled) {
    if (enabled === this.individual || (enabled && this.width <= Math.round(this.height * .75))) return false;
    const previous = this.crop;
    this.individual = enabled;
    this.zoom = 1;
    this.cx = this.cy = .5;
    this.onChange(previous);
    return true;
  }
  resize(width, height) {
    if (width === this.width && height === this.height) return;
    // A nonzero resize with the same aspect ratio is the same stream.
    // Re-express the old crop in the new source's native pixels. Source
    // changes always pass through resize(0,0) and discard all tracks.
    let previous;
    if (this.width && this.height && width && height &&
        Math.abs(width*this.height-height*this.width)<=Math.max(width,this.width)) {
      const c=this.crop, sx=width/this.width, sy=height/this.height;
      previous={x:c.x*sx,y:c.y*sy,w:c.w*sx,h:c.h*sy};
    }
    this.width = width;
    this.height = height;
    this.individual = false;
    this.zoom = 1;
    this.cx = this.cy = .5;
    this.onChange(previous);
  }
  set(zoom, x = this.cx, y = this.cy) {
    const factor = Number.isFinite(zoom) ? clamp(zoom, 1, 12) : 1;
    const cx = factor === 1 && !this.individual ? .5 : fraction(x);
    const cy = factor === 1 ? .5 : fraction(y);
    if (factor === this.zoom && cx === this.cx && cy === this.cy) return false;
    const previous=this.crop;
    const priorZoom=this.zoom;
    Object.assign(this, {zoom: factor, cx, cy});
    const next=this.crop;
    if (factor===priorZoom && previous.x===next.x && previous.y===next.y) return false;
    this.onChange(previous);
    return true;
  }
  focus({x, y}, overview = false) {
    const crop = overview ? cropFor(this.width, this.height) : this.crop;
    return this.set(this.zoom === 1 && !this.individual ? 3 : this.zoom,
      (crop.x + x * crop.w) / this.width, (crop.y + y * crop.h) / this.height);
  }
}

function fit(w, h, longEdge, shortEdge = Infinity) {
  const scale = Math.min(1, longEdge / Math.max(w, h), shortEdge / Math.min(w, h));
  return {width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale))};
}

export class AnalysisResolution {
  constructor() {
    this.reset(null);
  }

  reset(crop, mode = 'auto') {
    this.mode = mode;
    this.crop = crop;
    this.size = crop ? fit(crop.w, crop.h, 3840, 2160) : null;
    this.slow = [];
  }

  get settings() {
    return {analysis_mode:this.mode, analysis_width:this.size?.width ?? null, analysis_height:this.size?.height ?? null};
  }

  // Each step needs its own full window. Never increase a smaller crop.
  record(ms) {
    if (this.mode !== 'auto' || !this.size) return false;
    const edge = Math.max(this.size.width, this.size.height);
    if (edge <= 1280) return false;
    this.slow.push(ms > 125);
    if (this.slow.length > 8) this.slow.shift();
    if (this.slow.length < 8 || this.slow.filter(Boolean).length < 6) return false;
    this.size = fit(this.crop.w, this.crop.h, edge > 1920 ? 1920 : 1280);
    this.slow = [];
    return true;
  }
}

// Pass native frames straight to Pose. Only a crop or a size limit needs
// a second surface, always drawn from the video before any display effects.
export function analysisFrame(video, crop, {width, height}, context) {
  if (width === video.videoWidth && height === video.videoHeight) return video;
  const {canvas} = context;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  context.globalCompositeOperation = 'copy';
  context.drawImage(video, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
  return canvas;
}

function monitorSize(w, h, individual) {
  return fit(individual ? Math.min(w, Math.round(h * .75)) : w, h, 960);
}

export function drawVideoFrame(canvas, context, video, crop = cropFor(video.videoWidth, video.videoHeight), individual = false) {
  const {videoWidth: w, videoHeight: h} = video;
  const {width, height} = monitorSize(w, h, individual);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    canvas.parentElement?.classList.toggle('portrait', height > width);
  }
  context.globalCompositeOperation = 'copy';
  if (crop.w === w && crop.h === h) context.drawImage(video, 0, 0, width, height);
  else context.drawImage(video, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
}

export function drawOverview(canvas, video, crop) {
  const {videoWidth: w, videoHeight: h} = video;
  const scale = Math.min(320 / w, 208 / h);
  const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0,0,width,height);
  ctx.drawImage(video, 0, 0, width, height);
  const x = crop.x * width / w, y = crop.y * height / h;
  const rw = crop.w * width / w, rh = crop.h * height / h;
  ctx.fillStyle = 'rgba(0,0,0,.42)';
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.rect(x, y, rw, rh);
  ctx.fill('evenodd');
  ctx.strokeStyle = '#bdfa6a';
  ctx.lineWidth = 3;
  ctx.strokeRect(x + 1.5, y + 1.5, Math.max(1, rw - 3), Math.max(1, rh - 3));
}

// Present driver zoom only when the device reports both limits and current value.
export function cameraZoom(track) {
  try {
    const range = track?.getCapabilities?.().zoom;
    const value = track?.getSettings?.().zoom;
    if (!range || !track.applyConstraints ||
        ![range.min, range.max, value].every(Number.isFinite) ||
        range.min >= range.max || value < range.min || value > range.max) return null;
    return {min: range.min, max: range.max, step: range.step > 0 ? range.step : .1, value};
  } catch {
    return null;
  }
}
