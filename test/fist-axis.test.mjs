import test from 'node:test';
import assert from 'node:assert/strict';
import {closePose,Detector,fistAxis,foregroundPoses,fromLandmarks} from '../detector.js';
import {features,score} from '../geometry.js';
import {weights,threshold} from '../classifier.js';
import {ReviewEpisodes} from '../cross-review.js';

// Synthetic points in shoulder spans, with positive y upwards.
function frame({w=960,h=720,s=240,mirror=1,roll=0,elbow=.25,gap=.42,
  wrist=.02,lift=.85,dx=.15,dy=.15}={}) {
  const p=[];
  const point=(x,y,visibility)=>({
    x:.5+mirror*s*(x*Math.cos(roll)+y*Math.sin(roll))/w,
    y:.66+s*(x*Math.sin(roll)-y*Math.cos(roll))/h,
    visibility,presence:.98
  });
  for (const i of [0,1]) {
    const sign=i ? -1 : 1;
    p[11+i]=point(-sign*.5,0,.94);
    p[13+i]=point(-sign*gap,elbow,i ? .35 : .65);
    p[15+i]=point(sign*wrist,lift,i ? .10 : .29);
    p[17+i]=point(sign*(wrist+dx-.025),lift+dy+.01,.03);
    p[19+i]=point(sign*(wrist+dx+.02),lift+dy+.02,.07);
    p[21+i]=point(sign*(wrist+dx+.005),lift+dy-.03,.02);
  }
  return {p,w,h,run:(diagnostic)=>fistAxis([p],w,h,diagnostic)};
}

test('X aproape de încheieturi, cu scoruri mici și pumni grupați pe ambele părți',()=>{
  const {p,w,h,run}=frame();
  const original=structuredClone(p);
  const {pose,vector}=run();
  assert.deepEqual(p,original);
  const px=i=>[p[i].x*w,p[i].y*h];
  assert.deepEqual(pose.shoulders,[11,12].map(px));
  assert.deepEqual(pose.arms,[13,14,15,16].map(px));
  assert.deepEqual(pose.claims,pose.arms);
  for (const i of [0,1]) assert.deepEqual(pose.hands[i].tips,[17,19,21].map(j=>px(i+j)));
  assert.ok(Math.abs(pose.cross[0]-w/2)<1e-8);
  assert.ok(Math.abs(pose.cross[1]-(.66*h-240*(.25+.60*.42/.44)))<1e-8);
  const raw=features(pose);
  assert.equal(raw.candidate,false);
  assert.ok(raw.vector[0]>0 && raw.vector[0]<.12);
  assert.ok(score(raw.vector,weights)<threshold);
  assert.ok(score(vector,weights)>=threshold);
  for (const i of [0,1,3,4,5,6,7,8,9]) assert.equal(vector[i],raw.vector[i]);
});

test('respinge V, degete răsfirate, telefon și pumni orientați spre brațul opus',()=>{
  assert.equal(frame({wrist:-.24}).run(),null);
  for (const i of [0,1]) {
    const spread=frame();
    spread.p[17+i].x+=(i ? -1 : 1)*.056;
    assert.equal(spread.run(),null,'un deget răsfirat');
    const phone=frame({wrist:.18,lift:1.04});
    for (const j of [17,19,21]) phone.p[j+i].x=phone.p[15+i].x;
    assert.equal(phone.run(),null,'o mână verticală');
    const reversed=frame({wrist:.20,lift:1.08});
    for (const j of [17,19,21]) reversed.p[j+i].x+=(i ? 1 : -1)*.0625;
    assert.equal(reversed.run(),null,'o mână întoarsă');
    const collapsed=frame();
    for (const j of [19,21]) collapsed.p[j+i]=collapsed.p[17+i];
    assert.equal(collapsed.run(),null,'aceeași măsurătoare repetată');
  }
});

test('intersecția rămâne strict interioară ambelor segmente inclusiv în oglindă',()=>{
  for (const mirror of [-1,1]) {
    const view={mirror,w:610,h:960,roll:.18};
    assert.ok(frame({...view,wrist:.001,lift:1.04}).run());
    for (const wrist of [0,-.001]) assert.equal(frame({...view,wrist,lift:1.04}).run(),null);
    for (const i of [0,1]) {
      const touch=frame({...view,wrist:.1,lift:1.1});
      const a=touch.p[14-i], b=touch.p[16-i];
      // One measured wrist touches the inside of the other forearm.
      for (const k of ['x','y']) touch.p[15+i][k]=.15*a[k]+.85*b[k];
      assert.equal(touch.run(),null);
    }
  }
});

test('ambele coate sus, proporții plauzibile și X de la frunte în sus',()=>{
  const lowered=frame({lift:1.02});
  lowered.p[13].y=lowered.p[11].y+.04;
  assert.equal(lowered.run(),null,'un cot coborât');
  assert.equal(frame({elbow:.76,lift:1.55,gap:.08}).run(),null,'aproape paralele');
  assert.equal(frame({elbow:.12,lift:.63,wrist:.17,dx:.20}).run(),null,'intersecție la ochi');
  assert.equal(frame({elbow:.20,lift:1.80,wrist:.22}).run(),null,'antebrațe prea lungi');
  const highFace=frame({elbow:.12,lift:.77,wrist:.09,dx:.19});
  assert.ok(highFace.run());
  highFace.p[2]={x:.48,y:.44,visibility:.99};
  highFace.p[5]={x:.52,y:.44,visibility:.99};
  assert.equal(highFace.run(),null,'ochii măsurați sunt mai sus decât intersecția');
});

test('un singur corp mare, în prim-plan, fără conflicte sau articulații lipsă',()=>{
  const {p,w,h,run}=frame();
  assert.equal(fistAxis([p,[]],w,h),null);
  assert.equal(fistAxis([],w,h),null);
  assert.equal(fistAxis([p],NaN,h),null);
  assert.equal(run(Object.freeze({foreground:false})),null);
  assert.equal(run(Object.freeze({conflict:true})),null);
  assert.equal(frame({s:90}).run(),null);
  assert.ok(run(Object.freeze({foreground:true})));
  for (let i=11;i<=22;i++) {
    const missing=frame();
    delete missing.p[i];
    assert.equal(missing.run(),null,'lipsește reperul '+i);
    const invalid=frame();
    invalid.p[i].x=NaN;
    assert.equal(invalid.run(),null,'coordonată invalidă '+i);
  }
  for (const [i,value] of [[11,.55],[14,.1],[15,.01],[19,0]]) {
    const weak=frame();
    weak.p[i].presence=value;
    assert.equal(weak.run(),null,'prezență insuficientă '+i);
  }
});

test('scorul rămâne obligatoriu chiar cu două grupuri compacte',()=>{
  // Same projected forearms. Shorter fist axes give too little opening.
  const positive=frame().run();
  const narrow=frame({dx:.09,dy:.11});
  const v=features(positive.pose).vector;
  v[2]=v[10]=2*(.02+.09);
  assert.ok(score(v,weights)<threshold);
  assert.equal(narrow.run(),null);
});

test('antebrațele rămân de aceeași parte cu umărul lor înaintea intersecției',()=>{
  const swapped=frame();
  [swapped.p[13],swapped.p[14]]=[swapped.p[14],swapped.p[13]];
  assert.equal(swapped.run(),null);
  const torso=frame();
  torso.p[23]={...torso.p[12],y:.9};
  torso.p[24]={...torso.p[11],y:.9};
  assert.equal(torso.run(),null);
});

function foreground({p,w,h}) {
  const landmarks=[p], poses=fromLandmarks(landmarks,w,h);
  return {poses,input:foregroundPoses(poses,landmarks,w,h)};
}

test('pumnii confirmă X-ul pe același cadru inclusiv când postura a fost deja acceptată',()=>{
  for (const strong of [false,true]) {
    const sample=frame();
    if (strong) for (let i=13;i<=16;i++) sample.p[i].visibility=.95;
    const {poses,input}=foreground(sample);
    assert.equal(poses.length,Number(strong));
    assert.deepEqual(new Detector().observe(poses,0).active,[]);
    const result=new Detector().observe(input,0);
    assert.equal(result.active.length,1);
    assert.deepEqual(result.active[0].points,sample.run().pose.arms);
    assert.equal(result.event,false);
  }
});

test('păstrează un X suficient de puternic, verifică și o intersecție cu scor prea mic',()=>{
  for (const strong of [false,true]) {
    for (const weak of [false,true]) {
      const sample=frame(weak ? {elbow:.46,lift:.79,wrist:.108,dy:.12} : {wrist:.13});
      const {p,w,h}=sample;
      for (let i=13;i<=22;i++) p[i].visibility=strong ? .98 : .50;
      const {poses,input}=foreground(sample);
      assert.equal(poses.length,Number(strong));
      const classic=poses[0] ?? closePose([p],w,h);
      const f=features(classic);
      assert.ok(f.candidate);
      assert.equal(score(f.vector,weights)<threshold,weak);
      assert.ok(sample.run());
      if (!weak) {
        if (strong) assert.equal(input,poses);
        else assert.deepEqual(input,[classic]);
      }
      assert.equal(new Detector().observe(input,0).active.length,1);
    }
  }
});

test('vectorul secundar nu poate fi transmis printr-o postură, o copie sau un câmp public',()=>{
  const sample=frame({wrist:.04}), {pose,vector}=sample.run();
  const {input}=foreground(sample);
  assert.equal(new Detector().observe(input,0).active.length,1);
  for (const other of [[{...pose,candidate:true,vector,fistVector:vector}],input.slice(),structuredClone(input)]) {
    assert.deepEqual(new Detector().observe(other,0).active,[]);
  }
  assert.throws(()=>{input[0].arms[0][1]+=100;},TypeError);
});

test('un singur X menținut, apoi un al doilea X după coborârea vizibilă a brațelor',()=>{
  const detector=new Detector(), review=new ReviewEpisodes(), events=[], shown=[];
  for (let i=0;i<60;i++) {
    const rest=i>=23 && i<35;
    const sample=frame(rest ? {elbow:-.25,lift:-.65,wrist:-.5} : {});
    const {p,w,h}=sample;
    if (rest || i%2) for (let j=13;j<=16;j++) p[j].visibility=.98;
    const result=detector.observe(foreground(sample).input,i/10);
    const primary=review.frame(i*100,[p],{width:w,height:h},result);
    assert.equal(result.active.length,rest ? 0 : 1);
    events.push(...result.events.map(e=>e.time));
    shown.push(...primary.events.map(e=>e.time));
  }
  assert.deepEqual(events,[1.2,4.7]);
  assert.deepEqual(shown,events);
});

test('cinci cadre în 1,2 s sunt insuficiente, iar un cadru repetat nu se numără',()=>{
  const detector=new Detector();
  detector.observe([],-.3);
  for (const time of [0,.3,.6,.9,1.2,1.2]) {
    const result=detector.observe(foreground(frame()).input,time);
    assert.equal(result.active[0].held,time);
    assert.equal(result.event,false);
  }
  assert.equal(detector.observe(foreground(frame()).input,1.5).event,true);
});

test('V, telefon, degete contradictorii, contact la capăt și persoane multiple păstrează cadrul inițial',()=>{
  const phone=frame({wrist:.18,lift:1.04}).p;
  for (const i of [17,19,21]) phone[i].x=phone[15].x;
  const reversed=frame().p;
  for (const i of [18,20,22]) reversed[i].x=2*reversed[16].x-reversed[i].x;
  const accepted=frame({dx:.09,dy:.11}).p;
  for (let i=13;i<=16;i++) accepted[i].visibility=.95;
  const {w,h,p}=frame();
  assert.equal(fromLandmarks([accepted],w,h).length,1);
  for (const landmarks of [[frame({wrist:-.24}).p],[phone],[reversed],[frame({wrist:0}).p],
    [frame({dx:.09,dy:.11}).p],[accepted],[p,frame().p],[p,[]],[]]) {
    const detector=new Detector();
    for (let i=0;i<16;i++) {
      const original=fromLandmarks(landmarks,w,h), input=foregroundPoses(original,landmarks,w,h);
      assert.equal(input,original);
      const result=detector.observe(input,i/10);
      assert.deepEqual(result.active,[]);
      assert.deepEqual(result.events,[]);
    }
  }
});

test('o încheietură respinsă rămâne disponibilă pentru a întrerupe cronometrul',()=>{
  const detector=new Detector();
  for (let i=0;i<10;i++) detector.observe(foreground(frame()).input,i/10);
  const released=frame();
  released.p[15]={...released.p[15],y:.85,visibility:.99};
  const {poses,input}=foreground(released);
  assert.equal(poses.length,0);
  assert.equal(input,poses);
  detector.observe(input,1);
  assert.equal(detector.observe(foreground(frame()).input,1.1).active[0].held,0);
});
