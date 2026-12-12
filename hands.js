const inside = p => p && Number.isFinite(p.x) && Number.isFinite(p.y)
  && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
const credible = p => inside(p) && p.visibility >= .72 && (p.presence ?? 1) >= .72;

// Keep a single visible arm even when the head or the other arm is cropped.
// Never look up a hand by proximity or join joints from different poses.
export function armChains(poses, monitor, frame=poseFrame(poses,monitor)) {
  const {width,height}=monitor;
  const distance = (a,b) => Math.hypot((a.x-b.x)*width, (a.y-b.y)*height);
  const arms = [];
  for (const {body,side,hideWrist,hideElbow,hideShoulder} of frame.arms) {
    if (hideWrist || hideElbow || hideShoulder) continue;
    const pose=poses[body];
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
  if (!Array.isArray(landmarks)) return hands;
  for (const [i,points] of landmarks.slice(0,2).entries()) {
    if (!Array.isArray(points) || points.length !== 21 || !inside(points[9]) ||
        !Array.from(points).every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))) continue;
    const top = gestures?.[i]?.[0];
    const category = top?.score >= .65 ? top.categoryName : '';
    const label = category === 'Closed_Fist' ? 'Pumn' : category === 'Open_Palm' ? 'Palmă deschisă' : 'Mână';
    hands.push({points, label});
  }
  return hands;
}

const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);

// Keep face and arm measurements in the same monitor pixels, including
// when the head contour would be cropped at the edge of the image.
function faceRegion(pose,joint) {
  const nose=joint(pose?.[0]);
  if (!nose?.strong) return;
  for (const [left,right,scale] of [[7,8,.62],[2,5,1.4]]) {
    const a=joint(pose[left]), b=joint(pose[right]);
    if (!a?.strong || !b?.strong) continue;
    const face={x:(a.x+b.x)/2, y:(a.y+b.y)/2, r:distance(a,b)*scale};
    if (face.r>0 && distance(nose,face)<=.85*face.r) return face;
  }
}

const onFace=(p,face)=>p && distance(p,face)<=face.r;

// Only endpoints on a face need extra evidence. Crossing the contour is
// normal for an X, and a cropped shoulder need not hide a clear forearm.
function clearForearm({shoulder,span,elbow,wrist},face) {
  if (!elbow?.strong || !wrist?.strong || onFace(elbow,face)) return false;
  const lower=distance(elbow,wrist);
  if (lower<face.r) return false;
  if (!shoulder?.strong) return true;
  const upper=distance(shoulder,elbow);
  if (onFace(shoulder,face) || Math.min(upper,lower)<.2*Math.max(upper,lower)) return false;
  return span===null || (span>=1.4*face.r && lower>=.25*span && Math.max(upper,lower)<=1.5*span);
}

// Snapshot the measured joints in pixels. Even an incomplete second pose
// can dispute a wrist, and Pose may reuse its landmarks before the reply.
export function poseFrame(poses, {width,height}) {
  const pixel = p => ({x:p.x*width,y:p.y*height});
  function joint(p) {
    const presence = p?.presence ?? 1;
    if (!inside(p) || !Number.isFinite(p.visibility) || !Number.isFinite(presence) ||
        p.visibility>1 || presence>1 || Math.min(p.visibility,presence)<.35) return null;
    return {...pixel(p),strong:credible(p)};
  }
  const heads=poses.map(pose=>faceRegion(pose,joint));
  const faces=heads.filter(Boolean);
  const arms = [];
  for (const [body,pose] of poses.entries()) for (const side of [0,1]) {
    const [shoulder,other,elbow,wrist] = [11+side,12-side,13+side,15+side].map(i=>joint(pose?.[i]));
    const span=shoulder?.strong && other?.strong ? distance(shoulder,other) : null;
    const arm={body,side,shoulder,span,elbow,wrist};
    arm.hideWrist=faces.some(face=>onFace(wrist,face) && !clearForearm(arm,face));
    // Suppress a collapsed fragment, never clip a neighbour's passing arm.
    arm.hideElbow=faces.some(face=>onFace(elbow,face) && (!wrist || onFace(wrist,face)));
    arm.hideShoulder=faces.some(face=>onFace(shoulder,face) &&
      (!other || onFace(other,face)) && (!elbow || onFace(elbow,face)));
    arms.push(arm);
  }
  const markerOnly=!faces.length && poses.length===1 && !Array.isArray(poses[0]) &&
    arms.some(a=>a.shoulder?.strong && a.elbow?.strong && a.wrist?.strong);
  return {arms,pixel,markerOnly,heads,faces};
}

// A fist can hide every fingertip. Measure the palm from the wrist to
// the four ordered knuckles instead of requiring extended fingers.
function palm(points,pixel) {
  if (!inside(points[0])) return;
  const projected=points.map(pixel), root=projected[0];
  const bases=[5,9,13,17].map(i=>projected[i]);
  const dx=bases.reduce((v,p)=>v+p.x-root.x,0)/4;
  const dy=bases.reduce((v,p)=>v+p.y-root.y,0)/4;
  const length=Math.hypot(dx,dy), width=distance(bases[0],bases[3]);
  if (length<4 || width<.16*length || width>1.9*length) return;
  // The knuckles must span an area with the wrist, not a single line.
  const across=bases.map(p=>((p.x-root.x)*dy-(p.y-root.y)*dx)/length);
  const spread=across[3]-across[0];
  if (Math.abs(spread)<.3*width) return;
  for (let i=1;i<4;i++) {
    if ((across[i]-across[i-1])/spread<.04 || distance(bases[i],bases[i-1])>.7*width) return;
  }
  if (projected.some(p=>distance(p,root)>3*length)) return;
  return {root,dx,dy,length};
}

function supports({side,shoulder,span,elbow,wrist}, {root,dx,dy,length}, handedness) {
  if (!elbow || !wrist) return false;
  const forearm=distance(elbow,wrist), error=distance(root,wrist);
  if (length<.1*forearm || length>.9*forearm) return false;
  if (error>Math.min(.3*forearm,.8*length)) return false;
  // With a cropped shoulder, corroborate one uncertain joint by side.
  if (!elbow.strong || !wrist.strong) {
    if (error>.45*length) return false;
    const sideMatches=Number.isFinite(handedness?.score) && handedness.score>=.8 &&
      handedness.score<=1 && handedness.categoryName===(side ? 'Right' : 'Left');
    if (!shoulder?.strong && (!sideMatches || (!elbow.strong && !wrist.strong))) return false;
  }
  if (shoulder?.strong) {
    const upper=distance(shoulder,elbow);
    if (Math.min(upper,forearm)<.1*Math.max(upper,forearm)) return false;
    if (span!==null && (Math.max(upper,forearm)>1.5*span || length>.5*span)) return false;
  }
  return (wrist.x-elbow.x)*dx+(wrist.y-elbow.y)*dy >= -.1*length*forearm;
}

function owner(shape,{arms,faces},handedness) {
  if (!shape) return;
  const candidates=arms.filter(arm=>supports(arm,shape,handedness));
  if (candidates.length!==1) return;
  const [arm]=candidates;
  const knuckles={x:shape.root.x+shape.dx,y:shape.root.y+shape.dy};
  if (arm.hideWrist || faces.some(face=>
    (onFace(shape.root,face) || onFace(knuckles,face)) && !clearForearm(arm,face))) return;
  const margin=.1*(arm.span ?? distance(arm.elbow,arm.wrist));
  const error=distance(shape.root,arm.wrist);
  for (const other of arms) {
    if (other===arm) continue;
    if (other.wrist && distance(shape.root,other.wrist)<=error+.35*shape.length) return;
    if (other.body===arm.body) continue;
    if (other.elbow && distance(arm.elbow,other.elbow)<margin) return;
    if (arm.shoulder && other.shoulder && distance(arm.shoulder,other.shoulder)<margin) return;
  }
  return arm;
}

function liveHands(data, frame) {
  const hands = handViews(data);
  // Preserve standalone drawing with plain arm markers and no model
  // metadata. Pose supplies landmark arrays (including an empty result),
  // and the live worker always returns handedness, even for one hand.
  if (!frame || (frame.markerOnly && !('handedness' in data))) return hands;
  const owners=hands.map(({points})=>{
    const handedness=data.handedness?.[data.landmarks.indexOf(points)]?.[0];
    return owner(palm(points,frame.pixel),frame,handedness);
  });
  return hands.filter((_,i)=>owners[i] && owners[i]!==owners[1-i]);
}

const fingers = [[0,1,2,3,4], [0,5,6,7,8], [5,9,10,11,12], [9,13,14,15,16], [13,17,18,19,20], [17,0]];
const ink = '#071819';

// Both models return coordinates normalized to the same crop. Project only
// at draw time, so analysis and monitor canvases need not share a resolution.
export function upperArms(poses,monitor,frame=poseFrame(poses,monitor)) {
  const {width,height}=monitor;
  if (poses.length!==1) return [];
  const [p]=poses;
  if (!credible(p[11]) || !credible(p[12])) return [];
  const dist=(a,b)=>Math.hypot((a.x-b.x)*width,(a.y-b.y)*height);
  const span=dist(p[11],p[12]);
  if (span<46) return [];
  const out=[];
  for(const side of [0,1]) {
    if (frame.arms[side].hideElbow || frame.arms[side].hideShoulder) continue;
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
    this.arms = [];
    this.hands = [];
    clearTimeout(this.expiry);
    this.paint();
  }

  close() {
    this.pending = null;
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
        if (!this.pending) return;
        const {time,callback,pose} = this.pending;
        this.pending = null;
        const remaining = 180 - (performance.now() - time);
        clearTimeout(this.expiry);
        this.freshUntil = time + 180;
        const current = data.time === time || (data.time === undefined && !pose && !callback);
        this.hands = current && remaining > 0 ? liveHands(data,pose) : [];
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
    const time = performance.now();
    this.pending = {time,callback};
    try {
      const {width,height} = raw.canvas;
      const pixels = raw.getImageData(0,0,width,height).data;
      this.worker.postMessage({pixels,width,time,review:!!callback}, [pixels.buffer]);
      this.timeout = setTimeout(() => this.unavailable(), 3000);
    } catch { this.unavailable(); }
  }

  showPose(landmarks, monitor, bodyVisible = false) {
    if (this.state !== 'live') return;
    // sample() and showPose() run synchronously. A busy worker skips
    // subsequent samples, so later poses must not replace the first one.
    const frame=poseFrame(landmarks,monitor);
    if (this.pending) this.pending.pose ??= frame;
    if (!landmarks.length) this.hands = [];
    const canvas = this.ctx.canvas;
    if (canvas.width !== monitor.width) canvas.width = monitor.width;
    if (canvas.height !== monitor.height) canvas.height = monitor.height;
    this.arms = bodyVisible ? [] : [...armChains(landmarks,monitor,frame), ...upperArms(landmarks,monitor,frame)];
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
