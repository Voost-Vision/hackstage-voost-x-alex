import {features,score} from './geometry.js';
import {writeFileSync} from 'node:fs';
// Synthetic 2D landmark augmentation, not a retraining of the pose extractor.
function dataset(seed,n) {
  const rand=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  const between=(a,b)=>a+(b-a)*rand();
  const data=[];
  for(let i=0;i<n;i++){
    const mode=i%8,positive=mode<=2;
    const elevation=between(-.86,.80),e=between(.27,.75),w=between(.16,.68);
    const reach=between(.55,1.12),asym=between(-.11,.11);
    const a=[-e,elevation],b=[e,elevation+asym];
    let u=[w,elevation-reach],v=[-w,elevation-reach-asym];
    if(mode===3) [u,v]=[v,u]; // V
    if(mode===4){u[0]=-.03;v[0]=.03} // applause
    if(mode===5){u[1]=elevation+.7;v[1]=elevation+.8} // crossed downward
    if(mode===6){u[0]=1.25;v[0]=.38} // both hands to one side
    if(mode===7){v[1]=elevation+.15} // only one raised arm
    const noisy=[[-.5,0],[.5,0],a,b,u,v].map(([x,y])=>[x+between(-.06,.06),y+between(-.06,.06)]);
    const f=features(noisy);
    if(f)data.push([f.vector,Number(positive),f.candidate]);
  }
  return data;
}
const training=dataset(5105,12000),validation=dataset(9548,2400),test=dataset(8197,4000);
const weights=Array(9).fill(0);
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
