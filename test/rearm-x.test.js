import test from 'node:test';
import assert from 'node:assert/strict';
import {CrossReview,ReviewEpisodes} from '../cross-review.js';
import {Detector,fromLandmarks} from '../detector.js';

const width=960, height=540;
const point=(x,y,visibility=.98)=>({x:x/width,y:y/height,visibility,presence:.99});

function sample(gap=48) {
  const pose=Array(33).fill(null);
  pose[0]=point(480,260);
  pose[11]=point(580,350);
  pose[12]=point(380,350);
  const hands=[1,-1].map(side=>{
    const x=480+side*gap/2;
    const landmarks=Array.from({length:21},()=>point(x+side*6,180));
    landmarks[0]=point(x,186);
    for (const [k,i] of [5,9,13,17].entries()) {
      const offset=(k-1.5)*.18*32;
      landmarks[i]=point(x+side*32+offset,154+side*offset);
    }
    return {handedness:side>0?'Right':'Left',score:.97,landmarks};
  });
  return {pose,hands};
}

for (const delay of [0,80,240]) {
  test(`o pereche izolată de pumni nu întrerupe repausul observat (întârziere ${delay} ms)`,()=>{
    const detector=new Detector(), gate=new ReviewEpisodes(), review=new CrossReview();
    const emitted=[], shown=[];
    let reply;
    for (let ms=0;ms<=4200;ms+=20) {
      if (ms===2000+delay && reply) reply();
      if (ms%100) continue;
      const {pose,hands}=sample(8);
      const rest=ms>=1500 && ms<=2600;
      for (const i of [0,1]) {
        const side=i ? -1 : 1;
        pose[13+i]=point(480+side*100,320);
        pose[15+i]=point(480+side*(rest ? 70 : -55),186);
      }
      const result=detector.observe(fromLandmarks([pose],width,height),ms/1000);
      const frame=gate.frame(ms,[pose],{width,height},result);
      emitted.push(...result.events.map(e=>e.time));
      shown.push(...frame.events.map(e=>e.time));
      if (ms===2000) {
        reply=()=>{
          const hit=review.observe([pose],hands,width,height,ms/1000,false,true);
          assert.equal(hit,null);
          assert.ok(review.activePoints?.wrists);
          assert.equal(frame.review(review.activePoints,!!hit),false);
        };
        if (!delay) reply();
      }
    }
    assert.deepEqual(emitted,[1.2,3.9]);
    assert.deepEqual(shown,emitted);
  });
}

test('brațele coborâte separă două X-uri scurte, o ratare doar suspendă timpul',()=>{
  for (const gap of ['lowered','missing','uncertain']) {
    const review=new CrossReview(), hits=[];
    for (let i=0;i<=22;i++) {
      const {pose,hands}=sample();
      const pause=i>=7 && i<=9;
      if (pause && gap!=='missing') {
        const visibility=gap==='lowered' ? .98 : .35;
        for (const side of [0,1]) {
          const x=side ? 380 : 580;
          pose[13+side]=point(x,410,visibility);
          pose[15+side]=point(x,495,visibility);
        }
      }
      const hit=review.observe([pose],pause ? [] : hands,width,height,i/10,false,true);
      if (hit) hits.push(i);
    }
    assert.deepEqual(hits,gap==='lowered' ? [22] : [16],gap);
  }
});
