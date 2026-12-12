import {visualCross} from './visual-cross.js';
import {Detector,bodyAnchor} from './detector.js';
import {distance} from './geometry.js';

const clear=(p,minimum)=>p && p.x>=0 && p.x<1 && p.y>=0 && p.y<1 &&
  p.visibility>=minimum && (p.presence??1)>=minimum;

// An independent review hint, never a new source of automatic events.
// A sleeve edge by itself cannot tell a cuff from a background stripe.
export function sleevePose(landmarks,raw) {
  if (landmarks.length!==1) return null;
  const [pose]=landmarks;
  if (![11,12,13,14].every(i=>clear(pose[i],.72))) return null;
  const {width:w,height:h}=raw.canvas;
  const at=i=>[pose[i].x*w,pose[i].y*h];
  const shoulders=[at(11),at(12)], span=distance(...shoulders);
  const y=(shoulders[0][1]+shoulders[1][1])/2;
  const anchor=bodyAnchor(shoulders);
  if (!anchor) return null;
  if (span<46 || Math.max(pose[13].y,pose[14].y)*h>y+.22*span || y<.8*span) return null;
  const wrists=[15,16].filter(i=>clear(pose[i],.45));
  if (!wrists.length || wrists.some(i=>pose[i].y*h>=y)) return null;
  const found=visualCross(raw.getImageData(0,0,w,h),pose);
  if (!found) return null;
  // Respect anatomy even if the other wrist is hidden by a long sleeve.
  // Never swap the two detected limbs to manufacture an intersection.
  if (!wrists.every(i=>distance(at(i),found.arms[i-13])<.24*span)) return null;
  return {arms:found.arms,shoulders,...anchor};
}

export class SleeveReview {
  constructor() {this.reset()}
  reset() {this.tracker=new Detector();this.activePoints=null}
  observe(landmarks,raw,time,primary) {
    if (primary) { this.reset(); return null; }
    const pose=sleevePose(landmarks,raw);
    const result=this.tracker.observe(pose?[pose]:[],time);
    this.activePoints=result.active[0]?.points ?? null;
    return result.events[0] ?? null;
  }
}
