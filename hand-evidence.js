import {fromLandmarks} from './detector.js';
import {distance} from './geometry.js';

const inside = p => Number.isFinite(p?.x) && Number.isFinite(p.y) &&
  p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1;
const reliable = (value,min) => Number.isFinite(value) && value>=min && value<=1;

function corroborates(points,elbow,wrist,opposite,span) {
  const root=points[0], error=distance(root,wrist);
  if (error>.16*span || error+.06*span>=distance(root,opposite)) return false;

  // The knuckles stay ahead of the wrist even in a fist. Fingertips can
  // curl back, so use the four finger bases to measure the palm axis.
  const bases=[5,9,13,17].map(i=>points[i]);
  const palm=[0,1].map(axis=>bases.reduce((sum,p)=>sum+p[axis],0)/4);
  if (bases.some(p=>distance(p,palm)>.24*span)) return false;
  const length=distance(root,palm), forearm=distance(elbow,root);
  if (length<.06*span || length>.45*span || forearm<.25*span || forearm>1.5*span) return false;
  const forward=(root[0]-elbow[0])*(palm[0]-root[0])+(root[1]-elbow[1])*(palm[1]-root[1]);
  return forward>.15*length*forearm;
}

// Fallback only. Both inputs must describe the very same unmirrored crop.
export function handEvidence(landmarks, hands, width, height) {
  if (!Array.isArray(landmarks) || landmarks.length!==1 || !Array.isArray(landmarks[0]) ||
      !Array.isArray(hands) || hands.length!==2 ||
      ![width,height].every(n=>Number.isFinite(n) && n>0)) return [];
  const [pose]=landmarks;
  const pixel=p=>[p.x*width,p.y*height];
  if (![11,12,13,14,15,16].every(i=>inside(pose[i]) &&
      reliable(pose[i].visibility,.2) && reliable(pose[i].presence??1,.2))) return [];
  const span=distance(pixel(pose[11]),pixel(pose[12]));
  if (!span || fromLandmarks(landmarks,width,height).length) return [];

  const supported=pose.slice();
  for (const side of [0,1]) {
    // On the raw crop our GestureRecognizer labels match the participant's
    // Pose chains: Left 11/13/15, Right 12/14/16, even when the arms cross.
    const hand=hands.find(h=>h?.handedness===(side ? 'Right' : 'Left'));
    if (!reliable(hand?.score,.8) || !Array.isArray(hand.landmarks) || hand.landmarks.length!==21) return [];
    for (const point of hand.landmarks) if (!inside(point)) return [];
    const wrist=pose[15+side];
    if (!corroborates(hand.landmarks.map(pixel),pixel(pose[13+side]),
        pixel(wrist),pixel(pose[16-side]),span)) return [];
    // Adapt to fromLandmarks' stricter covered-face gate. Only the two wrist
    // checks change. Keep the original geometry, including all finger claims.
    supported[15+side]={...wrist,visibility:Math.max(.78,wrist.visibility),
      presence:Math.max(.78,wrist.presence??1)};
  }
  return fromLandmarks([supported],width,height);
}

// Single-frame projection in pixel pairs [x,y].
const delta = (a,b) => [a[0]-b[0],a[1]-b[1]];
const det = (a,b) => a[0]*b[1]-a[1]*b[0];

// Reflection and projection can move an inclusive boundary by a few ulps.
const spatialEpsilon = 1e-8;
const within = (value,min,max) => value>=min-spatialEpsilon && value<=max+spatialEpsilon;
const exceeds = (value,max) => value>max+spatialEpsilon;
const reliableJoint = (p,min) => inside(p) && reliable(p.visibility,min) && reliable(p.presence??1,min);

function palm(hand,px,s) {
  const points=hand?.landmarks;
  if (!reliable(hand?.score,.8) || !Array.isArray(points) || points.length!==21) return null;
  for (const p of points) if (!inside(p)) return null;

  // Fingertips can double back over a closed fist.
  const root=px(points[0]);
  const bases=[5,9,13,17].map(i=>px(points[i]));
  const center=[0,1].map(k=>bases.reduce((sum,p)=>sum+p[k],0)/4);
  const axis=delta(center,root), size=Math.hypot(...axis);
  if (!within(size,Math.max(5,.07*s),.45*s) || bases.some(p=>exceeds(distance(p,center),size))) return null;
  return {root,center,axis,size};
}

function opensOut(hand,side,mid,s) {
  const [dx,dy]=hand.axis;
  return Math.min(side*dx,-dy)>=.32*hand.size-spatialEpsilon &&
    side*(hand.center[0]-mid)>=-.04*s-spatialEpsilon;
}

// Only a projection for review. These are rays from the observed wrists
// away from the knuckles, never reconstructed elbow landmarks.
function crossing(l,r) {
  const gap=delta(l.root,r.root);
  const d=det(l.axis,r.axis);
  if (!d) return null;
  const t=det(gap,r.axis)/d, u=det(gap,l.axis)/d;
  if (Math.min(t,u)<-spatialEpsilon) return null;
  return [l.root[0]-t*l.axis[0],l.root[1]-t*l.axis[1]];
}

// Missing joints provide no evidence either way. Two Pose wrists can
// collapse onto one hand during occlusion, so their order is then unreliable.
function contradicts(pose,px,shoulders,wrists,s) {
  const read=i=>reliableJoint(pose[i],.8) ? px(pose[i]) : null;
  const measured=[read(15),read(16)];
  const merged=measured.every(Boolean) && distance(...measured)<.12*s-spatialEpsilon;
  for (const i of [0,1]) {
    const wrist=measured[i], root=wrists[i], shoulder=shoulders[i];
    if (wrist) {
      const error=distance(wrist,root);
      if (exceeds(error,.48*s) || exceeds(wrist[1],shoulder[1]) ||
          (!merged && exceeds(error,distance(wrist,wrists[1-i])+.1*s))) return true;
    }
    const elbow=read(13+i);
    if (!elbow) continue;
    const reach=distance(elbow,shoulder);
    if (exceeds(reach,1.32*s) || exceeds(reach,distance(elbow,shoulders[1-i])+.16*s) ||
        exceeds(distance(elbow,root),1.5*s) || exceeds(root[1]-elbow[1],.08*s)) return true;
  }
  return false;
}

// The worker owns expiry. Accept its ordinary untagged single-frame pair,
// but never mix conflicting capture times or reuse an explicitly stale result.
function currentFrame(samples) {
  let time;
  for (const sample of samples) {
    if (sample?.stale || sample?.expired || sample?.fresh===false) return false;
    if (sample?.time===undefined) continue;
    if (!Number.isFinite(sample.time) || (time!==undefined && sample.time!==time)) return false;
    time=sample.time;
  }
  return true;
}

export function raisedHands(poses,hands,w,h,diagnostic={}) {
  if (!Array.isArray(poses) || poses.length!==1 || !Array.isArray(poses[0]) ||
      !Array.isArray(hands) || hands.length!==2 || ![w,h].every(n=>Number.isFinite(n) && n>0)) return null;
  const [pose]=poses;
  if (diagnostic?.conflict || !currentFrame([diagnostic,poses,pose,hands,...hands])) return null;
  if (!reliableJoint(pose[11],.78) || !reliableJoint(pose[12],.78)) return null;
  const px=p=>[p.x*w,p.y*h];
  const shoulders=[px(pose[11]),px(pose[12])];
  const [a,b]=shoulders, s=distance(a,b);
  if (s<Math.max(46,.14*Math.min(w,h))-spatialEpsilon || exceeds(Math.abs(a[1]-b[1]),.28*s)) return null;
  const [l,r]=['Left','Right'].map(side=>palm(hands.find(hand=>hand?.handedness===side),px,s));
  if (!l || !r || !within(l.size,.55*r.size,r.size/.55)) return null;

  // Determine outward from the shoulders, never by sorting the hands.
  // The knuckles bracket the torso axis even when both roots drift past it.
  const side=Math.sign(b[0]-a[0]), mid=(a[0]+b[0])/2;
  const gap=side*(l.root[0]-r.root[0]);
  const spread=side*(l.center[0]-r.center[0]);
  if (!within(gap,Math.max(2,.01*s),s) || !within(spread,.18*s,1.45*s) ||
      exceeds(Math.abs(l.root[1]-r.root[1]),.4*s) ||
      !within((l.root[0]+r.root[0])/2,mid-.28*s,mid+.28*s) ||
      !opensOut(l,side,mid,s) || !opensOut(r,-side,mid,s)) return null;

  const cross=crossing(l,r);
  const base=(a[1]+b[1])/2;
  // A covered face leaves the shoulder estimate. A clear nose can
  // tighten the lower edge of the head band when the head is higher.
  if (!cross || !within(cross[0],mid-.32*s,mid+.32*s) ||
      !within(cross[1],base-1.7*s,base-.25*s)) return null;
  for (const {root} of [l,r]) {
    if (!within(root[1],base-1.9*s,base-.3*s) || exceeds(distance(cross,root),.95*s)) return null;
  }
  if (reliableJoint(pose[0],.78)) {
    const [x,y]=px(pose[0]);
    if (exceeds(Math.abs(x-mid),.4*s) || exceeds(Math.abs(x-cross[0]),.45*s) ||
        exceeds(cross[1]-y,.22*s)) return null;
  }
  const wrists=[l.root,r.root];
  if (contradicts(pose,px,shoulders,wrists,s)) return null;
  return {wrists,shoulders,cross,s,ambiguous:true};
}

// Temporal evidence uses pixel points {x,y} and time in seconds.
const minHold=1.2, minFrames=6, maxGap=.45, release=.85, timeEpsilon=1e-9;
const pointDistance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

function point(p) {
  return Number.isFinite(p?.x) && Number.isFinite(p.y) ? {x:p.x,y:p.y} : null;
}

// Keep a snapshot even when the caller reuses the same landmark objects.
// Elbows and hand labels may disappear without changing either wrist.
function snapshot({s,shoulders,wrists,points,cross},time) {
  const body=[point(shoulders?.[0]),point(shoulders?.[1])];
  const hands=wrists ?? [points?.[2],points?.[3]];
  const pair=[point(hands?.[0]),point(hands?.[1])];
  const center=point(cross);
  if (!Number.isFinite(s) || s<=0 || !body.every(Boolean) || !pair.every(Boolean) ||
      !pointDistance(...body) || !pointDistance(...pair) || (cross!=null && !center)) return null;
  return {time,s,shoulders:body,wrists:pair,cross:center};
}

function sameBody(a,b,tolerance) {
  const span=Math.min(a.s,b.s);
  return Math.max(a.s,b.s)<=(1+tolerance)*span &&
    a.shoulders.every((p,i)=>pointDistance(p,b.shoulders[i])<=tolerance*span);
}

function continuous(a,b,paused) {
  const factor=paused ? .7 : 1;
  if (!sameBody(a,b,.2*factor)) return false;
  const span=Math.min(a.s,b.s);
  if (a.cross && b.cross && pointDistance(a.cross,b.cross)>.32*span*factor) return false;
  // Even nearby wrists must fit better in their original order than swapped.
  const [l,r]=a.wrists, [u,v]=b.wrists;
  if ((l.x-r.x)*(u.x-v.x)+(l.y-r.y)*(u.y-v.y)<=0) return false;
  // Compare each side in the image and relative to its own shoulder.
  return a.wrists.every((w,i)=>{
    const next=b.wrists[i], p=a.shoulders[i], q=b.shoulders[i];
    return pointDistance(w,next)<=.30*span*factor &&
      Math.hypot((w.x-p.x)/a.s-(next.x-q.x)/b.s,(w.y-p.y)/a.s-(next.y-q.y)/b.s)<=.24*factor;
  });
}

// Operator hints only. The caller has already checked the X in each frame.
export class CrossHold {
  #time;
  #reported;
  #rest;

  constructor() { this.reset(); }

  reset() {
    this.#time=-Infinity;
    this.#reported=null;
    this.#rest=null;
    this.#clearRun();
  }

  #clearRun() {
    this.last=null;
    this.count=0;
    this.held=0;
  }

  observe(evidence,time,conflict=false) {
    if (!Number.isFinite(time)) { this.reset(); return null; }
    if (time<this.#time) this.reset();
    if (time===this.#time && !conflict) return null;
    const previous=this.#time;
    this.#time=time;
    // Only consecutive explicit observations without an X count as rest.
    if (conflict || evidence!=null || time-previous>maxGap+timeEpsilon) this.#rest=null;
    if (conflict) { this.#clearRun(); return null; }
    if (this.last && time-this.last.time>maxGap+timeEpsilon) this.#clearRun();
    if (evidence==null) {
      this.#rest??=time;
      if (time-this.#rest+timeEpsilon>=release) this.#reported=null;
      return null;
    }
    const next=snapshot(evidence,time);
    if (!next) { this.#clearRun(); return null; }
    if (this.last && !continuous(this.last,next,this.last.time!==previous)) this.#clearRun();

    // A missing frame breaks both adjoining intervals, however short.
    if (this.last?.time===previous) this.held+=time-previous;
    this.last=next;
    this.count++;
    // Follow the shoulders of a reported gesture independently of hand shape
    // and brief tracking failures. This never contributes to a new hold.
    if (this.#reported && sameBody(this.#reported,next,.30)) {
      this.#reported=next;
      return null;
    }
    if (this.count<minFrames || this.held+timeEpsilon<minHold) return null;
    // Keep the published duration at the same inclusive boundary (11.2 - 10).
    this.held=Math.max(minHold,this.held);
    this.#reported=next;
    return {...evidence,held:this.held,count:this.count};
  }
}
