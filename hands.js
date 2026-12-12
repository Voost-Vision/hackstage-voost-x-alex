const inside = p => p && Number.isFinite(p.x) && Number.isFinite(p.y)
  && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
const credible = p => inside(p) && p.visibility >= .72 && (p.presence ?? 1) >= .72;

// Keep a single visible arm even when the head or the other arm is cropped.
// Never look up a hand by proximity or join joints from different poses.
export function armChains(poses, {width, height}) {
  const distance = (a,b) => Math.hypot((a.x-b.x)*width, (a.y-b.y)*height);
  const arms = [];
  for (const pose of poses) for (const side of [0,1]) {
    const chain = [11,13,15].map(i => pose[i+side]);
    if (!chain.every(credible)) continue;
    const [shoulder, elbow, wrist] = chain, other = pose[12-side];
    const upper = distance(shoulder,elbow), lower = distance(elbow,wrist);
    if (Math.min(upper,lower) < .1 * Math.max(upper,lower) || !upper || !lower) continue;
    const span = credible(other) ? distance(shoulder,other) : Math.max(upper,lower);
    if (upper > 1.5*span || lower > 1.5*span) continue;
    // Even an incomplete pose can claim the same shoulder, elbow or wrist.
    const shared = poses.some(q => q !== pose && chain.some((point,j) =>
      [q[11+2*j],q[12+2*j]].some(p => credible(p) && distance(p,point) < .1*span)));
    if (!shared) arms.push(chain);
  }
  return arms;
}

export function handViews({landmarks, gestures}) {
  const hands = [];
  for (const [i,points] of landmarks.slice(0,2).entries()) {
    if (points.length !== 21 || !inside(points[9]) ||
        !points.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))) continue;
    const top = gestures?.[i]?.[0];
    const category = top?.score >= .65 ? top.categoryName : '';
    const label = category === 'Closed_Fist' ? 'Pumn' : category === 'Open_Palm' ? 'Palmă deschisă' : 'Mână';
    hands.push({points, label});
  }
  return hands;
}

const fingers = [[0,1,2,3,4], [0,5,6,7,8], [5,9,10,11,12], [9,13,14,15,16], [13,17,18,19,20], [17,0]];
const ink = '#071819';

// Both models return coordinates normalized to the same crop. Project only
// at draw time, so analysis and monitor canvases need not share a resolution.
export function upperArms(poses,{width,height}) {
  if (poses.length!==1) return [];
  const [p]=poses;
  if (!credible(p[11]) || !credible(p[12])) return [];
  const dist=(a,b)=>Math.hypot((a.x-b.x)*width,(a.y-b.y)*height);
  const span=dist(p[11],p[12]);
  if (span<46) return [];
  const out=[];
  for(const side of [0,1]) {
    const shoulder=p[11+side], elbow=p[13+side];
    if (!credible(elbow) || credible(p[15+side])) continue;
    const reach=dist(shoulder,elbow);
    if (reach>.1*span && reach<1.32*span && reach<dist(p[12-side],elbow)) out.push([shoulder,elbow]);
  }
  return out;
}

export function drawTracking(ctx, arms, hands) {
  const {width:w, height:h, clientWidth, clientHeight} = ctx.canvas;
  ctx.clearRect(0,0,w,h);
  if (!arms.length && !hands.length) return;
  const unit = Math.min(w/200, h/120, Math.max(w/(clientWidth || w), h/(clientHeight || h)));
  const project = p => [p.x*w,p.y*h];
  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';
  function skeleton(points, paths, color, radius) {
    ctx.beginPath();
    for (const [first,...rest] of paths) {
      ctx.moveTo(...points[first]);
      for (const i of rest) ctx.lineTo(...points[i]);
    }
    ctx.strokeStyle = '#041315a8';
    ctx.lineWidth = 3.5*unit;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.7*unit;
    ctx.stroke();
    ctx.beginPath();
    for (const [x,y] of points) {
      ctx.moveTo(x + radius*unit,y);
      ctx.arc(x,y,radius*unit,0,Math.PI*2);
    }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = unit;
    ctx.stroke();
  }
  for (const chain of arms) {
    const partial=chain.length===2;
    skeleton(chain.map(project), partial?[[0,1]]:[[0,1,2]], partial?'#ffd58c':'#a1dbffcf',3.4);
  }
  for (const hand of hands) skeleton(hand.points.map(project), fingers, '#62f5d6', 2.4);

  ctx.font = '600 '+14*unit+'px "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  const height = 24*unit, gap = 6*unit;
  let previous;
  for (const {points,label} of hands) {
    const width = ctx.measureText(label).width + 2*gap;
    const x = Math.max(0,Math.min(w-width,points[9].x*w - width/2));
    const ys = points.map(p => p.y*h);
    const above = Math.min(...ys)-gap-height, below = Math.max(...ys)+gap;
    const fits = y => y >= 0 && y+height <= h && (!previous || x >= previous.right ||
      x+width <= previous.x || Math.abs(y-previous.y) >= height+unit);
    const y = [above,below,0,h-height].find(fits) ?? 0;
    previous = {x,y,right:x+width};
    ctx.fillStyle = '#071819e8';
    ctx.beginPath();
    ctx.roundRect(x,y,width,height,5*unit);
    ctx.fill();
    ctx.fillStyle = '#c6fff4';
    ctx.fillText(label,x+gap,y+height/2);
  }
  ctx.restore();
}

const states = {
  ready:'În așteptare', paused:'Pauză', stopped:'Oprit', finished:'Redare încheiată',
  off:'Urmărire oprită', original:'Ascunse pe original', zoom:'Ajustare cameră', loading:'Pregătire…',
};
const makeWorker = () => new Worker(new URL('./hands-worker.js', import.meta.url));

export class HandOverlay {
  constructor(canvas, status, create = makeWorker) {
    this.ctx = canvas.getContext('2d');
    this.status = status;
    this.create = create;
    this.arms = [];
    this.hands = [];
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.ctx.canvas.hidden = state !== 'live';
    if (['off','ready','stopped','finished'].includes(state)) {
      this.close();
      this.failed = false;
    } else if (['live','loading'].includes(state) && !this.worker && !this.failed) {
      this.start();
    }
    this.clear();
  }

  clear() {
    // A previous crop can still be in flight. Drop its reply, but keep the
    // worker busy until it arrives so that frames can never queue up.
    this.pending = null;
    this.onSample = null;
    this.arms = [];
    this.hands = [];
    clearTimeout(this.expiry);
    this.paint();
  }

  close() {
    this.onSample = null;
    clearTimeout(this.timeout);
    this.worker?.terminate();
    this.worker = null;
    this.ready = this.loaded = false;
  }

  unavailable() {
    this.close();
    this.failed = true;
    this.hands = [];
    this.paint();
  }

  start() {
    try {
      const worker = this.worker = this.create();
      this.timeout = setTimeout(() => this.unavailable(), 15000);
      worker.onerror = worker.onmessageerror = () => {
        if (worker === this.worker) this.unavailable();
      };
      worker.onmessage = ({data}) => {
        if (worker !== this.worker) return;
        if (data.failed) return this.unavailable();
        clearTimeout(this.timeout);
        this.ready = this.loaded = true;
        if (data.ready) return this.paint();
        const time = this.pending;
        const callback = this.onSample;
        this.onSample = null;
        this.pending = null;
        if (time === null) return;
        const remaining = 180 - (performance.now() - time);
        clearTimeout(this.expiry);
        this.freshUntil = time + 180;
        this.hands = remaining > 0 ? handViews(data) : [];
        // A delayed reply may still review its own unmodified frame.
        // Never paint stale fingers onto the current monitor.
        const pairedFrame = data.pixels && data.landmarks?.length===2 && remaining>=-270;
        if (callback && data.time === time && (remaining > 0 || pairedFrame)) callback(data);
        if (this.hands.length) {
          this.expiry = setTimeout(() => { this.hands = []; this.paint(); }, remaining);
        }
        this.paint();
      };
    } catch { this.unavailable(); }
  }

  // Start concurrently with Pose. Only transfer a copy of the clean crop.
  sample(raw, callback) {
    if (this.state !== 'live' || !this.ready) return;
    this.ready = false;
    this.pending = performance.now();
    this.onSample = callback;
    try {
      const {width,height} = raw.canvas;
      const pixels = raw.getImageData(0,0,width,height).data;
      this.worker.postMessage({pixels,width,time:this.pending,review:!!callback}, [pixels.buffer]);
      this.timeout = setTimeout(() => this.unavailable(), 3000);
    } catch { this.unavailable(); }
  }

  showPose(landmarks, monitor, bodyVisible = false) {
    if (this.state !== 'live') return;
    const canvas = this.ctx.canvas;
    if (canvas.width !== monitor.width) canvas.width = monitor.width;
    if (canvas.height !== monitor.height) canvas.height = monitor.height;
    this.arms = bodyVisible ? [] : [...armChains(landmarks,monitor), ...upperArms(landmarks,monitor)];
    this.paint();
  }

  paint() {
    if (this.hands.length && performance.now() >= this.freshUntil) this.hands = [];
    drawTracking(this.ctx,this.arms,this.hands);
    const message = states[this.state] || (this.failed ? 'Doar brațe · modelul mâinilor indisponibil'
      : !this.loaded ? 'Se încarcă modelul mâinilor…'
      : !this.hands.length ? 'Caut mâini…'
      : this.hands.map(hand => hand.label).join(' · '));
    if (this.status.textContent !== message) this.status.textContent = message;
  }
}
