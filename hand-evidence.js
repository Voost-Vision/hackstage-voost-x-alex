import {fromLandmarks} from './detector.js';
import {distance} from './geometry.js';

const inside = p => Number.isFinite(p?.x) && Number.isFinite(p.y) &&
  p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1;
const reliable = (value,min) => Number.isFinite(value) && value>=min && value<=1;

function corroborates(points,elbow,wrist,opposite,span) {
  const root=points[0], error=distance(root,wrist);
  if (error>.16*span || error+.06*span>=distance(root,opposite)) return false;

  // The knuckles stay ahead of the wrist even in a fist. Fingertips can
  // curl back, so use the four finger bases to measure the palm axis.
  const bases=[5,9,13,17].map(i=>points[i]);
  const palm=[0,1].map(axis=>bases.reduce((sum,p)=>sum+p[axis],0)/4);
  if (bases.some(p=>distance(p,palm)>.24*span)) return false;
  const length=distance(root,palm), forearm=distance(elbow,root);
  if (length<.06*span || length>.45*span || forearm<.25*span || forearm>1.5*span) return false;
  const forward=(root[0]-elbow[0])*(palm[0]-root[0])+(root[1]-elbow[1])*(palm[1]-root[1]);
  return forward>.15*length*forearm;
}

// Fallback only. Both inputs must describe the very same unmirrored crop.
export function handEvidence(landmarks, hands, width, height) {
  if (!Array.isArray(landmarks) || landmarks.length!==1 || !Array.isArray(landmarks[0]) ||
      !Array.isArray(hands) || hands.length!==2 ||
      ![width,height].every(n=>Number.isFinite(n) && n>0)) return [];
  const [pose]=landmarks;
  const pixel=p=>[p.x*width,p.y*height];
  if (![11,12,13,14,15,16].every(i=>inside(pose[i]) &&
      reliable(pose[i].visibility,.2) && reliable(pose[i].presence??1,.2))) return [];
  const span=distance(pixel(pose[11]),pixel(pose[12]));
  if (!span || fromLandmarks(landmarks,width,height).length) return [];

  const supported=pose.slice();
  for (const side of [0,1]) {
    // On the raw crop our GestureRecognizer labels match the participant's
    // Pose chains: Left 11/13/15, Right 12/14/16, even when the arms cross.
    const hand=hands.find(h=>h?.handedness===(side ? 'Right' : 'Left'));
    if (!reliable(hand?.score,.8) || !Array.isArray(hand.landmarks) || hand.landmarks.length!==21) return [];
    for (const point of hand.landmarks) if (!inside(point)) return [];
    const wrist=pose[15+side];
    if (!corroborates(hand.landmarks.map(pixel),pixel(pose[13+side]),
        pixel(wrist),pixel(pose[16-side]),span)) return [];
    // Adapt to fromLandmarks' stricter covered-face gate. Only the two wrist
    // checks change. Keep the original geometry, including all finger claims.
    supported[15+side]={...wrist,visibility:Math.max(.78,wrist.visibility),
      presence:Math.max(.78,wrist.presence??1)};
  }
  return fromLandmarks([supported],width,height);
}
