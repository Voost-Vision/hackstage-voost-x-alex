import test from 'node:test';
import assert from 'node:assert/strict';
import {closePose, Detector, fromLandmarks} from '../detector.js';

// Synthetic measurements in pixels, indexed by anatomical side even in a mirror.
function frame({w=640,h=480,mirror=false,lift=0,visibleFace=false}={}) {
  const pose=[];
  function put(i,x,y,visibility=.46) {
    pose[i]={x:(mirror ? w-x : x)/w,y:y/h,visibility,presence:.99};
  }
  for (const side of [0,1]) {
    const sign=side ? -1 : 1;
    put(11+side,224-80*sign,346,.96);
    put(13+side,224-62*sign,328-lift,.42);
    put(15+side,224+47*sign,232-lift,.39);
    put(17+side,224+78*sign,217-lift);
    put(19+side,224+68*sign,197-lift);
    put(21+side,224+51*sign,214-lift,.38);
  }
  if (visibleFace) {
    put(0,224,288,.95);
    put(2,209.6,274,.95);
    put(5,238.4,274,.95);
  }
  return pose;
}

test('moderate visibility on both arms supports a covered face without moving any joint',()=>{
  const pose=frame(), original=structuredClone(pose);
  assert.deepEqual(fromLandmarks([pose],640,480),[]);
  const result=closePose([pose],640,480);
  assert.ok(result);
  assert.deepEqual(result.arms,[13,14,15,16].map(i=>[pose[i].x*640,pose[i].y*480]));
  assert.deepEqual(result.shoulders,[[144,346],[304,346]]);
  assert.equal(result.inferredHead,true);
  assert.equal(result.hands.length,2);
  assert.ok(result.hands.every(hand=>hand.tips.length>=2));
  assert.deepEqual(pose,original);
  const first=new Detector().observe([result],0);
  assert.equal(first.active[0].level,'head');
  assert.equal(first.event,false);
});

test('each wrist needs distinct, forward, anatomically assigned Pose tips',()=>{
  for (const side of [0,1]) {
    const wrist=15+side, tips=[17+side,19+side,21+side];
    for (const [label,edit] of Object.entries({
      missing:p=>{ p[tips[1]]=p[tips[2]]=null; },
      duplicated:p=>{ p[tips[1]]=p[tips[2]]={...p[tips[0]]}; },
      collapsed:p=>{ for(const i of tips) p[i]={...p[wrist]}; },
      opposite:p=>{ for(const i of tips) p[i]={...p[i+(side?-1:1)]}; },
      backward:p=>{ for(const i of tips) {
        p[i].x=2*p[wrist].x-p[i].x;
        p[i].y=2*p[wrist].y-p[i].y;
      }},
      sideways:p=>{ for(const i of tips) p[i].x=2*p[wrist].x-p[i].x; },
      // Nearly vertical fingers fit the other elbow better in this X.
      ambiguous:p=>{ for(const i of tips) p[i].x=p[wrist].x; },
      outlier:p=>{ p[tips[2]]={...p[16-side],visibility:.97}; },
      detached:p=>{ for(const i of tips) p[i].y-=.2; },
      weak:p=>{ for(const i of tips) p[i].visibility=.10; },
    })) {
      const pose=frame();
      edit(pose);
      assert.equal(closePose([pose],640,480),null,label+' on side '+side);
    }
    const pose=frame();
    pose[tips[2]]=null;
    assert.ok(closePose([pose],640,480));
  }
});

test('strong shoulders and two coherent groups can support simultaneous occlusion',()=>{
  const pose=frame({lift:105});
  for (let i=13;i<=22;i++) pose[i].visibility=.35;
  const before=structuredClone(pose);
  const supported=closePose([pose],640,480);
  assert.ok(supported);
  assert.deepEqual(pose,before);
  for (const side of [0,1]) {
    const weak=structuredClone(pose);
    for (let i=13;i<=21;i+=2) {
      weak[i+side].visibility=.30;
      weak[i+1-side].visibility=.99;
    }
    assert.equal(closePose([weak],640,480),null);
  }
});

test('either elbow or wrist can be the weakest measured joint, with no frame history',()=>{
  const diagnostic=Object.freeze({});
  for (const i of [13,14,15,16]) {
    const pose=frame();
    for (const p of pose.filter(Boolean)) delete p.presence;
    pose[i].visibility=.30;
    for (const p of pose.filter(Boolean)) Object.freeze(p);
    const input=Object.freeze([Object.freeze(pose)]);
    const result=closePose(input,640,480,diagnostic);
    assert.ok(result);
    const next=structuredClone(pose);
    next[i]=null;
    assert.equal(closePose([next],640,480,diagnostic),null);
    assert.deepEqual(closePose(input,640,480,diagnostic),result);
  }
});

test('the real detector times one continuous X across normal and recovered frames',()=>{
  for (const mirror of [true,false]) for (const [w,h] of [[448,880],[960,540]]) {
    for (const [lift,level] of [[0,'head'],[105,'above']]) {
      const detector=new Detector(), events=[];
      for (let i=0;i<30;i++) {
        const pose=frame({w,h,mirror,lift,visibleFace:i%2===0});
        if (i%3===1) for (let j=13;j<=22;j++) pose[j].visibility=.95;
        const normal=fromLandmarks([pose],w,h);
        const result=normal[0] ?? closePose([pose],w,h);
        assert.ok(result);
        assert.equal(!!result.inferredHead,i%2===1);
        const observed=detector.observe([result],i/10);
        assert.equal(observed.active[0]?.level,level);
        assert.ok(Math.abs(observed.active[0].held-i/10)<1e-8);
        events.push(...observed.events);
      }
      assert.deepEqual(events.map(e=>e.time),[1.2]);
    }
  }
});

// Move each wrist and its fingers together so a valid hand alone cannot
// turn a near miss, a V or a low crossing into a candidate.
function moveHand(pose,side,x,y) {
  const wrist=pose[15+side], dx=x/640-wrist.x, dy=y/480-wrist.y;
  for (const i of [15,17,19,21]) {
    pose[i+side].x+=dx;
    pose[i+side].y+=dy;
  }
}

test('the crossing must be inside both forearms and at face height or higher',()=>{
  const vee=frame(), applause=frame(), contact=frame(), short=frame(), low=frame();
  for (const i of [15,16,17,18,19,20,21,22]) vee[i].x=448/640-vee[i].x;
  moveHand(applause,0,228,232);
  moveHand(applause,1,220,232);
  // One wrist just touches the other forearm, then falls short of it.
  moveHand(contact,0,(286+177)/2,(328+232)/2);
  moveHand(short,0,222,280);
  moveHand(low,0,271,347);
  moveHand(low,1,177,347);
  for (const [label,pose] of Object.entries({
    vee,applause,contact,short,low,neck:frame({lift:-44}),chest:frame({lift:-121}),
  })) assert.equal(closePose([pose],640,480),null,label);
});

test('reject other bodies, broken chains, incompatible hips and a displaced visible face',()=>{
  const p=frame();
  for (const other of [frame(),[],p.slice(0,14)]) {
    assert.equal(closePose([p,other],640,480),null);
  }
  for (const change of [
    q=>{ [q[13],q[14]]=[q[14],q[13]]; },
    q=>{ [q[15],q[16]]=[q[16],q[15]]; },
    q=>{ q[23]={...q[12],y:.99}; q[24]={...q[11],y:.99}; },
    q=>{ q[12].y+=.19; },
    q=>{ q[13].y=.02; },
    q=>{ for(const i of [0,2,5]) q[i].x+=.43; },
  ]) {
    const pose=frame({lift:105,visibleFace:true});
    change(pose);
    assert.equal(closePose([pose],640,480),null);
  }
});

test('missing, invalid, cropped or unobserved joints cannot be reconstructed',()=>{
  for (const value of [undefined,null,[],[null],{},frame()]) assert.equal(closePose(value,640,480),null);
  for (const size of [0,-5,Infinity,NaN,'640']) {
    assert.equal(closePose([frame()],size,480),null);
    assert.equal(closePose([frame()],640,size),null);
  }
  for (const i of [11,12,13,14,15,16]) {
    for (const change of [null,{visibility:i<=12 ? .7 : .15},{presence:.1},{visibility:Infinity},
      {x:NaN},{y:1.04},{x:-.01},{presence:1.1}]) {
      const pose=frame();
      pose[i]=change && {...pose[i],...change};
      assert.equal(closePose([pose],640,480),null);
    }
  }
  // An otherwise coherent distant body cannot use the close-up fallback.
  assert.equal(closePose([frame({w:3840,h:2160})],3840,2160),null);
});
