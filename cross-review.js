import {distance} from './geometry.js';
import {CrossHold,handEvidence,raisedHands} from './hand-evidence.js';
import {Detector,holdSeconds} from './detector.js';

// A second, operator-only observation channel. Never merge its observations
// into the automatic detector. The hand model can disagree on left/right
// when the forearms occlude each other, even at high confidence.
const xy = ([x,y]) => ({x,y});
const sub = (a,b) => [a[0]-b[0], a[1]-b[1]];
const det = (a,b) => a[0]*b[1]-a[1]*b[0];
const dot = (a,b) => a[0]*b[0]+a[1]*b[1];
const length = a => Math.hypot(...a);
const align = (a,b) => dot(a,b)/(length(a)*length(b));
const valid = p => Number.isFinite(p?.x) && Number.isFinite(p.y) &&
  p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1;
const visible = (p,c) => valid(p) && p.visibility>=c && (p.presence??1)>=c;
const midpoint = (a,b) => [(a[0]+b[0])/2,(a[1]+b[1])/2];

// Missing joints and merged wrists are common during occlusion. Only
// confident Pose measurements can contradict a hand-only projection.
function clearRelease(pose,width,height) {
  if (![11,12,15,16].every(i=>visible(pose?.[i],.8))) return false;
  const [a,b,u,v]=[11,12,15,16].map(i=>[pose[i].x*width,pose[i].y*height]);
  if (u[1]>a[1] && v[1]>b[1]) return true;
  return [13,14].every(i=>visible(pose[i],.8)) &&
    (pose[13].x-pose[14].x)*(a[0]-b[0])>0 &&
    (u[0]-v[0])*Math.sign(a[0]-b[0])>.12*distance(a,b);
}

function candidate(pose,palms,px) {
  if (![11,12].every(i=>visible(pose[i],.78)) ||
      ![13,14].every(i=>visible(pose[i],.62)) || !visible(pose[0],.6)) return null;
  const [a,b,e,f]=[11,12,13,14].map(i=>px(pose[i]));
  const s=distance(a,b), centre=midpoint(a,b);
  if (s<46 || Math.abs(a[1]-b[1])>.28*s || (a[0]-b[0])*(e[0]-f[0])<=0 ||
      Math.abs(e[0]-f[0])<.3*s || Math.abs(e[1]-f[1])>.75*s ||
      distance(a,e)>1.3*s || distance(b,f)>1.3*s) return null;
  // Select the uniquely better pairing by alignment with measured palm
  // axes. Do not construct a crossing simply by sorting the wrists.
  const fit=(elbow,hand)=>align(sub(hand.wrist,elbow),hand.axis);
  const options=[palms,[palms[1],palms[0]]].map(([l,r])=>{
    const f1=fit(e,l),f2=fit(f,r);
    return {l,r,total:f1+f2,worst:Math.min(f1,f2)};
  }).sort((p,q)=>q.total-p.total);
  const {l,r,worst,total}=options[0];
  if (!(worst>.86 && total>options[1].total+.45)) return null;
  const u=l.wrist, v=r.wrist, x=sub(u,e), y=sub(v,f), z=sub(f,e);
  const d=det(x,y), h=det(z,y)/d, k=det(z,x)/d;
  if (!(Math.min(h,1-h,k,1-k)>.10 && Math.abs(d)>.58*length(x)*length(y))) return null;
  const cross=[e[0]+h*x[0],e[1]+h*x[1]];
  const nose=px(pose[0]);
  if ((e[0]-f[0])*(u[0]-v[0])>=0 || distance(u,v)<=.2*s+1e-8 || distance(u,v)>1.25*s ||
      Math.abs(u[1]-v[1])>.48*s || Math.max(x[1],y[1])>-.18*s ||
      cross[1]>centre[1]-.12*s || cross[1]<centre[1]-1.7*s ||
      Math.abs(cross[0]-centre[0])>.52*s || Math.abs(cross[0]-nose[0])>.45*s ||
      cross[1]>nose[1]+.45*s || Math.abs(nose[0]-centre[0])>.4*s) return null;
  for (const [arm,palm] of [[x,l],[y,r]]) {
    const n=length(arm);
    if (n<.35*s || n>1.85*s || n<1.6*length(palm.axis) || n>6.5*length(palm.axis)) return null;
  }
  // Pose often loses a wrist for a few frames. Record agreement separately
  // and require independent support over the observation, not just at onset.
  const support=[[15,u],[16,v]].some(([i,w])=>visible(pose[i],.62) && distance(px(pose[i]),w)<.25*s);
  if (!support && worst<.96) return null;
  const disagreement=[[15,u],[16,v]].some(([i,w])=>!visible(pose[i],.62) || distance(px(pose[i]),w)>.25*s);
  return {points:[e,f,u,v],s,cross,pose,shoulders:[a,b],support,ambiguous:disagreement};
}

export function pairedArms(poses,hands,width,height,diagnostic={}) {
  if (!Array.isArray(poses) || !Array.isArray(hands) || hands.length!==2 ||
      ![width,height].every(n=>Number.isFinite(n)&&n>0)) return null;
  const px=p=>[p.x*width,p.y*height];
  if (!['Left','Right'].every(side=>hands.some(h=>h?.handedness===side && h.score>=.75 && h.score<=1))) return null;
  const palms=[];
  for(const hand of hands) {
    const points=hand.landmarks;
    if (points?.length!==21 || !Array.from(points).every(valid)) return null;
    const wrist=px(points[0]);
    const bases=[5,9,13,17].map(i=>px(points[i]));
    const middle=midpoint(midpoint(bases[0],bases[1]),midpoint(bases[2],bases[3]));
    const axis=sub(middle,wrist);
    if (length(axis)<5 || axis[1]>=0 || bases.some(b=>distance(b,middle)>length(axis))) return null;
    palms.push({wrist,axis});
  }
  const matches=poses.map(p=>p && candidate(p,palms,px)).filter(Boolean);
  if (matches.length>1) diagnostic.conflict=true;
  if (matches.length!==1) return null;
  const match=matches[0];
  // Even an incomplete second body makes the pairing uncertain.
  if (poses.length>1) match.ambiguous=true;
  return match;
}

// All review methods see the same monitor. Keep one card per continuous
// crossing, even if gloves, sleeves and fingers become visible in turn.
export class ReviewEpisodes {
  constructor() { this.reset(); }
  reset() { this.tracks=[]; }

  track(ms,center,size,available=this.tracks,anchor='elbows') {
    let best, gap=Infinity;
    for (const row of available) {
      // An unmatched pair of elbows must never move or rearm a shoulder track.
      if (row.anchor!==anchor) continue;
      const d=distance(center,row.center);
      if (d<gap && d<.35*Math.min(row.size,size) && Math.abs(Math.log(size/row.size))<.35) {
        best=row;
        gap=d;
      }
    }
    if (!best) {
      best={ms,center,size,anchor,episode:{}};
      this.tracks.push(best);
    } else if (ms>=best.ms) Object.assign(best,{ms,center,size});
    return best;
  }

  // Only maintain continuity here. An intersection alone cannot start a
  // hold, contribute time to a detector, or produce any kind of card.
  crossed([e,f,u,v],base) {
    if (!e || !f || !u || !v || Math.max(u[1],v[1])>=base) return false;
    const a=sub(u,e), b=sub(v,f), c=sub(f,e), d=det(a,b);
    if (!d) return false;
    const h=det(c,b)/d, k=det(c,a)/d;
    return h>0 && h<1 && k>0 && k<1 && e[1]+h*a[1]<base;
  }

  frame(ms,landmarks,{width,height},result) {
    this.tracks=this.tracks.filter(row=>ms-row.ms<=850);
    const available=new Set(this.tracks), bodies=[];
    for (const pose of landmarks) {
      const read=(i,min)=>visible(pose?.[i],min) ? [pose[i].x*width,pose[i].y*height] : null;
      const [a,b,...arms]=[11,12,13,14,15,16].map(i=>read(i,.45));
      const span=a && b && distance(a,b);
      if (!span) continue;
      const row=this.track(ms,midpoint(a,b),span,available,'shoulders');
      available.delete(row);
      if (this.crossed(arms,row.center[1])) row.episode.rest=undefined;
      else {
        row.episode.rest ??= ms;
        if (ms-row.episode.rest>=850) row.episode={};
      }
      // Capture this episode for delayed replies. Preserve the start of
      // a release in the next frame only if Pose actually saw both arms.
      if (row.latest && arms.every(Boolean)) row.latest.nextArms=ms;
      row.latest={shoulders:[a,b],elbows:arms.slice(0,2),episode:row.episode,
        measuredElbows:[arms[0] ?? read(13,.30),arms[1] ?? read(14,.30)],
        released:clearRelease(pose,width,height)};
      bodies.push(row.latest);
    }
    const review=(points,trigger,automatic=false)=>{
      if (!points) return false;
      // The worker measured these exact shoulders in this frame. Never
      // substitute elbows or search current tracks for a delayed reply.
      let body;
      if (Array.isArray(points)) {
        body=bodies.find(({elbows})=>elbows.every((p,i)=>p && distance(p,points[i])<1e-6));
      } else {
        const matches=bodies.filter(({shoulders})=>shoulders.every((p,i)=>
          points.shoulders?.[i] && distance(p,points.shoulders[i])<1e-6));
        if (matches.length!==1 || automatic) return false;
        body=matches[0];
        // Use the capture frame, even when the worker replies after Pose moved on.
        if (!trigger && body.released) return false;
      }
      return this.observe(ms,points,trigger,automatic,body?.episode,body?.nextArms);
    };
    // Foreground Pose accepts weaker elbows. They identify a detector
    // result only, never a crossing, a release or a delayed worker reply.
    const primary=(points,automatic)=>{
      if (!Array.isArray(points)) return false;
      const matches=bodies.filter(({measuredElbows})=>measuredElbows.every((p,i)=>
        p && p[0]===points[i]?.[0] && p[1]===points[i]?.[1]));
      return this.observe(ms,points,false,automatic,matches.length===1 ? matches[0].episode : undefined);
    };
    const events=result.events.filter(({points})=>primary(points,true));
    for (const {points} of result.active) primary(points,false);
    return {events,review};
  }

  observe(ms,points,trigger,automatic=false,episode,nextArms) {
    if (!points) return false;
    if (!episode) {
      if (!Array.isArray(points)) return false;
      this.tracks=this.tracks.filter(row=>ms-row.ms<=850);
      const center=midpoint(points[0],points[1]);
      const size=Math.max(distance(points[0],points[1]),distance(points[2],points[3]));
      episode=this.track(ms,center,size).episode;
    }
    // Only evidence captured during the apparent rest may interrupt it.
    if (episode.rest!==undefined && ms>=episode.rest) episode.rest=nextArms;
    if (episode.automatic) return false;
    if (automatic) {
      episode.card?.remove();
      episode.card=null;
      episode.automatic=true;
      return true;
    }
    if (!trigger || episode.hinted) return false;
    episode.hinted=true;
    return episode;
  }
}

export class CrossReview {
  constructor(){this.reset()}
  reset(){
    this.hold=new CrossHold();
    this.lastRaised=null;
    this.last=null;
    this.activePoints=null;
    this.paused=false;
    this.latched=false;
    this.agreement=new Detector();
    this.held=0;
    this.count=0;
    this.supported=0;
    this.ambiguous=false;
    this.end=-Infinity;
    this.interval=0;
  }
  observe(poses,hands,width,height,time,primary=false,foreground=false) {
    if (!Number.isFinite(time)) { this.reset(); return null; }
    this.activePoints=null;
    if (time<=this.end) return null;
    const hit=this.#observeArms(poses,hands,width,height,time,primary);
    if (foreground!==true || !Array.isArray(poses) || poses.length!==1) {
      if (this.lastRaised!==null) this.hold.reset();
      this.lastRaised=null;
      return hit;
    }
    const evidence=primary ? null : raisedHands(poses,hands,width,height);
    // Pose can observe a complete release between two worker samples.
    // Rearm the clock, leaving the decision to show a new card to the episode.
    const conflict=primary || clearRelease(poses[0],width,height);
    if (evidence && !conflict) {
      if (this.lastRaised!==null && time-this.lastRaised+1e-9>=.85) this.hold.reset();
      this.lastRaised=time;
    }
    const hint=this.hold.observe(evidence && {
      shoulders:evidence.shoulders.map(xy), wrists:evidence.wrists.map(xy),
      cross:xy(evidence.cross), s:evidence.s,
    },time,conflict);
    if (hit || !evidence) return hit;
    if (hint || !this.activePoints) {
      this.activePoints={shoulders:evidence.shoulders,wrists:evidence.wrists};
    }
    return hint ? {fromHandsOnly:true,ambiguous:true,held:hint.held} : null;
  }

  #observeArms(poses,hands,width,height,time,primary) {
    const step=time-this.end;
    const limit=Math.min(.45,Math.max(.25,1.5*this.interval));
    this.interval=step<=.45+1e-9 ? step : 0;
    this.end=time;
    // The worker can skip every frame of a release. Rearm on the next
    // sample too; the per-body episode still owns any existing card.
    const elapsed=time-(this.last?.time??-Infinity);
    if (elapsed+1e-9>=.85) this.latched=false;
    const agree=handEvidence(poses,hands,width,height);
    const strict=this.agreement.observe(agree,time);
    const diagnostic={};
    const p=pairedArms(poses,hands,width,height,diagnostic);
    if (primary) this.latched=true;
    if (!p && !strict.active.length) {
      // Elbows can disappear behind the crossing. If BOTH observed hands
      // stay at the same unique locations, pause briefly, never counting
      // the obscured interval. Release or ambiguous ownership resets it.
      const prev=this.last;
      const anchors=hands?.map(hand=>hand?.landmarks?.[0]) ?? [];
      if (!diagnostic.conflict && prev && elapsed<=.36+1e-9 && anchors.length===2 && anchors.every(valid) &&
          prev.wrists.every(w=>anchors.filter(p=>
            distance(w,[p.x*width,p.y*height])<.24*prev.scale).length===1)) {
        this.paused=true;
      } else {
        this.held=this.count=this.supported=0;
        this.paused=false;
      }
      return null;
    }
    const points=p?.points ?? strict.active[0].points;
    const anchor=midpoint(points[2],points[3]), scale=distance(points[2],points[3]);
    const shoulders=p?.shoulders ?? agree[0].shoulders;
    const span=distance(...shoulders);
    const prev=this.last;
    const continuousBody=prev && Math.abs(Math.log(span/prev.span))<.25 &&
      shoulders.every((point,i)=>distance(point,prev.shoulders[i])<.22*span &&
        distance(points[i],prev.elbows[i])<.25*span);
    if (continuousBody && time-prev.time<=(this.paused ? .36 : limit)+1e-9 &&
        distance(anchor,prev.anchor)<.42*scale && Math.abs(Math.log(scale/prev.scale))<.35 &&
        this.count>0) {
      if (!this.paused) this.held+=time-prev.time;
    }
    else {
      this.held=this.count=this.supported=0;
      this.ambiguous=false;
    }
    this.paused=false;
    if (!continuousBody && prev && !primary) this.latched=false;
    this.activePoints=points;
    this.last={time,anchor,scale,wrists:points.slice(2),span,shoulders,elbows:points.slice(0,2)};
    this.count++;
    if (p?.support || strict.active.length) this.supported++;
    this.ambiguous ||= Boolean(p?.ambiguous);
    if (this.latched || this.held+1e-9<holdSeconds || this.count<6 || this.supported*2<this.count) return null;
    this.latched=true;
    return {points,held:this.held,ambiguous:this.ambiguous};
  }
}
