import {distance} from './geometry.js';
import {handEvidence} from './hand-evidence.js';
import {Detector,holdSeconds} from './detector.js';

// A second, operator-only observation channel. Never merge its observations
// into the automatic detector. The hand model can disagree on left/right
// when the forearms occlude each other, even at high confidence.
const sub = (a,b) => [a[0]-b[0], a[1]-b[1]];
const det = (a,b) => a[0]*b[1]-a[1]*b[0];
const dot = (a,b) => a[0]*b[0]+a[1]*b[1];
const length = a => Math.hypot(...a);
const align = (a,b) => dot(a,b)/(length(a)*length(b));
const valid = p => Number.isFinite(p?.x) && Number.isFinite(p.y) &&
  p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1;
const visible = (p,c) => valid(p) && p.visibility>=c && (p.presence??1)>=c;
const midpoint = (a,b) => [(a[0]+b[0])/2,(a[1]+b[1])/2];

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

// Both review methods see the same monitor. Keep one card per continuous
// crossing, even if gloves, sleeves and fingers become visible in turn.
export class ReviewEpisodes {
  constructor() { this.reset(); }
  reset() { this.shown=[]; }
  observe(ms,points,trigger,automatic=false) {
    this.shown=this.shown.filter(row=>ms-row.ms<=850);
    if (!points) return false;
    const center=midpoint(points[0],points[1]);
    const size=Math.max(distance(points[0],points[1]),distance(points[2],points[3]));
    const known=this.shown.find(r=>distance(center,r.center)<.35*Math.min(r.size,size));
    if (known) {
      if (automatic) {
        known.card?.remove();
        known.card=null;
      }
      // The worker can finish after the next synchronous Pose observation.
      if (ms>=known.ms) Object.assign(known,{ms,center,size});
      return false;
    }
    if (!trigger && !automatic) return false;
    const episode={ms,center,size};
    this.shown.push(episode);
    return automatic ? false : episode;
  }
}

export class CrossReview {
  constructor(){this.reset()}
  reset(){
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
  observe(poses,hands,width,height,time,primary=false) {
    if (!Number.isFinite(time)) { this.reset(); return null; }
    if (time<=this.end) this.reset();
    const step=time-this.end;
    const limit=Math.min(.45,Math.max(.25,1.5*this.interval));
    this.interval=step<=.45+1e-9 ? step : 0;
    this.end=time;
    this.activePoints=null;
    const agree=handEvidence(poses,hands,width,height);
    const strict=this.agreement.observe(agree,time);
    const diagnostic={};
    const p=pairedArms(poses,hands,width,height,diagnostic);
    if (primary) this.latched=true;
    if (!p && !strict.active.length) {
      const elapsed=time-(this.last?.time??-Infinity);
      if (elapsed>.85) this.latched=false;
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
