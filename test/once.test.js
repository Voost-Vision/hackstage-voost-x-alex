import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector,fromLandmarks} from '../detector.js';
import {CrossReview,ReviewEpisodes} from '../cross-review.js';
import {SleeveReview} from '../sleeve-review.js';

const monitor={width:800,height:480};
const joint=(x,y)=>({x:x/monitor.width,y:y/monitor.height,visibility:.99});
function body(x=220,spread=50) {
  const pose=[];
  pose[0]=joint(x,190);
  for (const i of [0,1]) {
    const side=i ? -1 : 1;
    pose[11+i]=joint(x+side*90,300);
    pose[13+i]=joint(x+side*90,280);
    pose[15+i]=joint(x-side*spread,140);
  }
  return pose;
}

function pair(x=220,fists=false) {
  return [1,-1].map(side=>{
    const wx=x-side*50;
    const landmarks=Array.from({length:21},(_,i)=>{
      const step=i===0 ? 0 : 24+((i-1)%4)*(fists ? -5 : 6);
      return joint(wx-side*step,140-step);
    });
    // As in body(), +1 is the participant's left arm (Pose 11/13/15).
    return {handedness:side===1 ? 'Left' : 'Right',landmarks,score:.98};
  });
}
const quiet={events:[],active:[]};

function reviewLongCrossing(observe) {
  const episodes=new ReviewEpisodes();
  const emitted=[], displayed=[];
  for (let ms=0;ms<=7000;ms+=100) {
    // The wrists still cross but come too close for a positive classification.
    const poses=[body(220,ms>=1800 && ms<4800 ? 12 : 50)];
    if (ms===3200) delete poses[0][16];
    const result=observe(poses,ms);
    for (const event of result.events) emitted.push(ms);
    const frame=episodes.frame(ms,poses,monitor,result);
    for (const event of frame.events) displayed.push(ms);
  }
  return {emitted,displayed};
}

test('a long head-level crossing survives a classification gap with one emission and one card',()=>{
  const detector=new Detector();
  const {emitted,displayed}=reviewLongCrossing((poses,ms)=>
    detector.observe(fromLandmarks(poses,800,480),ms/1000));
  assert.deepEqual(emitted,[1200]);
  assert.deepEqual(displayed,[1200]);
});

test('ReviewEpisodes shows only the first of two automatic events for the same crossing',()=>{
  const {emitted,displayed}=reviewLongCrossing((poses,ms)=>{
    if (ms!==1200 && ms!==6000) return quiet;
    const points=fromLandmarks(poses,800,480)[0].arms;
    return {events:[{time:ms/1000,points}],active:[]};
  });
  assert.deepEqual(emitted,[1200,6000]);
  assert.deepEqual(displayed,[1200]);
});

test('850 ms of observed release rearms hints even if the worker skips all resting frames',()=>{
  for (const delay of [180,400]) {
    const episodes=new ReviewEpisodes(), hands=new CrossReview(), shown=[];
    const step=delay===180 ? 200 : 400;
    let reply;
    for (let ms=0;ms<=6200;ms+=10) {
      if (reply?.due===ms) reply.run();
      if (ms%50===0) {
        const resting=ms>=2450 && ms<=3300;
        const poses=[body(220,resting ? -50 : 50)];
        const elapsed=ms<2450 ? ms : ms-3350;
        if (elapsed===step*2) delete poses[0][16];
        const frame=episodes.frame(ms,poses,monitor,quiet);
        if (!resting && elapsed%step===0) {
          const sample=pair(220,ms<2450);
          reply={due:ms+delay,run(){
            const hit=hands.observe(poses,sample,800,480,ms/1000);
            if (frame.review(hands.activePoints,!!hit)) shown.push(ms);
          }};
        }
      }
    }
    // At 400 ms cadence the first interval exceeds the initial 250 ms
    // tolerance. Six observations at the new cadence then confirm the hint.
    const first=delay===180 ? 1200 : 2400;
    assert.deepEqual(shown,[first,3350+first],`worker delay ${delay} ms`);
  }
});

test('stale or replayed hand results do not restart a hold or add elapsed time',()=>{
  const hands=new CrossReview(), hits=[];
  for (const ms of [0,100,200,300,400,500,600,600,200,700,800,900,1000,1100,1200,1300]) {
    const hit=hands.observe([body()],pair(220,ms<700),800,480,ms/1000);
    if (hit) hits.push(ms);
  }
  assert.deepEqual(hits,[1200]);
});

test('fists, sleeve contours and open palms can each confirm the same hold only once',()=>{
  const episodes=new ReviewEpisodes(), hands=new CrossReview(), sleeves=new SleeveReview();
  const data=new Uint8ClampedArray(800*480*4).fill(50);
  // Two round-ended diagonal strokes. The estimated cuffs will differ
  // slightly from the measured hand positions.
  for (const side of [-1,1]) for (let y=120;y<=300;y++) for (let x=110;x<=330;x++) {
    const dx=side*(x-220)-90, dy=y-280;
    const t=Math.max(0,Math.min(140,-(dx+dy)/2));
    if ((dx+t)**2+(dy+t)**2<=17**2) data.set([209,151,108,255],4*(800*y+x));
  }
  const raw={canvas:monitor,getImageData:()=>({...monitor,data})};
  const hits=[], cards=[];
  for (let ms=0;ms<=5400;ms+=100) {
    const poses=[body()];
    const cloth=ms>=1600 && ms<3600;
    if (cloth) delete poses[0][16];
    else poses[0][16].visibility=.55;
    const frame=episodes.frame(ms,poses,monitor,quiet);
    const source=cloth ? sleeves : hands;
    const hit=cloth ? sleeves.observe(poses,raw,ms/1000,false)
      : hands.observe(poses,pair(220,ms<1600),800,480,ms/1000);
    if (hit) hits.push(ms);
    if (frame.review(source.activePoints,!!hit)) cards.push(ms);
  }
  assert.deepEqual(hits,[1200,2800,4800]);
  assert.deepEqual(cards,[1200]);
});

test('a late automatic alert replaces only its own hint, even after 15 seconds',()=>{
  const detector=new Detector(), episodes=new ReviewEpisodes(), removed=[], shown=[], alerts=[];
  for (let ms=0;ms<=19000;ms+=100) {
    const poses=[body(220),body(580)];
    // Both arms are visible but Pose lacks confidence for automatic detection.
    if (ms<15000) poses[0][16].visibility=.55;
    poses[1][16].visibility=.55;
    if (ms===7100) delete poses[0][16];
    if (ms%200===0) poses.reverse();
    const result=detector.observe(fromLandmarks(poses,800,480),ms/1000);
    const frame=episodes.frame(ms,poses,monitor,result);
    for (const event of frame.events) alerts.push(ms);
    if ([1200,6500,16200,17900].includes(ms)) {
      for (const x of [220,580]) {
        const pose=body(x);
        const points=fromLandmarks([pose],800,480)[0].arms;
        const hint=frame.review(points,true);
        if (hint) {
          shown.push([x,ms]);
          hint.card={remove(){removed.push(x)}};
        }
      }
    }
  }
  assert.deepEqual(shown,[[220,1200],[580,1200]]);
  assert.deepEqual(alerts,[16200]);
  assert.deepEqual(removed,[220]);
});

test('an automatic X and a delayed hand hint can coexist in different parts of the same frame',()=>{
  const detector=new Detector(), episodes=new ReviewEpisodes(), hands=new CrossReview();
  const alerts=[], reviews=[];
  let delayed;
  for (let ms=0;ms<=3000;ms+=100) {
    const poses=[body(220),body(580)];
    poses[1][16].visibility=.55;
    const result=detector.observe(fromLandmarks(poses,800,480),ms/1000);
    const frame=episodes.frame(ms,poses,monitor,result);
    for (const event of frame.events) alerts.push(ms);
    if (ms%200===0) {
      delayed?.();
      delayed=()=>{
        const hit=hands.observe(poses,pair(580),800,480,ms/1000);
        if (frame.review(hands.activePoints,!!hit)) reviews.push(ms);
      };
    }
  }
  assert.deepEqual(alerts,[1200]);
  assert.deepEqual(reviews,[1200]);
});

test('a late reply cannot put a hint back after its automatic confirmation',()=>{
  const detector=new Detector(), episodes=new ReviewEpisodes();
  let pending;
  for (let ms=0;ms<=1800;ms+=100) {
    const poses=[body()];
    if (ms<400) poses[0][16].visibility=.55;
    const result=detector.observe(fromLandmarks(poses,800,480),ms/1000);
    const frame=episodes.frame(ms,poses,monitor,result);
    if (ms===1200) pending=()=>frame.review(result.active[0].points,true);
    if (ms===1600) {
      assert.equal(frame.events.length,1);
      assert.equal(pending(),false);
    }
  }
});

test('an alert after genuine rest keeps the earlier card, whether automatic or manual',()=>{
  for (const manual of [true,false]) {
    const detector=new Detector(), episodes=new ReviewEpisodes(), alerts=[];
    let removed=false;
    for (let ms=0;ms<=4400;ms+=50) {
      const poses=[body(220,ms>=1800 && ms<=2650 ? -50 : 50)];
      if (manual && ms<1800) poses[0][16].visibility=.55;
      const result=detector.observe(fromLandmarks(poses,800,480),ms/1000);
      const frame=episodes.frame(ms,poses,monitor,result);
      for (const event of frame.events) alerts.push(ms);
      if (manual && ms===1200) {
        const hint=frame.review(fromLandmarks([body()],800,480)[0].arms,true);
        assert.ok(hint);
        hint.card={remove(){removed=true}};
      }
    }
    assert.deepEqual(alerts,manual ? [3900] : [1200,3900]);
    assert.equal(removed,false);
  }
});
