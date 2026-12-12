import {holdSeconds} from './detector.js';

// Afișăm doar zecimile parcurse, inclusiv în ultimul cadru înainte de prag.
const tenths = value => Math.floor((value + 1e-9)*10)/10;
const seconds = value => tenths(value).toFixed(1).replace('.', ',') + ' s';
const joints = [[11,'umerii'],[13,'coatele'],[15,'încheieturile']];
const margin = .04; // Doar pentru încadrare, fără efect asupra detectorului.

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
