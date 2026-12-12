import {findCrosses} from './pixel-search.js';
import {scoreCross} from './pixel-score.js';
import {pixelLens} from './pixel-lens.js';

const maxGapMs=450;

function validFrame(frame) {
  const {width,height,data}=frame ?? {};
  return Number.isInteger(width) && width>0 && Number.isInteger(height) && height>0 &&
    data?.length===4*width*height && (Array.isArray(data) || data.BYTES_PER_ELEMENT===1);
}

// A new timestamp alone need not mean a new picture. Hash in place, including
// reused camera buffers. Only the last two numeric fingerprints survive.
function fingerprint({data}) {
  let hash=0x811c9dc5;
  if (data.buffer && data.byteOffset%4===0) {
    const words=new Uint32Array(data.buffer,data.byteOffset,data.length/4);
    for (let i=0;i<words.length;i++) hash=Math.imul(hash^words[i],16777619);
  } else {
    for (let i=0;i<data.length;i+=4)
      hash=Math.imul(hash^(data[i]|data[i+1]<<8|data[i+2]<<16|data[i+3]<<24),16777619);
  }
  return hash;
}

// Look for a vertical band with two contrasting sides, clear of the arms.
// Sample several widths (head or torso) and offsets (oblique/profile views).
// No skin-colour assumption or requirement for a visible face.
function supportsBody({width,height,data},{x,y,s,points}) {
  const delta=(i,j)=>Math.max(Math.abs(data[i]-data[j]),Math.abs(data[i+1]-data[j+1]),
    Math.abs(data[i+2]-data[j+2]));
  const band=(cx,cy)=>{
    const row=Math.round(cy), col=Math.round(cx);
    if (row<0 || row>=height || col<0 || col>=width) return false;
    const mid=4*(row*width+col), side=Math.max(1,Math.round(.12*s));
    if (col-side<0 || col+side>=width) return false;
    const spread=Math.min(delta(mid,mid-4*side),delta(mid,mid+4*side));
    for (const radius of [.4,.72,1.05]) {
      const r=Math.round(radius*s);
      if (col-r<0 || col+r>=width) continue;
      const contrast=Math.min(delta(mid,mid-4*r),delta(mid,mid+4*r));
      if (contrast>Math.max(18,1.4*spread)) return true;
    }
    return false;
  };
  const lower=Math.max(y+.32*s,Math.max(points[0][1],points[1][1])-.08*s);
  const upper=Math.min(y-.5*s,Math.min(points[2][1],points[3][1])-.1*s);
  for (const offset of [0,-.28,.28,-.56,.56]) {
    const cx=x+offset*s;
    let run=0;
    for (let i=0;i<9;i++) {
      run=band(cx,lower+i*.18*s) ? run+1 : 0;
      if (run===3) break;
    }
    if (run<3) continue;
    // A silhouette extending well above the wrists suggests a chest-level X.
    run=0;
    for (let i=0;i<6;i++) {
      run=band(cx,upper-i*.16*s) ? run+1 : 0;
      if (run===3) return false;
    }
    return true;
  }
  return false;
}

// The only spatial history is a coarse grid of unsigned edge orientations.
// Keep no RGB values, face crops or references to a camera buffer.
function edges({data,width,height}) {
  const step=Math.max(2,Math.ceil(Math.max(width,height)/96));
  const cols=Math.floor(width/step), rows=Math.floor(height/step);
  const codes=new Uint8Array(cols*rows);
  const light=i=>(data[i]+2*data[i+1]+data[i+2])/4;
  const r=Math.floor(step/2);
  for (let j=0;j<rows;j++) for (let i=0;i<cols;i++) {
    const k=4*((j*step+r)*width+i*step+r);
    const dx=Math.abs(light(k-4*r)-light(k+4*(step-r-1)));
    const dy=Math.abs(light(k-4*r*width)-light(k+4*(step-r-1)*width));
    codes[j*cols+i]=(dx>20 ? 1 : 0) | (dy>20 ? 2 : 0);
  }
  return {step,cols,rows,codes};
}

function localChange(before,now,{x,y,s}) {
  if (!before) return true; // A gesture may be present when the camera starts.
  const {step,cols,rows,codes}=now;
  const left=Math.max(0,Math.floor((x-.48*s)/step));
  const right=Math.min(cols,Math.ceil((x+.48*s)/step));
  const top=Math.max(0,Math.floor((y-.48*s)/step));
  const bottom=Math.min(rows,Math.ceil((y+.48*s)/step));
  const n=(right-left)*(bottom-top);
  if (n<4) return true;
  let changes=0;
  for (let j=top;j<bottom;j++) for (let i=left;i<right;i++) {
    const k=j*cols+i;
    if (codes[k]!==before.codes[k]) changes++;
  }
  return changes>=Math.max(2,.035*n);
}

function isCross(p,{width,height}) {
  if (!p || ![p.x,p.y,p.s].every(Number.isFinite) || p.s<4 ||
      p.x<0 || p.x>=width || p.y<0 || p.y>=height ||
      !Array.isArray(p.points) || p.points.length!==4 ||
      !p.points.every(q=>Array.isArray(q) && q.length===2 && q.every(Number.isFinite))) return false;
  const [[ax,ay],[bx,by],[cx,cy],[dx,dy]]=p.points;
  if (ax>=bx || cx<=dx || ay<=cy || by<=dy) return false;
  const ux=cx-ax, uy=cy-ay, vx=dx-bx, vy=dy-by;
  const det=ux*vy-uy*vx;
  if (!det) return false;
  const t=((bx-ax)*vy-(by-ay)*vx)/det;
  const u=((bx-ax)*uy-(by-ay)*ux)/det;
  return t>0 && t<1 && u>0 && u<1 &&
    Math.hypot(ax+t*ux-p.x,ay+t*uy-p.y)<.22*p.s;
}

function consistent(a,b) {
  return separation(a,b)<=.34 && Math.max(a.s,b.s)<=1.4*Math.min(a.s,b.s) &&
    a.points.every(([x,y],i)=>Math.hypot(
      (x-a.x)/a.s-(b.points[i][0]-b.x)/b.s,
      (y-a.y)/a.s-(b.points[i][1]-b.y)/b.s
    )<=.34);
}

function separation(a,b) {
  return Math.hypot(a.x-b.x,a.y-b.y)/((a.s+b.s)/2);
}

// Each observation can update at most one participant, even if the search
// returns several lines through the same intersection at different scales.
function associate(tracks,proposals) {
  const links=[];
  for (const track of tracks) for (const proposal of proposals) {
    const distance=separation(track.last,proposal);
    if (distance<.62) links.push({track,proposal,distance});
  }
  const matches=new Map();
  const used=new Set();
  for (const {track,proposal} of links.sort((a,b)=>a.distance-b.distance)) {
    if (used.has(track) || matches.has(proposal)) continue;
    matches.set(proposal,track);
    used.add(track);
  }
  return {matches,used};
}

export class PixelAlert {
  #search;
  #score;
  #lens;
  #tracks=[];
  #latest=-Infinity;
  #previous;
  #olderHash;

  constructor(search=findCrosses,score=scoreCross) {
    this.#search=search;
    this.#score=score;
    this.#lens=pixelLens();
  }

  reset() {
    this.#lens?.reset();
    this.#tracks=[];
    this.#latest=-Infinity;
    this.#previous=undefined;
    this.#olderHash=undefined;
  }

  #interrupt() {
    this.#tracks=this.#tracks.filter(t=>t.fired);
    for (const t of this.#tracks) t.misses=0;
    this.#previous=undefined;
    this.#olderHash=undefined;
  }

  // ms is the monotonic capture time, not the processing time. active includes
  // pending observations. events reports only the transition on frame three.
  observe(frame,ms) {
    const active=[], events=[];
    const empty={active,events};
    if (!Number.isFinite(ms) || ms<0 || !validFrame(frame)) {
      this.#interrupt();
      this.#lens?.reset();
      return empty;
    }
    if (ms<=this.#latest) return empty;
    this.#latest=ms;
    const {width,height}=frame;
    const last=this.#previous;
    const hash=fingerprint(frame);
    const resized=last && (width!==last.width || height!==last.height);
    if (!resized && (hash===last?.hash || hash===this.#olderHash)) return empty;
    if (resized) {
      for (const t of this.#tracks) {
        const {x,y,s}=t.last;
        t.last={x:x*width/last.width,y:y*height/last.height,s:s*width/last.width};
      }
    }
    if (resized || (last && ms-last.ms>maxGapMs)) this.#interrupt();
    this.#olderHash=this.#previous?.hash;
    const before=this.#previous?.edges;
    const now=edges(frame);
    this.#previous={width,height,ms,hash,edges:now};

    const candidates=this.#search(frame).slice(0,8)
      .filter(p=>isCross(p,frame))
      .map(p=>({x:p.x,y:p.y,s:p.s,quality:p.quality,points:p.points.map(q=>[...q]),
        score:this.#score(frame,p)}))
      .filter(p=>Number.isInteger(p.score) && p.score>=50 && p.score<=100)
      .sort((a,b)=>b.score-a.score || b.quality-a.quality);
    const proposals=[];
    for (const p of candidates) {
      if (!proposals.some(other=>separation(other,p)<.5) && supportsBody(frame,p)) proposals.push(p);
    }

    const {matches,used}=associate(this.#tracks,proposals);
    const next=[];
    for (const p of proposals) {
      const prior=matches.get(p);
      if (!prior && !localChange(before,now,p)) continue;
      const track=prior ?? {count:0,fired:false};
      next.push(track);
      track.misses=0;
      // Weak evidence can preserve an episode but cannot start or extend a run.
      if (p.score<=65) {
        track.last=p;
        track.count=0;
        continue;
      }
      const result={...p,points:p.points.map(q=>[...q])};
      active.push(result);
      if (!track.fired && (!track.count || !consistent(track.first,p) || !consistent(track.last,p))) {
        track.first=p;
        track.count=0;
      }
      track.last=p;
      if (!track.fired && ++track.count===3) {
        events.push(result);
        track.fired=true;
      }
    }
    // A single missed search breaks a run without ending the episode.
    for (const track of this.#tracks) {
      if (used.has(track)) continue;
      track.count=0;
      if (++track.misses<2) next.push(track);
    }
    this.#tracks=next;
    this.#lens?.observe(frame,active,ms);
    return {active,events};
  }
}
