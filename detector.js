import {distance,features,score} from './geometry.js';
import {weights,threshold} from './classifier.js';

export const holdSeconds = 1.2;
const maxGap = .45;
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
    if (!l && !r || l && r && (l.elbow===r.elbow || l.wrist===r.wrist)) continue;
    poses.push({crown:[x,y-.35*span],span,shoulders:[l?.shoulder,r?.shoulder],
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
    if (!head || head.crown[1]<=0) continue;
    poses.push({...head,shoulders,arms});
  }
  return independentPoses(poses);
}

// Check each available forearm before discarding incomplete estimates.
// A hidden second wrist does not make the first forearm independent.
function sharesArm(a,b) {
  const tolerance = .13*Math.min(a.span,b.span);
  return [0,1].some(i => [0,1].some(j =>
    b.arms?.[j] && b.arms[j+2] &&
    distance(a.arms[i],b.arms[j]) < tolerance && distance(a.arms[i+2],b.arms[j+2]) < tolerance));
}

function independentPoses(poses) {
  return poses.filter((p,i) => p.arms?.length===4 && p.arms.every(Boolean) &&
    !poses.some((q,j) => i!==j && sharesArm(p,q)));
}

// Resolve both directions against the same previous frame. A nearby new
// gesture cannot take the history of a closer, visibly released gesture.
function associate(people,tracks) {
  const links = [];
  for (const person of people) for (const track of tracks) {
    const {x,y,s} = person.f;
    const d = Math.hypot(track.x-x,track.y-y)/s;
    if (d<.46 && Math.abs(Math.log(track.s/s))<.32) links.push({person,track,d});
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
  constructor() { this.tracks=[]; this.last=-Infinity; this.interval=0; }
  step(frame,time) { return this.observe(markerPoses(frame),time); }
  observe(poses,time) {
    const previous=this.last, dt=time-previous;
    if (dt<=0) this.tracks=[];
    // Pause on a skipped sample as well as an explicitly empty frame.
    // Allow slower cameras to settle into their own sampling interval.
    const continuous = dt<=maxGap && dt<=Math.max(.15,this.interval*1.5);
    this.interval = dt>0 && dt<=maxGap ? dt : 0;
    this.last=time;
    this.tracks = this.tracks.filter(o => time-o.seen <= (o.latched ? 1.5 : maxGap));
    for (const o of this.tracks) if (time-o.seen>maxGap) { o.rest=null; o.count=0; }
    const people = independentPoses(poses)
      .map(p => ({points:p.arms,f:features(p)})).filter(({f}) => f && f.s>=46);
    const events=[], active=[];
    const matched = associate(people,this.tracks);
    for (const person of matched) {
      const {points,f} = person;
      let track = person.track;
      if (!track) { track={count:0,rest:null,latched:false}; this.tracks.push(track); }
      const observed = continuous && track.seen===previous ? dt : 0;
      Object.assign(track,{seen:time,x:f.x,y:f.y,s:f.s});
      const yes = f.candidate && score(f.vector,weights)>=threshold;
      if (!yes) {
        track.count=0;
        track.rest = track.rest===null ? 0 : track.rest+observed;
        if (track.rest>=.85) track.latched=false;
        continue;
      }
      track.rest=null;
      if (!track.count) { track.held=0; track.partial=false; }
      else track.held+=observed;
      track.partial ||= f.partial;
      track.count++;
      const held = track.held;
      const sustained = held+1e-9>=holdSeconds && track.count>=6;
      const observation = {points,held,sustained,partial:f.partial};
      active.push(observation);
      if (!track.latched && sustained) {
        events.push({time,...observation,partial:track.partial}); track.latched=true;
      }
    }
    return {event:events.length>0,events,active,visible:matched.length,partial:matched.some(({f}) => f.partial)};
  }
}
