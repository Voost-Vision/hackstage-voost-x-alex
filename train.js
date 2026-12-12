import {features,score} from './geometry.js';
import {writeFileSync} from 'node:fs';

// Original synthetic 2D landmark augmentation. The MediaPipe pose extractor
// is unchanged. Labels come from the generated gesture, independently of
// the geometric gate and the demonstration timeline.
function dataset(seed,n) {
  const rand = () => ((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  const between = (a,b) => a+(b-a)*rand();
  const data = [];
  for (let i=0;i<n;i++) {
    const mode = i%18, positive = mode<4 || mode===9 || mode===12 || mode===13 ||
      mode===14 || mode===15;
    const elevation = between(-.17,.09), e = between(.2,.48), w = between(.14,.41);
    const reach = between(.44,.77), asym = between(-.07,.07);
    const a = [-e,elevation], b = [e,elevation+asym];
    let u = [w,elevation-reach], v = [-w,elevation-reach-asym];
    if (mode===4) [u,v] = [v,u];                         // V
    if (mode===5) { u[0] = -.02; v[0] = .02; }           // applause
    if (mode===6) { u[1] += 1; v[1] += 1; }             // crossed downward
    if (mode===7) { u[0] = .88; v[0] = .25; }           // both hands to one side
    if (mode===8) v[1] = elevation+.25;                  // wave
    if ([9,10,12,13].includes(mode)) {                   // head or chest
      const shift = (mode===10 ? between(.75,1.15) : between(-.09,.57))
        - elevation + reach*e/(w+e);
      for (const p of [a,b,u,v]) p[1] += shift;
    }
    if (mode===11) { a[0] -= .53; u[0] -= .53; }        // unrelated arm
    const noisy = ([x,y]) => [x+between(-.04,.04), y+between(-.04,.04)];
    const shoulderHeight = between(.63,.89);
    // Project raised forearms closer to the lens than the shoulders.
    // Generate the same perspective for a low crossing and meeting wrists.
    if (mode>=14) {
      const depth=between(2.6,9), forward=between(.55,.82);
      const elbow=between(.23,.53), lift=mode===16 ? between(-.76,-.48) : between(-.04,.18);
      const wrist=mode===17 ? between(-.04,.04) : between(.13,.36);
      const rise=between(.4,.68);
      for (const [side,start,end] of [[-1,a,u],[1,b,v]]) {
        const elbowScale=depth/(depth-forward+between(-.08,.08));
        const wristScale=depth/(depth-forward+between(-.18,.08));
        start[0]=side*elbow*elbowScale;
        start[1]=shoulderHeight-lift*elbowScale;
        end[0]=-side*wrist*wristScale;
        end[1]=shoulderHeight-(lift+rise)*wristScale;
      }
    }
    const inferredHead=mode===13 || mode===15 || mode===16;
    const pose = {
      crown: inferredHead ? [0,shoulderHeight-.8] : noisy([0,0]), span: between(.89,1.12),
      shoulders: [[-.5,shoulderHeight],[.5,shoulderHeight]].map(noisy), inferredHead,
      arms: [a,b,u,v].map(noisy),
    };
    const f = features(pose);
    if (f) data.push([f.vector,Number(positive),f.candidate]);
  }
  return data;
}

const training=dataset(5105,12000),validation=dataset(9548,2400),test=dataset(8197,4000);
const weights=Array(training[0][0].length+1).fill(0);
for(let epoch=0;epoch<30;epoch++){
  const lr=.04/(1+epoch*.2);
  for(const [x,y] of training){
    const error=y-score(x,weights);
    weights[0]+=lr*error;
    x.forEach((v,i)=>weights[i+1]+=lr*(error*v-.0002*weights[i+1]));
  }
}
function metrics(data,threshold) {
  let tp=0,fp=0,tn=0,fn=0;
  for(const [x,y,gate] of data) {
    const yes=gate&&score(x,weights)>=threshold;
    if(yes)y?tp++:fp++;else y?fn++:tn++;
  }
  return {tp,fp,tn,fn};
}
const thresholds=[.95,.90,.85,.8,.75,.7,.65];
const threshold=thresholds.sort((a,b)=>{
 const loss=x=>{const {fp,fn}=metrics(validation,x);return fp*8+fn};
 return loss(a)-loss(b);
})[0];
const stats={training:training.length,validation:metrics(validation,threshold),test:metrics(test,threshold),threshold};
console.log(stats);
writeFileSync('classifier.js','// Generated locally by node train.js\nexport const weights='+JSON.stringify(weights)+';\nexport const threshold='+threshold+';\n');
