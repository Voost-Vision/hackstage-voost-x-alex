import {distance, features} from './geometry.js';

// Local coordinates, in 1/40 shoulder spans. t goes up and inward from
// the elbow at 45 degrees. r runs across the forearm, perpendicular to t.
const scale=40;
const unit=Math.SQRT1_2/scale;
const patchRadius=step=>step>=1.15 ? 1 : 0;

function colorDistance(a,b) {
  return Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1])+Math.abs(a[2]-b[2]);
}

function contrast(data,a,b) {
  return Math.abs(data[a]-data[b])+Math.abs(data[a+1]-data[b+1])+Math.abs(data[a+2]-data[b+2]);
}

// Average a small patch when the scale permits it. The profile step is
// proportional to shoulder distance, so the work stays bounded on large frames.
function sample(frame,x,y,radius,colors,j) {
  const {width,height,data}=frame;
  x=Math.round(x);
  y=Math.round(y);
  if (x<radius || y<radius || x>=width-radius || y>=height-radius) return -1;
  const i=4*(y*width+x);
  if (!data[i+3]) return -1;
  let r=0, g=0, b=0;
  for (let dy=-radius;dy<=radius;dy++) {
    let k=i+4*(dy*width-radius);
    for (let dx=-radius;dx<=radius;dx++,k+=4) {
      r+=data[k]; g+=data[k+1]; b+=data[k+2];
    }
  }
  const area=(2*radius+1)**2;
  colors[j]=r/area;
  colors[j+1]=g/area;
  colors[j+2]=b/area;
  return i;
}

// Find pairs of local colour transitions bounding a quieter interior.
// Neither the sleeve colour nor the background needs to be known.
function profiles(frame,[ex,ey],dir,step) {
  const rows=[], behind=[];
  const pos=new Int32Array(101), edge=new Int16Array(101);
  const colors=new Uint8ClampedArray(303);
  const radius=patchRadius(step);
  const peaks=[];
  for (let t=-22;t<60;t++) {
    if (t<0 && t>-10) continue;
    const row=[];
    if (t<0) behind.push(row);
    else rows.push(row);
    const limit=12+Math.ceil(.6*Math.abs(t));
    for (let r=-limit;r<=limit;r++) {
      const j=50+r;
      pos[j]=sample(frame,ex+dir*(t+r)*step,ey+(r-t)*step,radius,colors,3*j);
      edge[j]=r===-limit || pos[j-1]<0 || pos[j]<0 ? 0 : contrast(colors,3*j-3,3*j);
    }
    peaks.length=0;
    for (let j=51-limit;j<=50+limit;j++) {
      if (pos[j]<0) { peaks.length=0; continue; }
      if (edge[j]<38 || edge[j]<edge[j-1] || (j<50+limit && edge[j]<=edge[j+1])) continue;
      // Folds may create several weaker peaks between the actual edges.
      // Only bridge them when both outlines dominate every inner peak.
      let inner=0;
      for (let p=peaks.length-1;p>=0;p--) {
        const left=peaks[p], w=j-left;
        if (w>14 || inner>=.85*edge[j]) break;
        const signal=Math.min(edge[left],edge[j]);
        const dominant=inner<.85*signal;
        inner=Math.max(inner,edge[left]);
        if (w<3 || !dominant) continue;
        let noise=0;
        for (let k=left+1;k<j;k++) noise+=edge[k];
        const r=(j+left-1)/2-50;
        const index=Math.round(50+r), c=3*index;
        if (noise<(w-1)*signal*.48 &&
            contrast(frame.data,pos[index],pos[left-1])>=38 &&
            contrast(frame.data,pos[index],pos[j])>=38) {
          // Compare the same smoothed samples along the arm as across it.
          row.push({t,r,w,centre:[colors[c],colors[c+1],colors[c+2]],signal});
        }
      }
      peaks.push(j);
    }
  }
  return {rows,behind};
}

function aligned(a,b,m) {
  const dt=b.t-a.t;
  return dt<=3 && Math.abs(b.w-a.w)<=1 && Math.abs(b.r-a.r-m*dt)<=.9 &&
    colorDistance(a.centre,b.centre)<100;
}

// Fit two edges together. The outermost *observed* section of the band
// gives the distal point. No pose wrist (or assumed arm length) is used.
function trace(frame,elbow,dir,span,mid) {
  const [ex,ey]=elbow, step=span*unit;
  const {rows,behind}=profiles(frame,elbow,dir,step);
  let best=null, bestScore=0;
  const hits=[];
  for (let slope=-12;slope<=12;slope++) for (let offset=-4;offset<=4;offset+=2) {
    const m=slope/20;
    hits.length=0;
    let score=0, near=0, far=0;
    for (let t=1;t<rows.length;t++) {
      let match=null, error=1.8;
      for (const section of rows[t]) {
        const e=Math.abs(section.r-offset-m*t);
        if (e<error) { match=section; error=e; }
      }
      if (!match) continue;
      const x=ex+dir*(t+match.r)*step;
      if (t<=10) near++;
      if (dir*(x-mid)>.08*span) far++;
      score+=1-.25*error;
      hits.push(match);
    }
    if (near<3 || far<3 || score<=bestScore) continue;
    // Drop unrelated background edges beyond the last stable contour.
    while (hits.length>=3 && (!aligned(hits.at(-3),hits.at(-1),m) ||
                              !aligned(hits.at(-2),hits.at(-1),m))) {
      score-=1-.25*Math.abs(hits.at(-1).r-offset-m*hits.at(-1).t);
      hits.pop();
    }
    if (hits.length<10) continue;
    const last=hits.at(-1);
    if (score<=bestScore || hits.length<last.t*.53) continue;
    // Both outlines should run together. Alternating squares can produce
    // aligned stripe centres while the two edges repeatedly move apart.
    let steady=0, width=0;
    for (const hit of hits) width+=hit.w;
    width/=hits.length;
    let consistent=0;
    for (const hit of hits) if (Math.abs(hit.w-width)<=.38*width) consistent++;
    for (let i=1;i<hits.length;i++) {
      const a=hits[i-1], b=hits[i];
      if (aligned(a,b,m)) steady++;
    }
    if (steady<hits.length*.5 || consistent<hits.length*.7) continue;
    const end=[ex+dir*(last.t+last.r)*step,ey+(last.r-last.t)*step];
    if (dir*(end[0]-mid)<.12*span) continue;
    best={end,hits:hits.slice(),strength:Math.min(1,score/last.t),m,offset,width};
    bestScore=score;
  }
  // The strongest band needs a measured centre within .15 spans of the
  // elbow. Falling back to a weaker, nearby stripe risks choosing scenery.
  if (!best || best.strength<.55 || !best.hits.some(h=>h.t*h.t+h.r*h.r<=36)) return null;
  // Overlap can hide an outline at the crossing. Repeated interruptions
  // of the strongest contour are characteristic of a diagonal lattice.
  let gaps=0, missing=0;
  for (let i=1;i<best.hits.length;i++) {
    const gap=best.hits[i].t-best.hits[i-1].t-1;
    if (gap>=2) { gaps++; missing+=gap; }
  }
  if (gaps>=3 && missing>=.28*best.hits.at(-1).t) return null;
  // Even a single stripe behind an elbow can cross a real sleeve.
  const continuation=behind.filter(row=>row.some(h=>
    Math.abs(h.r-best.offset-best.m*h.t)<2 && Math.abs(h.w-best.width)<2 &&
    colorDistance(h.centre,best.hits[0].centre)<90)).length;
  return continuation>=8 ? null : best;
}

// At the intersection the rear arm's outlines can disappear. Require
// paired contours on *both* sides of it on each arm, and colour continuity
// through the centre on at least the arm in front.
function crossing(frame,e,f,first,second,span) {
  const [u,v]=[first.end,second.end];
  const dx=u[0]-e[0], dy=u[1]-e[1], sx=v[0]-f[0], sy=v[1]-f[1];
  const fraction=((f[0]-e[0])*sy-(f[1]-e[1])*sx)/(dx*sy-dy*sx);
  const x=e[0]+fraction*dx, y=e[1]+fraction*dy;
  const centre=new Uint8ClampedArray(3);
  if (sample(frame,x,y,patchRadius(span*unit),centre,0)<0) return false;
  let joined=false;
  for (const [elbow,arm] of [[e,first],[f,second]]) {
    const t=(Math.abs(x-elbow[0])+elbow[1]-y)*Math.SQRT1_2*scale/span;
    const before=arm.hits.filter(h=>h.t<t-2).slice(-5);
    const after=arm.hits.filter(h=>h.t>t+2).slice(0,5);
    if (before.length<3 || after.length<3) return false;
    const similar=h=>colorDistance(centre,h.centre)<Math.min(135,25+.7*h.signal);
    if (before.filter(similar).length>=2 && after.filter(similar).length>=2) joined=true;
  }
  return joined;
}

/** Return measured diagonal supports in detector pixel order 13,14,15,16.
 * The distal contour is a wrist estimate, not an anatomical landmark.
 */
export function visualCross(frame,pose) {
  const {width,height,data}=frame ?? {};
  if (!Number.isInteger(width) || !Number.isInteger(height) || width<1 || height<1 ||
      data?.length!==4*width*height) return null;
  const anchors=[];
  for (const i of [11,12,13,14]) {
    const p=pose?.[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
        p.x<0 || p.x>=1 || p.y<0 || p.y>=1 ||
        !((p.visibility??1)>=.5 && (p.presence??1)>=.5)) return null;
    anchors.push([p.x*width,p.y*height]);
  }
  const [a,b,e,f]=anchors, span=distance(a,b);
  const mid=(a[0]+b[0])/2, base=(a[1]+b[1])/2;
  const dir=Math.sign(b[0]-a[0]);
  if (span<46 || Math.abs(a[1]-b[1])>.28*span || Math.abs(e[1]-f[1])>.4*span ||
      dir*(mid-e[0])<.08*span || dir*(f[0]-mid)<.08*span ||
      Math.max(e[1],f[1])>base+.22*span || Math.max(distance(a,e),distance(b,f))>1.32*span) return null;
  const first=trace(frame,e,dir,span,mid);
  if (!first) return null;
  const second=trace(frame,f,-dir,span,mid);
  if (!second) return null;
  // Compare physical thickness, correcting for the angle of the sampling grid.
  const thickness=arm=>arm.width/Math.hypot(1,arm.m);
  const ratio=thickness(first)/thickness(second);
  if (ratio<.5 || ratio>2) return null;
  const arms=[e,f,first.end,second.end];
  const shape=features({arms,span,shoulders:[a,b],crown:[mid,base-.8*span],inferredHead:true});
  if (!shape?.candidate || !crossing(frame,e,f,first,second,span)) return null;
  return {arms,strength:Math.min(first.strength,second.strength)};
}
