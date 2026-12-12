import {distance,features,score} from './geometry.js';
import {weights,threshold} from './classifier.js';

export const holdSeconds = 1.2;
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
  const poses = [];
  for (const left of temples) {
    const right = temples.find(p => p[0]-left[0]>34 && p[0]-left[0]<65 && Math.abs(p[1]-left[1])<6);
    if (!right) continue;
    const [x,y] = midpoint(left,right), span = distance(left,right)/.4;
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
    if (!l || !r || l.elbow===r.elbow || l.wrist===r.wrist) continue;
    poses.push({crown:[x,y-.35*span],span,shoulders:[l.shoulder,r.shoulder],
      arms:[l.elbow,r.elbow,l.wrist,r.wrist]});
  }
  return poses;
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

export function fromLandmarks(landmarks,w,h) {
  const poses = [];
  for (const pose of landmarks) {
    function read(i,confidence=.62) {
      const p = pose[i];
      if (!p || !(p.visibility>=confidence) || !((p.presence??1)>=.6) ||
          !(p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1)) return null;
      return [p.x*w,p.y*h];
    }
    const shoulders = [read(11),read(12)];
    const confidence = shoulders.includes(null) ? .75 : .62;
    const head = face(i => read(i,confidence));
    const arms = [13,14,15,16].map(i => read(i,confidence));
    if (!head || head.crown[1]<=0 || arms.includes(null)) continue;
    poses.push({...head,shoulders,arms});
  }
  return poses;
}

// Two person estimates sharing a forearm cannot provide independent
// evidence of who made the gesture. Exclude both until unambiguous.
function sharesArm(a,b) {
  const tolerance = .13*Math.min(a.span,b.span);
  return [0,1].some(i => [0,1].some(j =>
    distance(a.arms[i],b.arms[j]) < tolerance && distance(a.arms[i+2],b.arms[j+2]) < tolerance));
}

export class Detector {
  constructor() { this.tracks=[]; this.last=-Infinity; }
  step(frame,time) { return this.observe(markerPoses(frame),time); }
  observe(poses,time) {
    if (time<=this.last) this.tracks=[];
    this.last=time;
    // Keep only the latch through short occlusions. Unseen time is never
    // evidence of either a sustained gesture or a deliberate release.
    this.tracks = this.tracks.filter(o => time-o.seen <= (o.latched ? 1.5 : .45));
    for (const o of this.tracks) if (time-o.seen>.45) { o.start=o.rest=null; o.count=0; }
    const known = poses.filter(p => p.arms?.length===4 && p.arms.every(Boolean));
    const people = known.filter(p => !known.some(q => q!==p && sharesArm(p,q)))
      .map(p => ({points:p.arms,f:features(p)})).filter(({f}) => f && f.s>=46);
    const events=[], active=[], used=new Set();
    for (const {points,f} of people) {
      const neighbors = this.tracks.filter(o => !used.has(o) && Math.abs(Math.log(o.s/f.s))<.32)
        .map(o => [o, Math.hypot(o.x-f.x,o.y-f.y)/f.s]).filter(([,d]) => d<.46).sort((a,b) => a[1]-b[1]);
      if (neighbors.length>1 && neighbors[1][1]-neighbors[0][1]<.14) continue;
      let track = neighbors[0]?.[0];
      if (!track) { track={start:null,count:0,latched:false}; this.tracks.push(track); }
      used.add(track);
      Object.assign(track,{seen:time,x:f.x,y:f.y,s:f.s});
      const yes = f.candidate && score(f.vector,weights)>=threshold;
      if (!yes) {
        track.start=null; track.count=0;
        track.rest??=time;
        if (time-track.rest>=.85) track.latched=false;
        continue;
      }
      track.rest=null;
      if (track.start===null) { track.start=time; track.partial=false; }
      track.partial ||= f.partial;
      track.count++;
      const held = time-track.start;
      const sustained = held+1e-9>=holdSeconds && track.count>=6;
      const observation = {points,held,sustained,partial:f.partial};
      active.push(observation);
      if (!track.latched && sustained) {
        events.push({time,...observation,partial:track.partial}); track.latched=true;
      }
    }
    for (const o of this.tracks) if (!used.has(o)) { o.start=o.rest=null; o.count=0; }
    return {event:events.length>0,events,active,visible:people.length,partial:people.some(({f}) => f.partial)};
  }
}
