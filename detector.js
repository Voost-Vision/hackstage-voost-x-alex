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

// Scope the camera profile to the synchronous Pose read and its fallbacks.
// Restore it before evaluating manual hints, which also use fromLandmarks.
const classic = {joint:.62,covered:.78,fist:.85};
const sensitive = {joint:.50,covered:.50,fist:.50,score:.50};
let profile = classic;
export function enableSensitiveCamera() {
  const previous = profile;
  profile = sensitive;
  return () => { profile = previous; };
}

// Keep the score gate with the measured arms through foreground recovery
// and tracking. Synthetic markers and independent hints retain the trained gate.
const cameraArms = new WeakSet();
const scoreThreshold = arms => cameraArms.has(arms) ? sensitive.score : threshold;

export function fromLandmarks(landmarks,w,h) {
  const poses = [];
  for (const pose of landmarks) {
    function read(i,confidence=.62) {
      const p = pose[i];
      if (!p || !(p.visibility>=confidence) || !((p.presence??1)>=confidence) ||
          !(p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1)) return null;
      return [p.x*w,p.y*h];
    }
    const body = bodyAnchor([read(11,profile.covered),read(12,profile.covered)]);
    const measured = face(read);
    const visible = measured && (!body || (
      distance(measured.crown,body.crown)<.3*body.span &&
      body.span>=.6*measured.span && body.span<=1.65*measured.span));
    const confidence = visible ? profile.joint : profile.covered;
    const shoulders = [read(11,confidence),read(12,confidence)];
    const arms = [13,14,15,16].map(i => read(i,confidence));
    if (profile===sensitive) cameraArms.add(arms);
    const head = visible ? measured : (supportsEstimate(body,arms,read) ? body : null);
    const hips = [read(23,.8),read(24,.8)];
    const hands = [0,1].map(side => {
      // Pose Landmarker supplies little finger, index and thumb, no palm
      // centre. Use a cluster only if at least two points corroborate it.
      const tips = [17,19,21].map(i=>read(i+side,.8)).filter(Boolean);
      return handCluster(tips,body?.span ?? head?.span ?? Infinity);
    });
    // Keep even unusable poses for conflict checks before filtering.
    poses.push({...head,shoulders,arms,hips,hands,multiple:landmarks.length>1,
      claims:[13,14,15,16].map(i => read(i,profile.joint)),
      shoulderClaims:[read(11,profile.joint),read(12,profile.joint)]});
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
  if (quality(pose[11])<profile.covered || quality(pose[12])<profile.covered) return null;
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
    supported[i]={...p,visibility:Math.max(p.visibility,profile.covered),
      presence:Math.max(p.presence ?? 1,profile.covered)};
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
  const shoulders=[read(11,profile.fist),read(12,profile.fist)];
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
  if (profile===sensitive) cameraArms.add(arms);
  return score(vector,weights)>=scoreThreshold(arms) ? {pose,vector} : null;
}

// One measured X in a single sector. The caller owns mode and timing.
export function duoAxis(landmarks,w,h,diagnostic={}) {
  if (!singlePose(landmarks,w,h) || diagnostic?.conflict || diagnostic?.multiple ||
      diagnostic?.ambiguous || diagnostic?.foreground===false) return null;
  const [p]=landmarks;
  const read=i=>quality(p[i])>=sensitive.joint ? [p[i].x*w,p[i].y*h] : null;
  const shoulders=[11,12].map(read), arms=[13,14,15,16].map(read);
  if (!shoulders.every(Boolean) || !arms.every(Boolean)) return null;
  const s=distance(...shoulders);
  if (!Number.isFinite(s) || s<46) return null;

  // Locate the head independently of the shoulder midpoint. A nose alone
  // is usable in profile. A covered nose needs a bilateral measurement.
  const pair=(i,j)=>{
    const a=read(i), b=read(j);
    return a && b && distance(a,b)>0 ? midpoint(a,b) : null;
  };
  const eyes=pair(2,5), ears=pair(7,8), nose=read(0);
  const head=eyes ?? nose ?? ears;
  if (!head || [nose,ears].some(q=>q && distance(q,head)>.40*s)) return null;

  // Both parameters are computed on the actual forearms, before using
  // any palm evidence. Endpoint contact and extension-only Xs fail.
  const [a,b,u,v]=arms;
  const x=sub(u,a), y=sub(v,b), z=sub(b,a);
  const nx=Math.hypot(...x), ny=Math.hypot(...y), d=det(x,y);
  if (!d || Math.min(nx,ny)<.32*s || Math.max(nx,ny)>2.4*s) return null;
  const t=det(z,y)/d, k=det(z,x)/d;
  const interior=Math.min(t,k,1-t,1-k), angle=Math.abs(d)/(nx*ny);
  const ratio=Math.min(nx,ny)/Math.max(nx,ny);
  if (interior<=1e-9 || angle<=.52 || ratio<.40) return null;
  const cross=[a[0]+t*x[0],a[1]+t*x[1]];

  // The bisector follows a leaning X. It need not be perpendicular to
  // the shoulders. Orient the transverse axis from shoulder 11 to 12.
  const sum=[x[0]/nx+y[0]/ny,x[1]/nx+y[1]/ny];
  const length=Math.hypot(...sum);
  if (-sum[1]<.70*length) return null;
  const up=sum.map(n=>n/length);
  const sign=Math.sign(shoulders[1][0]-shoulders[0][0]);
  const side=[-sign*up[1],sign*up[0]];
  // The bisector by itself could turn a horizontal forearm and a raised
  // phone into two diagonals. Check against the image or measured roll.
  const diagonal=([dx,dy])=>{
    const norm=Math.hypot(dx,dy);
    if (!norm || Math.abs(dx)<.50*norm) return false;
    const right=[Math.abs(dx)/norm,Math.sign(dx)*dy/norm];
    return sign*dot(x,right)>.15*nx && -sign*dot(y,right)>.15*ny &&
      det(x,right)>.15*nx && det(y,right)>.15*ny;
  };
  const roll=eyes ? sub(read(5),read(2)) : ears ? sub(read(8),read(7)) : sub(shoulders[1],shoulders[0]);
  if (!diagonal([1,0]) && !diagonal(roll)) return null;
  const across=q=>dot(sub(q,head),side)/s;
  const lift=q=>dot(sub(q,head),up)/s;
  const centre=midpoint(...shoulders);
  const above=lift(cross)-lift(centre);
  const offset=Math.abs(across(cross)), gap=across(b)-across(a);
  const rise=Math.min(dot(x,up),dot(y,up))/s;
  if (across(shoulders[1])-across(shoulders[0])<.40 ||
      distance(head,centre)>1.30*s || lift(cross)<-.14 || above<.25 ||
      offset>.30 || rise<=.16 || across(a)>=-.08 || across(b)<=.08 ||
      gap<.28 || gap>2.5 || Math.min(dot(x,side),-dot(y,side))<=.08*s) return null;

  const hips=[read(23),read(24)];
  const pose={shoulders,arms,hips,span:s,cross,claims:arms,shoulderClaims:shoulders,multiple:false};
  if (!connectedBody(pose) || shoulders.some((q,i)=>distance(q,arms[i])>1.55*s)) return null;
  // Same crown convention as the face reader. All joint positions stay
  // in source pixels. The projection below is only for feature extraction.
  const margin=eyes ? .35 : .39;
  pose.crown=[head[0]+up[0]*margin*s,head[1]+up[1]*margin*s];
  const clearance=lift(cross)-margin;
  if (clearance>=.85 || pose.crown[1]<=0) return null;
  // A pair of measured tips can establish the opening of a palm or
  // fist. Close wrists require two distinct hands extending away from
  // each other and better aligned with their own forearm than the other.
  const hands=[0,1].map(i=>handCluster([17,19,21].map(j=>read(j+i)).filter(Boolean),s));
  const opening=[across(u),-across(v)];
  const narrow=interior<=.12 || Math.min(...opening)<=.04 || opening[0]+opening[1]<=.19;
  for (const i of [0,1]) {
    const {centre:tip,tips}=hands[i];
    if (!tip) {
      if (narrow) return null;
      continue;
    }
    const wrist=arms[i+2], direction=sub(tip,wrist);
    const reach=distance(wrist,tip), forward=projection(arms[i],wrist,tip);
    if (reach>.55*s || forward<-.04*s || distance(tip,arms[3-i])<reach-.03*s) return null;
    if (narrow && (reach<.04*s || forward<.60*reach ||
        forward<=projection(arms[1-i],wrist,tip)+.10*reach ||
        (1-2*i)*dot(direction,side)<=.15*reach || dot(direction,up)<=0 ||
        !tips.some(q=>distance(q,tip)>.0025*s) ||
        tips.some(q=>distance(q,wrist)>.65*s || projection(arms[i],wrist,q)<=0))) return null;
  }
  pose.hands=hands;
  if (!narrow && !connectedBody(pose)) return null;
  const [left,right]=narrow ? [across(hands[0].centre),-across(hands[1].centre)] : opening;
  if (Math.min(left,right)<=.04 || left+right<=.19) return null;
  const vector=[interior,angle,left+right,rise,gap,offset,clearance,ratio,
    2*above,Math.abs(lift(a)-lift(b)),2*Math.min(left,right)]
    .map(n=>Math.max(-1,Math.min(1,n)));
  return score(vector,weights)>=sensitive.score ? {pose,vector} : null;
}

function qualifies(f,arms) {
  return f?.candidate && score(f.vector,weights)>=scoreThreshold(arms);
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

// A steep shoulder line can make features() return null. Keep its usual
// tracking origin, using the measured shoulder span and axis clearance.
// Only the vector bound to the exact frame can activate this observation.
const axisLevels=new WeakMap();
function trackingFeatures(pose) {
  const level=axisLevels.get(pose);
  if (!level) return features(pose);
  const [x,y]=midpoint(...pose.shoulders), s=pose.span;
  return {x,y:y-.8*s,s,partial:false,inferredHead:false,level,candidate:false,vector:[]};
}

function foregroundUpgrade(original,landmarks,w,h) {
  if (original && qualifies(features(original),original.arms)) return null;
  const close=closePose(landmarks,w,h);
  if (close && qualifies(features(close),close.arms)) return {pose:close};
  const fist=fistAxis(landmarks,w,h);
  if (fist || profile!==sensitive) return fist;
  const axis=duoAxis(landmarks,w,h);
  if (axis) {
    cameraArms.add(axis.pose.arms);
    axisLevels.set(axis.pose,axis.vector[6]>0 ? 'above' : 'head');
  }
  return axis;
}

function verifiedFrame(frame,vectors) {
  if (vectors.size) {
    for (const pose of vectors.keys()) freezeFrame(pose);
    fistVectors.set(Object.freeze(frame),vectors);
  }
  return frame;
}

export function foregroundPoses(poses,landmarks,w,h) {
  const estimates=frameEstimates.get(poses) ?? poses;
  if (!singlePose(landmarks,w,h) || estimates.length>1 || estimates[0]?.multiple) return poses;
  const upgrade=foregroundUpgrade(poses[0],landmarks,w,h);
  if (!upgrade) return poses; // frameEstimates is keyed by the original array.
  const {pose,vector}=upgrade;
  return vector ? verifiedFrame([pose],new Map([[pose,vector]])) : [pose];
}

// A vertical line must separate the two upper bodies in monitor space.
// Include even weak, in-frame measurements: a wrist below the ordinary
// claim threshold may still participate in the neighbour's fist axis.
const disputedPairs=new WeakSet();
function horizontalRange(pose,estimate,w) {
  const xs=pose.slice(11,23).filter(p=>quality(p)>0).map(p=>p.x*w);
  if (estimate.crown) xs.push(estimate.crown[0]);
  return xs.length ? [Math.min(...xs),Math.max(...xs)] : null;
}

export function pairPoses(poses,landmarks,w,h) {
  const estimates=frameEstimates.get(poses) ?? poses;
  if (!Array.isArray(landmarks) || landmarks.length!==2 || estimates.length!==2 ||
      !landmarks.every(Array.isArray) || ![w,h].every(n=>Number.isFinite(n) && n>0)) {
    return foregroundPoses(poses,landmarks,w,h);
  }
  const [a,b]=landmarks.map((pose,i)=>horizontalRange(pose,estimates[i],w));
  if (!a || !b) return poses;
  const frame=[], vectors=new Map();
  if (a[1]>=b[0] && b[1]>=a[0]) {
    disputedPairs.add(frame);
    frameEstimates.set(frame,estimates);
    return frame;
  }
  // estimates includes rejected neighbours in sector order. Replace only
  // the measured slot that won promotion, preserving every missing chain
  // for interruptsHold without counting a recovered body as its own rival.
  const measured=estimates.map((raw,i)=>{
    const original=poses.includes(raw) ? raw : null;
    const upgrade=foregroundUpgrade(original,[landmarks[i]],w,h);
    // Keep the new pose's identity for its private tracking anchor.
    const candidate=upgrade?.pose ?? original;
    if (upgrade) candidate.multiple=true;
    if (!candidate || conflicts(candidate,estimates[1-i])) return raw;
    frame.push(candidate);
    if (upgrade?.vector) vectors.set(candidate,upgrade.vector);
    return candidate;
  });
  if (frame.length<measured.length) frameEstimates.set(frame,measured);
  return verifiedFrame(frame,vectors);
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

function independentPoses(poses,ignoreFingers=()=>false) {
  return poses.filter((p,i) => p.crown?.[1]>0 && p.span>0 &&
    p.arms?.length===4 && p.arms.every(Boolean) &&
    (p.shoulders?.every(Boolean) || p.upperLinks?.every(Boolean)) &&
    connectedBody(ignoreFingers(p) ? {...p,hands:undefined} : p) &&
    !poses.some((q,j) => i!==j && conflicts(p,q)));
}

function describe(p) {
  return {points:p.arms,shoulders:p.shoulders,f:trackingFeatures(p)};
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
function interruptsHold(p,estimates,track,disputed) {
  const shoulders=p.shoulderClaims ?? p.shoulders;
  if (!track.shoulders?.every(Boolean) || !shoulders?.some(Boolean) ||
      shoulders.some((s,i)=>s && distance(s,track.shoulders[i])>.22*track.s)) return false;
  if (disputed) return true;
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
  // Opt in per detector. A paused overlay is never a new observation.
  sticky=false;

  #nearX(f,anchor) {
    if (f.candidate || stillCrossed(f)) return true;
    // A verified fist crossing can be very close to the wrists. Losing
    // its tips may pause it only while both measured segments still cross.
    const [inside,angle,spread,rise,,,clearance]=f.vector;
    return anchor.fist && inside>epsilon && spread>0 && angle>.58 && rise>.18 && clearance>=-.25;
  }

  // An absent body can wait while its neighbours continue. A new body,
  // conflicting chains or a rejected torso cannot stand in for that loss.
  #canWait(anchor,estimates,people) {
    if (!anchor.shoulders?.every(Boolean)) return false;
    const compatible=(joints,prior)=>!joints || joints.every((p,i)=>!p || distance(p,prior[i])<=.16*anchor.s);
    let local,unassigned=false;
    for (const p of estimates) {
      const person=people.find(q=>q.points===p.arms);
      if (person?.track) continue;
      const shoulders=p.shoulderClaims ?? p.shoulders, arms=p.claims ?? p.arms;
      if (!shoulders?.some(Boolean) && !arms?.some(Boolean)) continue;
      unassigned=true;
      if (person || !compatible(shoulders,anchor.shoulders) || !compatible(arms,anchor.points)) continue;
      if (local) return false;
      local=p;
    }
    if (!local && unassigned) return false;
    const last={arms:anchor.points,shoulders:anchor.shoulders,crown:[anchor.x,anchor.y]};
    if (estimates.some(q=>q!==local && conflicts(last,q))) return false;
    if (!local) return true;
    // Missing joints cannot hide a reversed torso or two wrists coming
    // apart. The old joints are used for vetoes only, never for credit.
    const arms=local.claims ?? local.arms, shoulders=local.shoulderClaims ?? local.shoulders;
    if (!connectedBody({shoulders,hips:local.hips,arms:anchor.points.map((p,i)=>arms?.[i] ?? p)})) return false;
    const f=features(local);
    if (f) return this.#nearX(f,anchor);
    if (!arms?.[2] || !arms[3]) return true;
    const [a,b]=shoulders?.every(Boolean) ? shoulders : anchor.shoulders;
    return dot(sub(arms[2],arms[3]),sub(b,a))>0 && (anchor.fist || distance(arms[2],arms[3])>.12*anchor.s);
  }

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
    for (const o of this.tracks) {
      if (time-o.seen>maxGap+epsilon) { o.rest=null; o.count=0; }
      // Weak frames may refresh association and duplicate suppression,
      // but never move the deadline for the last verified observation.
      if (this.sticky && o.count && (!o.lastX || time-o.lastX.seen>maxGap+epsilon)) o.count=0;
    }
    const estimates=frameEstimates.get(poses) ?? poses;
    // At a narrow crossing both wrists can be equally near a fist. Only
    // a verified pose in this exact frame has checked each axis against
    // both elbows. Keep the ordinary shoulder and torso checks.
    const vectors=fistVectors.get(poses), disputed=disputedPairs.has(poses);
    const accepted=independentPoses(poses,p=>vectors?.has(p));
    const rejected=estimates.filter(p=>!accepted.includes(p));
    for (const track of this.tracks) {
      const anchor=this.sticky ? track.lastX : track;
      if (track.count && (this.sticky || !track.latched) &&
          rejected.some(p=>interruptsHold(p,estimates,anchor,disputed))) {
        track.count=0;
        track.motion=null;
      }
    }
    const people = accepted.map(p=>{
      const person=describe(p), vector=vectors?.get(p);
      if (person.f && vector) Object.assign(person.f,{candidate:true,vector});
      if (this.sticky && vector) person.fist=true;
      return person;
    }).filter(({f}) => f && f.s>=46);
    const events=[], active=[];
    const solo = continuous && estimates.length===1 && !estimates[0].multiple && this.tracks.length===1;
    const matched = associate(people,this.tracks,previous,dt,solo);
    if (this.sticky) for (const track of this.tracks) {
      if (!track.count || matched.some(p=>p.track===track)) continue;
      if (disputed || !this.#canWait(track.lastX,estimates,people)) track.count=0;
      track.motion=null;
    }
    // A finger veto still excludes the entire observation. Only an
    // unmatched, already signalled body can use the two complete chains.
    // Test ownership against ALL estimates, including partial neighbours.
    if (continuous && !disputed && rejected.length && this.tracks.some(t=>t.latched)) {
      const vetoed=independentPoses(estimates,()=>true).filter(p=>rejected.includes(p))
        .map(describe).filter(({f})=>f && f.s>=46 && stillCrossed(f));
      for (const person of associate(vetoed,this.tracks,previous,dt,solo)) {
        const {track}=person;
        if (!track?.latched || track.seen!==previous || matched.some(p=>p.track===track) ||
            !sameBody(person,track)) continue;
        rememberPose(track,person,time,solo);
        if (!this.sticky) track.count=0;
        track.rest=null;
      }
    }
    for (const person of matched) {
      const {points,f} = person;
      let track = person.track;
      if (!track) { track={count:0,rest:null,latched:false}; this.tracks.push(track); }
      const observed = continuous && track.seen===previous ? dt : 0;
      const retained=track.latched && observed>0 && stillCrossed(f) && sameBody(person,track);
      const yes = qualifies(f,points);
      const lastX=this.sticky && track.count && track.lastX;
      // The first valid frame after a pause counts once, with zero elapsed time.
      const credited=lastX && lastX.seen!==previous ? 0 : observed;
      // Consecutive verified Xs already passed association. Only a pause
      // needs the six joints to agree with the last verified body.
      if (lastX && (!yes || !credited) && (!sameBody(person,lastX) ||
          Math.hypot(lastX.x-f.x,lastX.y-f.y)>.16*f.s+epsilon)) track.count=0;
      // Require the same strict match after a skipped sample or a missing pose.
      const anchor=lastX || track;
      if (track.count && credited===0 && (this.sticky || !track.latched) &&
          (Math.hypot(anchor.x-f.x,anchor.y-f.y)>.08*f.s ||
           Math.abs(Math.log(anchor.s/f.s))>.12 ||
           points.some((p,i)=>distance(p,anchor.points[i])>.16*f.s))) track.count=0;
      rememberPose(track,person,time,solo && observed>0 &&
        (retained || (track.count && f.candidate && !f.partial)));
      if (!yes) {
        if (lastX && track.count && this.#nearX(f,lastX)) continue;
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
      else track.held+=credited;
      track.partial ||= f.partial;
      track.inferredHead ||= f.inferredHead;
      track.count++;
      const held = track.held;
      const sustained = held+1e-9>=holdSeconds && track.count>=6;
      const observation = {points,held,sustained,partial:f.partial,inferredHead:f.inferredHead,level:f.level};
      if (this.sticky) track.lastX={x:f.x,y:f.y,s:f.s,points,shoulders:person.shoulders,
        seen:time,fist:person.fist,observation};
      active.push(observation);
      if (!track.latched && sustained) {
        events.push({time,...observation,partial:track.partial,inferredHead:track.inferredHead}); track.latched=true;
      }
    }
    if (this.sticky) for (const track of this.tracks) {
      if (track.count && track.held>0 && track.lastX.seen!==time) active.push({...track.lastX.observation,paused:true});
    }
    this.lastFrame = {active,visible:matched.length,partial:matched.some(({f}) => f.partial)};
    return {event:events.length>0,events,...this.lastFrame};
  }
}
