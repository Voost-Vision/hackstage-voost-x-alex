const sub = (a,b) => [a[0]-b[0], a[1]-b[1]];
const det = (a,b) => a[0]*b[1] - a[1]*b[0];
export const distance = (a,b) => Math.hypot(...sub(a,b));
const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const clamp = v => Math.max(-1, Math.min(1, v));

// A pose belongs to one head. Span is a face-based estimate of shoulder
// width in pixels, available even when both shoulders are occluded.
// Arms keep the original elbow–wrist pairs, including for mirrored footage.
export function features({crown, span, shoulders, arms}) {
  if (!point(crown) || !Number.isFinite(span) || span <= 0 ||
      arms?.length !== 4 || !arms.every(point) || shoulders?.length !== 2 ||
      shoulders.some(p => p !== null && !point(p))) return null;

  const partial = shoulders.includes(null);
  const s = partial ? span : distance(...shoulders);
  if (s < .60*span || s > 1.65*span) return null;
  const local = p => [(p[0]-crown[0])/s, (p[1]-crown[1])/s];
  let [l,r] = shoulders.map(p => p && local(p));
  let [a,b,u,v] = arms.map(local);
  if (partial ? a[0] > b[0] : l[0] > r[0]) [l,r,a,b,u,v] = [r,l,b,a,v,u];

  if (!partial && (Math.abs(l[1]-r[1]) > .45 || Math.abs(l[0]+r[0]) > .65)) return null;
  for (const [shoulder, elbow, side] of [[l,a,-1],[r,b,1]]) {
    if (!shoulder) continue;
    const reach = distance(shoulder,elbow);
    if (side*shoulder[0] < .1 || side*shoulder[0] > .95 ||
        shoulder[1] < .3 || shoulder[1] > 1.35 || reach > 1.32) return null;
  }

  const x = sub(u,a), y = sub(v,b), z = sub(b,a);
  const nx = Math.hypot(...x), ny = Math.hypot(...y), d = det(x,y);
  if (!nx || !ny) return null;
  // h and k are the intersection parameters on each forearm. Screen y
  // increases downwards. Measure clearance at the crossing, not the wrists.
  const h = d ? det(z,y)/d : -1, k = d ? det(z,x)/d : -1;
  const interior = Math.min(h,k,1-h,1-k), angle = Math.abs(d)/(nx*ny);
  const spread = u[0]-v[0], up = Math.min(-x[1],-y[1]), gap = b[0]-a[0];
  const offset = Math.abs(a[0]+h*x[0]), clearance = -(a[1]+h*x[1]);
  const ratio = Math.min(nx,ny)/Math.max(nx,ny);
  const elbowLift = -Math.max(a[1],b[1]), wristLift = -Math.max(u[1],v[1]);
  const vector = [interior,angle,spread,up,gap,offset,clearance,ratio,elbowLift,wristLift].map(clamp);

  // With no visible shoulder pair, require a tighter, symmetric X around
  // the head. Never construct an arm by joining joints from two people.
  const candidate = interior > .12 && angle > .52 && up > .16 &&
    clearance > (partial ? .15 : .10) && clearance < .85 &&
    offset < (partial ? .16 : .25) && elbowLift > -.24 && wristLift > .2 &&
    a[0] < -.08 && b[0] > .08 && gap > .28 && gap < 1.24 &&
    u[0] > .04 && v[0] < -.04 && spread > .19 && spread < 1.2 &&
    ratio > (partial ? .63 : .5) && Math.min(nx,ny) > .32 && Math.max(nx,ny) < 1.22 &&
    (!partial || (Math.abs(a[0]+b[0]) < .34 && Math.abs(a[1]-b[1]) < .28));
  return {vector,candidate,partial,s:span,x:crown[0],y:crown[1]};
}

export function score(v,weights){
  return 1/(1+Math.exp(-v.reduce((sum,n,i)=>sum+n*weights[i+1],weights[0])));
}
