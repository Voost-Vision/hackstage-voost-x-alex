import {holdSeconds} from './detector.js';

// Afișăm doar zecimile parcurse, inclusiv în ultimul cadru înainte de prag.
const tenths = value => Math.floor((value + 1e-9)*10)/10;
const seconds = value => tenths(value).toFixed(1).replace('.', ',') + ' s';
const joints = [[11,'umerii'],[13,'coatele'],[15,'încheieturile']];
const margin = .04; // Doar pentru încadrare, fără efect asupra detectorului.

// Keep only outcomes and times in memory, never landmarks or camera pixels.
// The button can be pressed seconds after the gesture. Describe the window,
// without guessing which of several attempts the operator meant.
export class RecentAnalysis {
  constructor() { this.reset(); }
  reset() { this.samples=[]; }
  trim(ms) {
    if (ms<this.samples.at(-1)?.ms) this.reset();
    while (this.samples.length && ms-this.samples[0].ms>10000) this.samples.shift();
  }
  observe(ms,landmarks,result) {
    this.trim(ms);
    const held=Math.max(0,...result.active.map(a=>a.held));
    let issue='';
    if (!result.active.length) {
      if (!landmarks.length) issue='fără postură';
      else if (landmarks.length>1) issue='mai multe posturi';
      else if (result.visible) issue='poziție neacceptată ca X';
      else {
        const labels=['umeri','coate','încheieturi'];
        const lost=joints.findIndex(([i])=>[i,i+1].some(k=>{
          const p=landmarks[0][k];
          return !(p?.x>=0 && p.x<=1 && p.y>=0 && p.y<=1 &&
            p.visibility>=.62 && (p.presence??1)>=.62);
        }));
        issue=lost<0 ? 'postură nevalidată' : labels[lost]+' neclare';
      }
    }
    this.samples.push({ms,held,issue,event:result.event});
  }
  summary(ms) {
    this.trim(ms);
    if (!this.samples.length) return 'Fără cadre analizate în ultimele 10 s.';
    const issues=new Map();
    for (const {issue} of this.samples) if (issue) issues.set(issue,(issues.get(issue)??0)+1);
    const peak=Math.max(...this.samples.map(row=>row.held));
    const signal=this.samples.filter(row=>row.event).length;
    const main=[...issues].sort((a,b)=>b[1]-a[1])[0];
    const reason=main ? ' · '+main[0]+' în '+main[1]+' din '+this.samples.length+' cadre' : '';
    return 'Ultimele 10 s · X observat cel mult '+seconds(peak)+' · '+signal+
      (signal===1?' cadru cu semnal':' cadre cu semnal')+reason+'.';
  }
}

export function liveGuidance(landmarks, result) {
  const active = result?.active ?? [];
  const confirmed = result?.events?.[0] ?? active.find(item => item.sustained);
  if (confirmed) return `X menținut · ${seconds(confirmed.held)}. Verifică imaginea.`;
  if (active.length) {
    const held = Math.max(...active.map(item => item.held));
    const target = tenths(held) < holdSeconds ? ` din ${seconds(holdSeconds)}` : '';
    return `Menține X-ul · ${seconds(held)}${target}.`;
  }

  if (!Array.isArray(landmarks)) return 'Lipsesc datele de postură.';
  if (!landmarks.length) return 'Nicio persoană detectată. Încadrează capul și brațele.';
  if (landmarks.length > 1) return 'Pentru o probă clară, încadrează o singură persoană.';

  const [pose] = landmarks;
  const confidence = result?.visible ? .62 : .78;
  for (const [index,name] of joints) {
    for (const point of [pose?.[index],pose?.[index+1]]) {
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y) ||
          !(point.visibility >= confidence) || !((point.presence ?? 1) >= confidence)) {
        return `Verifică dacă se văd clar ${name}.`;
      }
      if (Math.min(point.x,point.y,1-point.x,1-point.y) < margin) {
        return `Reîncadrează ${name} mai departe de marginea cadrului.`;
      }
    }
  }
  for (const side of [0,1]) {
    const shoulder = pose[11+side], elbow = pose[13+side], wrist = pose[15+side];
    if (wrist.y >= shoulder.y || (elbow.y + wrist.y)/2 >= shoulder.y) {
      return 'Ridică ambele brațe pentru un X la nivelul capului sau mai sus.';
    }
  }
  return 'X neclar. Încrucișează antebrațele la nivelul capului sau mai sus.';
}
