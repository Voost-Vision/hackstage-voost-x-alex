const sub = (a,b) => [a[0]-b[0], a[1]-b[1]];
const det = (a,b) => a[0]*b[1] - a[1]*b[0];
export const distance = (a,b) => Math.hypot(...sub(a,b));
const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const clamp = v => Math.max(-1, Math.min(1, v));

// Only mutually consistent fingertips can corroborate or contradict a
// wrist. An isolated outlier must not pull the centre towards another hand.
export function handCluster(tips,width) {
  const cluster = tips.filter(tip => tips.some(other =>
    other!==tip && distance(other,tip)<=.47*width));
  const centre = cluster.length<2 ? null : [0,1].map(axis =>
    cluster.reduce((sum,p)=>sum+p[axis],0)/cluster.length);
  return {tips:cluster,centre};
}

// Optional evidence stays on its anatomical side, before horizontal sorting.
// Fingers may cluster at the wrist (a fist) or be completely out of view.
export function connectedBody({shoulders,arms,hands,hips}) {
  if (!shoulders?.every(point)) return true; // marker links checked separately
  const width = distance(...shoulders);
  if (!width || !arms?.every(point)) return false;
  if (hips?.every(point)) {
    // Both sides must disagree with their shoulder. One misplaced or
    // missing hip is too weak to establish a reversed/disconnected torso.
    const invalid = hips.every((hip,i) => {
      const height=(hip[1]-shoulders[i][1])/width;
      return height<.45 || height>2.65 || Math.abs(hip[0]-shoulders[i][0])>width ||
        distance(hip,shoulders[1-i])+.08*width<distance(hip,shoulders[i]);
    });
    if (invalid) return false;
  }
  for (const i of [0,1]) {
    const elbow = arms[i], wrist = arms[i+2], opposite = arms[3-i];
    if (distance(elbow,shoulders[i]) > distance(elbow,shoulders[1-i])+.08*width) return false;
    const hand = hands?.[i];
    if (!hand?.centre) continue;
    const forearm = sub(wrist,elbow);
    const direction = sub(hand.centre,wrist);
    const forward = direction[0]*forearm[0]+direction[1]*forearm[1];
    if (distance(hand.centre,wrist)>.55*width || forward < -.12*width*Math.hypot(...forearm) ||
        distance(hand.centre,wrist)+.03*width >= distance(hand.centre,opposite)) return false;
  }
  return true;
}

// Keep the shoulder–elbow–wrist chains intact, including in mirrored footage.
// Only the pixel demo can independently verify a link to a hidden shoulder.
export function features({crown, span, shoulders, arms, upperLinks, inferredHead = false}) {
  if (!point(crown) || !Number.isFinite(span) || span <= 0 ||
      arms?.length !== 4 || !arms.every(point) || shoulders?.length !== 2 ||
      shoulders.some(p => p !== null && !point(p))) return null;

  const partial = shoulders.includes(null);
  if (partial && (inferredHead || !upperLinks?.[0] || !upperLinks[1])) return null;
  const s = partial ? span : distance(...shoulders);
  if (s < .60*span || s > 1.65*span) return null;
  // Express the crossing in the participant's frame. Only compensate
  // modest camera roll with two visible shoulders. Reject steep tilts
  // just as for upright images, instead of rotating a sideways body up.
  let sine=0, cosine=1;
  if (!partial) {
    const [a,b]=shoulders;
    const tilt=(b[1]-a[1])/s*Math.sign(b[0]-a[0]);
    if (Math.abs(tilt)>.45) return null;
    sine=tilt;
    cosine=Math.sqrt(1-tilt*tilt);
  }
  const local = p => {
    const dx=(p[0]-crown[0])/s, dy=(p[1]-crown[1])/s;
    return [dx*cosine+dy*sine, dy*cosine-dx*sine];
  };
  let [l,r] = shoulders.map(p => p && local(p));
  let [a,b,u,v] = arms.map(local);
  if (partial ? a[0] > b[0] : l[0] > r[0]) [l,r,a,b,u,v] = [r,l,b,a,v,u];

  if (!partial && (Math.abs(l[1]-r[1]) > .45 || Math.abs(l[0]+r[0]) > .65)) return null;
  for (const [shoulder, elbow, side] of [[l,a,-1],[r,b,1]]) {
    if (!shoulder) continue;
    const reach = distance(shoulder,elbow);
    // A foreshortened upper arm can project onto its own shoulder.
    if (side*shoulder[0] < .1 || side*shoulder[0] > .95 ||
        shoulder[1] < .3 || shoulder[1] > 1.35 || (partial && reach < .10) || reach > 1.32) return null;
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
  const aboveShoulders = (partial ? .8 : Math.min(l[1],r[1])) + clearance;
  // Spread alone cannot distinguish a crossing from two wrists on the
  // same side. Measure the crossing height and both wrists' travel
  // past the midline in half-shoulder spans, saturating at head height.
  const vector = [interior,angle,spread,up,gap,offset,clearance,ratio,2*aboveShoulders,
    Math.abs(a[1]-b[1]),2*Math.min(u[0],-v[0])].map(clamp);

  // The crown is offset vertically in the image (.35 span from the eyes,
  // .39 from the ears). Project the nominal eye offset onto the shoulder
  // normal and allow .20 span below it. A covered face supplies no such
  // measurement: use the nominal .8 - .55 shoulder lift, not a chin point.
  const faceMargin = inferredHead ? aboveShoulders-.25 : clearance+(.35*cosine+.20)*span/s;
  // Keep the edge inclusive under roundoff from projection and reflection.
  const atFace = faceMargin >= -1e-9;
  // Allow projected upper arms to shorten when the elbows point forward.
  const candidate = atFace && interior > .12 && angle > .52 && up > .16 &&
    clearance >= -.62 && clearance < .85 && aboveShoulders > .13 &&
    offset < (partial || inferredHead ? .16 : .25) && elbowLift > -1.02 && wristLift > -.5 &&
    Math.abs(a[1]-b[1]) < .40 && Math.abs(u[1]-v[1]) < .45 &&
    a[0] < -.08 && b[0] > .08 && gap > .28 && gap < (partial ? 1.24 : 1.6) &&
    u[0] > .04 && v[0] < -.04 && spread > .19 && spread < 1.2 &&
    ratio > (partial ? .63 : .5) && Math.min(nx,ny) > .32 && Math.max(nx,ny) < (partial ? 1.22 : 1.5) &&
    (!partial || (Math.abs(a[0]+b[0]) < .34 && Math.abs(a[1]-b[1]) < .28));
  // Use one body coordinate system for tracking, regardless of which
  // landmarks provided the head band. Only the marker demo can be partial.
  const [left,right]=shoulders;
  return {vector,candidate,partial,inferredHead,level:clearance>0?'above':'head',s,
    x:partial ? crown[0] : (left[0]+right[0])/2,
    y:partial ? crown[1] : (left[1]+right[1])/2-.8*s};
}

export function score(v,weights){
  return 1/(1+Math.exp(-v.reduce((sum,n,i)=>sum+n*weights[i+1],weights[0])));
}
