import {connectedBody,distance,features,handCluster,score} from './geometry.js';
import {weights,threshold} from './classifier.js';

export const holdSeconds = 1.2;
const maxGap = .45;
// Subtracting two second timestamps can put an exact boundary a few ulps over it.
const epsilon = 1e-9;
const midpoint = (a,b) => [(a[0]+b[0])/2, (a[1]+b[1])/2];

// Synthetic pixels only. Temple markers provide scale independently of the
// shoulders. Require visible links along each limb, even behind the crowd.
export function markerPoses({width:w,height:h,data:p}) {
  const marks = [[],[],[],[]];
  const rgb = (x,y) => {
    const i = 4*(y*w+x);
    return (p[i]<<16)|(p[i+1]<<8)|p[i+2];
  };
  for (let y=0;y<h;y+=2) for (let x=0;x<w;x+=2) {
    const c = rgb(x,y);
    const k = c===0xff35b5 ? 0 : c===0x00eda4 ? 1 : c===0xffdc20 ? 2 : c===0x9df4ff ? 3 : -1;
    if (k<0) continue;
    let group = marks[k].find(o => Math.abs(o.x-x)<15 && Math.abs(o.y-y)<15);
    if (!group) { group={n:0,x:0,y:0}; marks[k].push(group); }
    group.x += (x-group.x)/++group.n;
    group.y += (y-group.y)/group.n;
  }
  const [shoulders,elbows,wrists,temples] = marks.map(list =>
    list.filter(o => o.n>=18).map(o => [o.x,o.y]).sort((a,b) => a[0]-b[0]));
  const linked = (a,b,color) => {
    let count = 0;
    for (let i=2;i<=8;i++) {
      const x = Math.round(a[0]+(b[0]-a[0])*i/10), y = Math.round(a[1]+(b[1]-a[1])*i/10);
      if (x>=0 && x<w && y>=0 && y<h && rgb(x,y)===color) count++;
    }
    return count>=5;
  };
  const poses = [], anchors = [];
  for (const left of temples) {
    const right = temples.find(p => p[0]-left[0]>34 && p[0]-left[0]<65 && Math.abs(p[1]-left[1])<6);
    if (!right) continue;
    const [x,y] = midpoint(left,right), span = distance(left,right)/.4;
    anchors.push({x,y,span,inferredHead:false});
  }
  // At face level both temple dots may disappear behind a forearm.
  for (const left of shoulders) for (const right of shoulders) {
    const span = right[0]-left[0];
    if (span < 85 || span > 160 || Math.abs(left[1]-right[1]) > 6) continue;
    const [x,base] = midpoint(left,right), y = base-.45*span;
    if (!anchors.some(a => Math.hypot(a.x-x,a.y-y)<.2*span)) anchors.push({x,y,span,inferredHead:true});
  }
  for (const {x,y,span,inferredHead} of anchors) {
    const pair = [-1,1].map(side => {
      const anchor = [x+side*.5*span, y+.45*span];
      const shoulder = shoulders.find(p => distance(p,anchor)<.12*span) ?? null;
      const matches = elbows.filter(p => distance(p,anchor)<1.1*span &&
        linked(shoulder ?? anchor,p,0x92acff));
      if (matches.length!==1) return null;
      const elbow = matches[0];
      const ends = wrists.filter(p => distance(p,elbow)<span && linked(elbow,p,0x48c8ff));
      return ends.length===1 ? {shoulder,elbow,wrist:ends[0]} : null;
    });
    const [l,r] = pair;
    if (!l && !r || l && r && (l.elbow===r.elbow || l.wrist===r.wrist)) continue;
    poses.push({crown:[x,y-.35*span],span,inferredHead,upperLinks:[!!l,!!r],shoulders:[l?.shoulder,r?.shoulder],
      arms:[l?.elbow,r?.elbow,l?.wrist,r?.wrist]});
  }
  return independentPoses(poses);
}

// MediaPipe has no crown landmark. Estimate it from a bilateral face pair
// plus a nose, using pixel distances so portrait and landscape agree.
function face(read) {
  const nose = read(0);
  if (!nose) return null;
  function pair(i,j,width) {
    const a=read(i), b=read(j);
    if (!a || !b || Math.abs(a[1]-b[1]) > .5*distance(a,b)) return null;
    const [x,y] = midpoint(a,b), span = distance(a,b)/width;
    if (!span || Math.abs(nose[0]-x) > .2*span || Math.abs(nose[1]-y) > .24*span) return null;
    return {x,y,span};
  }
  const eyes = pair(2,5,.18), ears = pair(7,8,.40);
  if (!eyes && !ears) return null;
  if (eyes && ears && Math.abs(Math.log(eyes.span/ears.span))>.55) return null;
  const {x,y} = eyes ?? ears;
  const span = eyes && ears ? (eyes.span+ears.span)/2 : (eyes ?? ears).span;
  return {crown:[x,y-(eyes ? .35 : .39)*span], span};
}

// Two confident, approximately horizontal shoulders and both complete arms
// in one pose can locate the head band without any facial landmark.
export function bodyAnchor(shoulders) {
  if (!shoulders.every(Boolean)) return null;
  const span = distance(...shoulders);
  if (!span || Math.abs(shoulders[0][1]-shoulders[1][1]) > .28*span) return null;
  const [x,y] = midpoint(...shoulders);
  // The head is above the shoulder midpoint in body coordinates.
  // Align the normal towards the top for either camera orientation.
  const dx=shoulders[1][0]-shoulders[0][0], dy=shoulders[1][1]-shoulders[0][1];
  return {span,crown:[x+.8*dy*Math.sign(dx),y-.8*Math.abs(dx)],inferredHead:true};
}

// A projected forearm across the expected face can corrupt even facial
// landmarks marked visible. Without occlusion, require corroboration from
// the other face points before discounting a contradictory measurement.
function supportsEstimate(body,arms,read) {
  if (!body || !arms.every(Boolean)) return false;
  if (!read(0) || (!(read(2) && read(5)) && !(read(7) && read(8)))) return true;
  const {crown:[x,y],span}=body;
  const centre=[x,y+.35*span];
  const nearby=[0,2,5,7,8].map(i=>read(i)).filter(p=>p && distance(p,centre)<.35*span);
  if (nearby.length>=4) return true;
  return [0,1].some(i=>{
    const [ex,ey]=arms[i], [wx,wy]=arms[i+2];
    if (ex===wx) return false;
    const t=(x-ex)/(wx-ex);
    return t>0 && t<1 && Math.abs(ey+t*(wy-ey)-y-.35*span)<.35*span;
  });
}

// Keep rejected joints available to the detector for this frame only.
// Callers still see just the independent poses, even for an empty result.
const frameEstimates = new WeakMap();

export function fromLandmarks(landmarks,w,h) {
  const poses = [];
  for (const pose of landmarks) {
    function read(i,confidence=.62) {
      const p = pose[i];
      if (!p || !(p.visibility>=confidence) || !((p.presence??1)>=confidence) ||
          !(p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1)) return null;
      return [p.x*w,p.y*h];
    }
    const body = bodyAnchor([read(11,.78),read(12,.78)]);
    const measured = face(read);
    const visible = measured && (!body || (
      distance(measured.crown,body.crown)<.3*body.span &&
      body.span>=.6*measured.span && body.span<=1.65*measured.span));
    const confidence = visible ? .62 : .78;
    const shoulders = [read(11,confidence),read(12,confidence)];
    const arms = [13,14,15,16].map(i => read(i,confidence));
    const head = visible ? measured : (supportsEstimate(body,arms,read) ? body : null);
    const hips = [read(23,.8),read(24,.8)];
    const hands = [0,1].map(side => {
      // Pose Landmarker supplies little finger, index and thumb, no palm
      // centre. Use a cluster only if at least two points corroborate it.
      const tips = [17,19,21].map(i=>read(i+side,.8)).filter(Boolean);
      return handCluster(tips,body?.span ?? head?.span ?? Infinity);
    });
    // Keep even unusable poses for conflict checks before filtering.
    poses.push({...head,shoulders,arms,hips,hands,multiple:landmarks.length>1,claims:[13,14,15,16].map(i => read(i)),
      shoulderClaims:[read(11),read(12)]});
  }
  const accepted = independentPoses(poses);
  if (accepted.length!==poses.length) frameEstimates.set(accepted,poses);
  return accepted;
}

function quality(p) {
  if (!p || ![p.x,p.y,p.visibility,p.presence ?? 1].every(n=>Number.isFinite(n) && n>=0 && n<=1)) return 0;
  return Math.min(p.visibility,p.presence ?? 1);
}

function singlePose(landmarks,w,h) {
  return Array.isArray(landmarks) && landmarks.length===1 && Array.isArray(landmarks[0]) &&
    [w,h].every(n=>Number.isFinite(n) && n>0);
}

function projection(elbow,wrist,tip) {
  const dx=wrist[0]-elbow[0], dy=wrist[1]-elbow[1];
  return (dx*(tip[0]-wrist[0])+dy*(tip[1]-wrist[1]))/Math.hypot(dx,dy);
}

// Equal weight for shoulder, elbow, wrist and the finger pair. Three tips
// must not outweigh a missing joint or rescue the other arm.
function support(pose,side,pixel,span) {
  const elbow=pose[13+side], wrist=pose[15+side];
  const e=pixel(elbow), w=pixel(wrist), other=pixel(pose[16-side]);
  const tips=[], forward=[];
  for (const i of [17,19,21]) {
    const p=pose[i+side], confidence=quality(p);
    if (confidence<.30) continue;
    const t=pixel(p), reach=distance(w,t);
    const along=projection(e,w,t);
    // A lateral thumb is fine. A tip on the other hand or pointing back
    // towards the elbow contradicts the chain, even if the mean looks good.
    if (reach>.55*span || reach+.03*span>=distance(other,t) || along<-.04*span) return null;
    tips.push(t);
    if (along>=.04*span && along>=.55*reach) forward.push({t,confidence});
  }
  const joints=quality(pose[11+side])+quality(elbow)+quality(wrist);
  const supported=forward.some((a,i)=>forward.slice(i+1).some(b=>{
    const gap=distance(a.t,b.t)/span;
    return gap>.005 && gap<=.47 && (joints+(a.confidence+b.confidence)/2)/4>=.50;
  }));
  if (!supported) return null;
  const hand=handCluster(tips,span);
  // Never swap the arms to make an X. The observed hand axis must favour
  // its own elbow over the alternative, including on mirrored input.
  const oppositeElbow=pixel(pose[14-side]);
  return hand.centre && projection(e,w,hand.centre)>projection(oppositeElbow,w,hand.centre)
    ? hand : null;
}

// Stateless single-pose fallback. No diagnostic or landmark is modified.
export function closePose(landmarks,w,h,diagnostic={}) {
  if (!singlePose(landmarks,w,h)) return null;
  const [pose]=landmarks, pixel=p=>[p.x*w,p.y*h];
  if (quality(pose[11])<.78 || quality(pose[12])<.78) return null;
  const body=bodyAnchor([pixel(pose[11]),pixel(pose[12])]);
  // Keep the detector's 46 px minimum and exclude distant poses even on
  // high-resolution inputs. Scale against the short side in either orientation.
  if (!body || body.span<Math.max(46,Math.min(w,h)/8)) return null;
  if ([13,14,15,16].some(i=>quality(pose[i])<.30)) return null;
  const hands=[0,1].map(side=>support(pose,side,pixel,body.span));
  if (!hands.every(Boolean)) return null;

  // Bridge the corroborated joints to the existing single-frame reader on
  // a private copy. Keep its face, torso and high-confidence finger vetoes.
  const supported=pose.slice();
  for (const i of [13,14,15,16]) {
    const p=pose[i];
    supported[i]={...p,visibility:Math.max(p.visibility,.78),presence:Math.max(p.presence ?? 1,.78)};
  }
  const [measured]=fromLandmarks([supported],w,h);
  if (!measured) return null;
  const candidate={...measured,hands};
  // features requires a crossing >12% from either end of BOTH segments
  // and enforces the head band, reach, symmetry and wrist separation.
  return connectedBody(candidate) && features(candidate)?.candidate ? candidate : null;
}

const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
const det=(a,b)=>a[0]*b[1]-a[1]*b[0];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];

// Pose provides only three finger points. Require a compact group and
// check its axis against each elbow before using it as fist evidence.
function fist(tips,elbow,wrist,otherElbow,axis,s) {
  if (!tips.every(Boolean)) return null;
  const diameter=Math.max(distance(tips[0],tips[1]),distance(tips[0],tips[2]),distance(tips[1],tips[2]));
  if (diameter<.005*s || diameter>.16*s) return null;
  const hand=handCluster(tips,s);
  const arm=sub(wrist,elbow), other=sub(wrist,otherElbow);
  const direction=sub(hand.centre,wrist);
  const reach=Math.hypot(...direction), length=Math.hypot(...arm);
  if (reach<.055*s || reach>.34*s || reach>.6*length || diameter>1.1*reach) return null;
  const forward=dot(arm,direction)/length;
  const outward=dot(axis,direction)/s, up=-Math.sign(axis[0])*det(axis,direction)/s;
  if (Math.min(outward,up)<.22*reach || forward<.75*reach ||
      forward<=dot(other,direction)/Math.hypot(...other)+.10*reach ||
      tips.some(q=>dot(arm,sub(q,wrist))<=0 || distance(q,wrist)>.4*s)) return null;
  return hand;
}

// The caller selects foreground mode. Only Pose points from this frame
// participate, including the three finger estimates on each side.
export function fistAxis(landmarks,w,h,diagnostic={}) {
  if (!singlePose(landmarks,w,h) || diagnostic?.foreground===false || diagnostic?.conflict) return null;
  const [p]=landmarks;
  const read=(i,min)=>quality(p[i])>=min ? [p[i].x*w,p[i].y*h] : null;
  const shoulders=[read(11,.85),read(12,.85)];
  const body=bodyAnchor(shoulders);
  if (!body || body.span<Math.max(46,.18*Math.min(w,h)) || body.crown[1]<=0) return null;
  const s=body.span;
  const arms=[read(13,.30),read(14,.30),read(15,.08),read(16,.08)];
  if (!arms.every(Boolean)) return null;
  const pose={...body,shoulders,arms,hips:[read(23,.8),read(24,.8)],
    shoulderClaims:shoulders,claims:arms,multiple:false};
  if (!connectedBody(pose)) return null;
  const raw=features(pose);
  if (!raw) return null;
  const {vector}=raw;
  const [interior,angle,,rise,,offset,clearance,ratio]=vector;
  // features measures both segment parameters on the original wrists.
  // Exclude endpoint contact even after projection roundoff.
  if (interior<=1e-9 || angle<=.58 || rise<=.18 || offset>.22 ||
      clearance<-.25-1e-9 || clearance>=.85 || ratio<.55) return null;
  const [a,b,u,v]=arms, x=sub(u,a), y=sub(v,b);
  const t=det(sub(b,a),y)/det(x,y);
  pose.cross=[a[0]+t*x[0],a[1]+t*x[1]];

  // Horizontal follows shoulder 11 to 12, including in a mirrored frame.
  const axis=sub(shoulders[1],shoulders[0]);
  const across=q=>dot(sub(q,shoulders[0]),axis)/(s*s)-.5;
  const above=q=>-Math.sign(axis[0])*det(axis,sub(q,shoulders[0]))/(s*s);
  const gap=across(b)-across(a);
  if (Math.min(-across(a),across(b))<.10 || gap<.30 || gap>1.55 ||
      Math.min(above(a),above(b))<.08 || Math.abs(above(a)-above(b))>.36 ||
      across(u)<=across(v) || Math.abs(above(u)-above(v))>.40) return null;
  for (const [shoulder,elbow,wrist] of [[shoulders[0],a,u],[shoulders[1],b,v]]) {
    const upper=distance(shoulder,elbow)/s, forearm=distance(elbow,wrist)/s;
    if (upper<.12 || upper>1.30 || forearm<.32 || forearm>1.45 ||
        upper<.15*forearm || upper>2.4*forearm) return null;
  }
  // With the face covered, the nominal eye line is .45 spans up from
  // the shoulders. Clear face points can only raise the forehead floor.
  const eyes=[read(2,.62),read(5,.62)], nose=read(0,.78);
  const height=above(pose.cross);
  if (eyes.every(Boolean) && height<(above(eyes[0])+above(eyes[1]))/2+.08-1e-9) return null;
  if (nose && (height<above(nose)+.14-1e-9 || Math.abs(across(nose)-across(pose.cross))>.40)) return null;
  const tips=side=>[17,19,21].map(i=>read(i+side,Number.EPSILON));
  pose.hands=[fist(tips(0),a,u,b,axis,s),fist(tips(1),b,v,a,sub(shoulders[0],shoulders[1]),s)];
  if (!pose.hands.every(Boolean)) return null;
  const [l,r]=pose.hands.map(hand=>across(hand.centre));
  if (Math.min(l,-r)<.06 || l-r<.20 || l-r>1.5) return null;
  // Only the two opening statistics can use the measured fists. Keep
  // intersection, angle, rise, height, symmetry and joint positions intact.
  vector[2]=Math.min(1,l-r);
  vector[10]=Math.min(1,2*Math.min(l,-r));
  return score(vector,weights)>=threshold ? {pose,vector} : null;
}

function qualifies(f) {
  return f?.candidate && score(f.vector,weights)>=threshold;
}

// Bind the second vector only to this exact, newly measured frame. Neither
// a copied pose nor a caller-supplied field can carry it to another body.
const fistVectors=new WeakMap();
function freezeFrame(value) {
  if (value && typeof value==='object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const part of Object.values(value)) freezeFrame(part);
  }
  return value;
}

export function foregroundPoses(poses,landmarks,w,h) {
  const estimates=frameEstimates.get(poses) ?? poses;
  if (!singlePose(landmarks,w,h) || estimates.length>1 || estimates[0]?.multiple) return poses;
  if (poses[0] && qualifies(features(poses[0]))) return poses;
  const close=closePose(landmarks,w,h);
  if (close && qualifies(features(close))) return [close];
  const axis=fistAxis(landmarks,w,h);
  if (!axis) return poses; // frameEstimates is keyed by the original array.
  const frame=freezeFrame([axis.pose]);
  fistVectors.set(frame,axis.vector);
  return frame;
}

// Check each available forearm before discarding incomplete estimates.
// A hidden second wrist does not make the first forearm independent.
function conflicts(a,b) {
  const scaleOf=p=>p.shoulders?.every(Boolean) ? distance(...p.shoulders) : p.span;
  const scale = Math.min(scaleOf(a),scaleOf(b) || scaleOf(a));
  if (b.crown && distance(a.crown,b.crown)<.22*scale) return true;
  const other = b.claims ?? b.arms;
  const origins = b.shoulderClaims ?? b.shoulders;
  // Two estimates can each drift by the existing joint tolerance. Only
  // enlarge the ambiguity region where the shoulder regions overlap.
  const tolerance = .16, overlap = 2*tolerance;
  const gap = (p,q) => p && q ? distance(p,q)/scale : Infinity;
  const touching = a.shoulders?.some(s => origins?.some(t => gap(s,t)<overlap));
  return [0,1].some(i => [0,1].some(j => {
    const elbow = gap(a.arms[i],other?.[j]);
    const wrist = gap(a.arms[i+2],other?.[j+2]);
    const shoulder = gap(a.shoulders?.[i],origins?.[j]);
    if (gap(a.hands?.[i]?.centre,b.hands?.[j]?.centre)<.11) return true;
    if (Math.min(shoulder,elbow,wrist)<.08) return true;
    // At an X the nearer hand can belong to the opposite shoulder. Check
    // either wrist, but keep an elbow tied to its own upper arm.
    return (touching && wrist < overlap) ||
      (shoulder < overlap && elbow < overlap) ||
      (elbow < tolerance && wrist < tolerance);
  }));
}

function independentPoses(poses,ignoreFingers=false) {
  return poses.filter((p,i) => p.crown?.[1]>0 && p.span>0 &&
    p.arms?.length===4 && p.arms.every(Boolean) &&
    (p.shoulders?.every(Boolean) || p.upperLinks?.every(Boolean)) &&
    connectedBody(ignoreFingers ? {...p,hands:undefined} : p) &&
    !poses.some((q,j) => i!==j && conflicts(p,q)));
}

function describe(p) {
  return {points:p.arms,shoulders:p.shoulders,f:features(p)};
}

// Only for retaining a displayed signal. The segment intersection must
// remain inside both forearms, above the chest, with separated wrists.
// Small changes in centring or spread can fail the stricter candidate gate.
function stillCrossed(f) {
  const [inside,angle,spread,rise,gap,offset,clearance,ratio,height]=f.vector;
  return !f.partial && inside>.10 && angle>.40 && spread>.12 && rise>.12 &&
    gap>.20 && offset<.30 && clearance>=-.62 && clearance<.85 && ratio>.40 && height>.26;
}

// Compare each chain on its original side after removing translation
// and scale. Never let a nearby shoulder centre alone refresh a latch.
function sameBody({f,shoulders,points},track) {
  if (f.partial || !track.shoulders?.every(Boolean) || Math.abs(Math.log(f.s/track.s))>.12) return false;
  const close=([x,y],[u,v])=>Math.hypot(
    (x-f.x)/f.s-(u-track.x)/track.s,(y-f.y)/f.s-(v-track.y)/track.s)<.16;
  return shoulders.every((p,i)=>close(p,track.shoulders[i])) &&
    points.every((p,i)=>close(p,track.points[i]));
}

// A rejected estimate can disprove a pending hold even if the identical
// X returns after the gap. Limit the reset to the affected shoulders.
function interruptsHold(p,estimates,track) {
  const shoulders=p.shoulderClaims ?? p.shoulders;
  if (!track.shoulders?.every(Boolean) || !shoulders?.some(Boolean) ||
      shoulders.some((s,i)=>s && distance(s,track.shoulders[i])>.22*track.s)) return false;
  const arms=p.claims ?? p.arms;
  if (arms?.some((joint,i)=>joint && distance(joint,track.points[i])>.16*track.s)) return true;
  // A second arm within upper-arm reach makes the missing chain ambiguous.
  return estimates.some(q=>q!==p && (q.claims ?? q.arms)?.some(joint=>
    joint && track.shoulders.some(s=>distance(joint,s)<=1.32*track.s)));
}

// Predict only where to look for one previously moving, still visible
// skeleton. All four joints must actually be observed in the new frame.
// A pause, a competing person or a changed arm shape cancels prediction.
function followsMotion(person, track, dt) {
  const {f,points}=person, v=track.motion;
  if (!v || f.partial || Math.abs(Math.log(f.s/track.s))>.08) return false;
  if (!f.candidate && !(track.latched && stillCrossed(f) && sameBody(person,track))) return false;
  const dx=f.x-track.x, dy=f.y-track.y;
  if (Math.hypot(dx-v.x*dt,dy-v.y*dt)>.14*f.s) return false;
  return points.every(([x,y],i)=>Math.hypot(
    x-track.points[i][0]-dx,y-track.points[i][1]-dy)<.10*f.s);
}

function rememberPose(track,{f,points,shoulders},time,predict) {
  const dt=time-track.seen;
  const motion=predict ? {x:(f.x-track.x)/dt,y:(f.y-track.y)/dt} : null;
  Object.assign(track,{points,shoulders,motion,seen:time,x:f.x,y:f.y,s:f.s});
}

// Resolve both directions against the same previous frame. A nearby new
// gesture cannot take the history of a closer, visibly released gesture.
function associate(people,tracks,previous,dt,solo) {
  const links = [];
  for (const person of people) for (const track of tracks) {
    const {x,y,s} = person.f;
    const d = Math.hypot(track.x-x,track.y-y)/s;
    const moving = d>=.22 && d<.36 && solo && track.seen===previous && followsMotion(person,track,dt);
    if ((d<.22 || moving) && Math.abs(Math.log(track.s/s))<.32) links.push({person,track,d});
  }
  links.sort((a,b) => a.d-b.d);
  return people.filter(person => {
    const [best,next] = links.filter(link => link.person===person);
    if (!best) return true;
    if (next && next.d-best.d<.14) return false;
    const other = links.find(link => link.track===best.track && link.person!==person);
    if (other && Math.abs(other.d-best.d)<.14) return false;
    if (!other || best.d<other.d) person.track=best.track;
    return true;
  });
}

export class Detector {
  constructor() { this.tracks=[]; this.last=-Infinity; this.interval=0; this.priorInterval=0; }
  // A new crop cannot inherit any hold time. Only carry the suppression
  // of already displayed events at the same location in the source.
  reframed(before,after,width,height,target={width,height}) {
    const next=new Detector();
    if (!before || !after || !width || !height) return next;
    next.last=this.last;
    next.interval=this.interval;
    next.priorInterval=this.priorInterval;
    const project=p=>p && [
      (before.x-after.x+p[0]*before.w/width)*target.width/after.w,
      (before.y-after.y+p[1]*before.h/height)*target.height/after.h,
    ];
    for (const t of this.tracks) {
      if (!t.latched) continue;
      const [x,y]=project([t.x,t.y]);
      // Even if it leaves the crop, retain this event until the normal
      // occlusion timeout. Never transfer unseen time to a newly visible X.
      next.tracks.push({x,y,s:t.s*before.w/after.w*target.width/width,seen:t.seen,count:0,rest:t.rest,latched:true,
        shoulders:t.shoulders?.map(project),points:t.points?.map(project)});
    }
    return next;
  }
  step(frame,time) { return this.observe(markerPoses(frame),time); }
  observe(poses,time) {
    const previous=this.last, dt=time-previous;
    // Replaying the same frame can redraw the overlay but cannot advance a hold.
    if (dt===0 && this.lastFrame) return {event:false,events:[],...this.lastFrame};
    if (dt<0) this.tracks=[];
    // Tighten the 150 ms tolerance only after two fast intervals. Using
    // the longer of the two avoids treating ordinary jitter as a gap.
    let limit = Math.max(.15,this.interval*1.5);
    if (this.priorInterval && this.interval) {
      limit = Math.min(limit,1.5*Math.max(this.priorInterval,this.interval));
    }
    const validInterval = dt>0 && dt<=maxGap+epsilon;
    const continuous = validInterval && dt<=limit+epsilon;
    this.priorInterval = validInterval ? this.interval : 0;
    this.interval = validInterval ? dt : 0;
    this.last=time;
    this.tracks = this.tracks.filter(o => time-o.seen <= (o.latched ? 1.5 : maxGap)+epsilon);
    for (const o of this.tracks) if (time-o.seen>maxGap+epsilon) { o.rest=null; o.count=0; }
    const estimates=frameEstimates.get(poses) ?? poses;
    // At a narrow crossing both wrists can be equally near a fist. Only
    // this single verified frame has already checked each axis against
    // both elbows. Keep the ordinary shoulder and torso checks.
    const vector=fistVectors.get(poses);
    const accepted=independentPoses(poses,!!vector);
    const rejected=estimates.filter(p=>!accepted.includes(p));
    for (const track of this.tracks) {
      if (track.count && !track.latched && rejected.some(p=>interruptsHold(p,estimates,track))) {
        track.count=0;
        track.motion=null;
      }
    }
    const people = accepted.map(describe).filter(({f}) => f && f.s>=46);
    if (vector && people.length===1) Object.assign(people[0].f,{candidate:true,vector});
    const events=[], active=[];
    const solo = continuous && estimates.length===1 && !estimates[0].multiple && this.tracks.length===1;
    const matched = associate(people,this.tracks,previous,dt,solo);
    // A finger veto still excludes the entire observation. Only an
    // unmatched, already signalled body can use the two complete chains.
    // Test ownership against ALL estimates, including partial neighbours.
    if (continuous && rejected.length && this.tracks.some(t=>t.latched)) {
      const vetoed=independentPoses(estimates,true).filter(p=>rejected.includes(p))
        .map(describe).filter(({f})=>f && f.s>=46 && stillCrossed(f));
      for (const person of associate(vetoed,this.tracks,previous,dt,solo)) {
        const {track}=person;
        if (!track?.latched || track.seen!==previous || matched.some(p=>p.track===track) ||
            !sameBody(person,track)) continue;
        rememberPose(track,person,time,solo);
        track.count=0;
        track.rest=null;
      }
    }
    for (const person of matched) {
      const {points,f} = person;
      let track = person.track;
      if (!track) { track={count:0,rest:null,latched:false}; this.tracks.push(track); }
      const observed = continuous && track.seen===previous ? dt : 0;
      const retained=track.latched && observed>0 && stillCrossed(f) && sameBody(person,track);
      // Require the same strict match after a skipped sample or a missing pose.
      if (track.count && observed===0 && !track.latched &&
          (Math.hypot(track.x-f.x,track.y-f.y)>.08*f.s ||
           Math.abs(Math.log(track.s/f.s))>.12 ||
           points.some((p,i)=>distance(p,track.points[i])>.16*f.s))) track.count=0;
      rememberPose(track,person,time,solo && observed>0 &&
        (retained || (track.count && f.candidate && !f.partial)));
      const yes = qualifies(f);
      if (!yes) {
        track.count=0;
        // A low score breaks confirmation, but a complete, still crossed
        // pose also breaks any release in progress for this same track.
        if (retained || (track.latched && f.candidate && !f.partial)) {
          track.rest=null;
          continue;
        }
        track.rest = track.rest===null ? 0 : track.rest+observed;
        if (track.rest+epsilon>=.85) track.latched=false;
        continue;
      }
      track.rest=null;
      if (!track.count) { track.held=0; track.partial=false; track.inferredHead=false; }
      else track.held+=observed;
      track.partial ||= f.partial;
      track.inferredHead ||= f.inferredHead;
      track.count++;
      const held = track.held;
      const sustained = held+1e-9>=holdSeconds && track.count>=6;
      const observation = {points,held,sustained,partial:f.partial,inferredHead:f.inferredHead,level:f.level};
      active.push(observation);
      if (!track.latched && sustained) {
        events.push({time,...observation,partial:track.partial,inferredHead:track.inferredHead}); track.latched=true;
      }
    }
    this.lastFrame = {active,visible:matched.length,partial:matched.some(({f}) => f.partial)};
    return {event:events.length>0,events,...this.lastFrame};
  }
}
