import test from 'node:test';
import assert from 'node:assert/strict';
import { raisedHands } from '../hand-evidence.js';

// Synthetic closed fists. Only the four knuckles follow the palm axis.
// The fingertips curl back towards the wrist.
const w=960, h=540;
const point=(x,y,visibility=.98)=>({x:x/w,y:y/h,visibility,presence:.99});
function fist(handedness,x,y,dx,dy) {
  const landmarks=Array.from({length:21},()=>point(x+dx*.2,y+dy*.2));
  landmarks[0]=point(x,y);
  for (const [k,i] of [5,9,13,17].entries()) {
    const t=(k-1.5)*.18;
    landmarks[i]=point(x+dx-t*dy,y+dy+t*dx);
  }
  return {handedness,score:.97,landmarks};
}

function sample({offset=0,gap=48,y=186,dx=32,dy=-32}={}) {
  const pose=Array(33).fill(null);
  pose[0]=point(480,260);
  pose[11]=point(580,350);
  pose[12]=point(380,350);
  const left=fist('Left',480+offset-gap/2,y,-dx,dy);
  const right=fist('Right',480+offset+gap/2,y,dx,dy);
  return [[pose],[right,left],w,h];
}

test('indiciu la nivelul feței fără coate sau încheieturi Pose, în ordine anatomică',()=>{
  const args=sample({y:236});
  const original=structuredClone(args);
  const hint=raisedHands(...args);
  assert.deepEqual(hint,{
    wrists:[[456,236],[504,236]],shoulders:[[580,350],[380,350]],
    cross:[480,260],s:200,ambiguous:true
  });
  assert.deepEqual(args,original);
});

test('un singur corp în prim-plan, cu ambii umeri siguri, chiar dacă fața e acoperită',()=>{
  const [poses,hands]=sample();
  const [pose]=poses;
  pose[0]=null;
  assert.ok(raisedHands(poses,hands,w,h));
  for (const bodies of [null,[],[null],[pose,[]],[pose,structuredClone(pose)]]) {
    assert.equal(raisedHands(bodies,hands,w,h),null);
  }
  for (const shoulder of [null,point(580,350,.36),{...point(580,350),presence:.3},
      point(410,350),point(580,440),point(999,350)]) {
    pose[11]=shoulder;
    assert.equal(raisedHands(poses,hands,w,h),null);
  }
});

test('sunt necesare exact două mâini complete, Left și Right cu scoruri sigure și scări compatibile',()=>{
  const [poses,[r,l]]=sample();
  const broken=structuredClone(r);
  delete broken.landmarks[8];
  for (const pair of [null,[],[r],[l,r,r],[l,l],[null,l],[broken,l],
      [{...r,landmarks:r.landmarks.slice(0,20)},l],[{...r,handedness:'right'},l],
      ...[.52,1.1,NaN,'0.96'].map(score=>[{...r,score},l]),
      [fist('Right',504,186,10,-10),l],[fist('Right',504,186,78,-78),l]]) {
    assert.equal(raisedHands(poses,pair,w,h),null);
  }
  for (const value of [point(-1,180),point(510,NaN),point(700,152)]) {
    r.landmarks[9]=value;
    assert.equal(raisedHands(poses,[r,l],w,h),null);
  }
});

function mirror(args) {
  const [[pose],hands]=args;
  for (const p of [...pose,...hands.flatMap(hand=>hand.landmarks)]) {
    if (p) p.x=1-p.x;
  }
  return args;
}

test('pumnii apropiați și decalați pot avea ambele încheieturi pe aceeași parte',()=>{
  for (const offset of [-49,49]) for (const flip of [false,true]) {
    const args=sample({offset,gap:8,dx:50,dy:-40});
    const hint=raisedHands(...(flip ? mirror(args) : args));
    assert.ok(hint);
    const sign=flip ? -1 : 1;
    assert.ok(Math.abs(hint.cross[0]-(480+sign*offset))<1e-8);
    assert.ok(Math.abs(hint.cross[1]-189.2)<1e-8);
    assert.ok(sign*(hint.wrists[1][0]-hint.wrists[0][0])>0);
    assert.ok(sign*(hint.shoulders[1][0]-hint.shoulders[0][0])<0);
  }
});

test('V simplu, alocare inversată, aplauze, telefon și palme prea apropiate, inclusiv în oglindă',()=>{
  const v=sample();
  const [right,left]=v[1];
  right.handedness='Left';
  left.handedness='Right';
  for (const args of [v,sample({gap:-8}),sample({gap:0}),sample({dx:3}),
      sample({dx:-26}),sample({dy:-3}),sample({gap:5,dx:9,dy:-15}),
      sample({offset:84}),sample({offset:49,gap:8,dx:18})]) {
    assert.equal(raisedHands(...args),null);
    assert.equal(raisedHands(...mirror(args)),null);
  }
});

test('intersecția se află înapoi pe ambele axe la nivelul capului sau mai sus',()=>{
  const past=sample();
  past[1][0]=fist('Right',504,245,32,-32); // Intersection ahead of one wrist.
  const highHead=sample({y:236});
  highHead[0][0][0]=point(480,188);
  for (const args of [sample({y:395}),sample({y:288}),sample({y:227,gap:170}),
      sample({gap:165,dx:16,dy:-40}),past,highHead]) {
    assert.equal(raisedHands(...args),null);
  }
  highHead[0][0][0].visibility=.2;
  assert.ok(raisedHands(...highHead));
});

test('oricare cot sau încheietură Pose poate lipsi ori rămâne incertă la suprapunere',()=>{
  const arm=[point(574,304),point(386,304),point(456,186),point(504,186)];
  for (let mask=0;mask<16;mask++) {
    const args=sample(), pose=args[0][0];
    for (const [i,p] of arm.entries()) if (mask & (1<<i)) pose[13+i]=p;
    assert.ok(raisedHands(...args));
    for (let i=0;i<4;i++) if (!pose[13+i]) pose[13+i]=point(390+60*i,288,.53);
    assert.ok(raisedHands(...args));
  }
  const args=sample();
  const pose=args[0][0];
  pose[15]=point(486,220);
  pose[16]=point(481,224);
  assert.ok(raisedHands(...args));
});

test('refuză o contradicție clară între brațele Pose și mâinile detectate',()=>{
  for (const joints of [
    {15:point(504,186),16:point(456,186)},
    {15:point(590,416)}, {16:point(225,193)},
    {13:point(370,292),14:point(580,292)},
    {13:point(530,113)}, {14:point(384,479)},
  ]) {
    const args=sample();
    Object.assign(args[0][0],joints);
    assert.equal(raisedHands(...args),null);
    assert.equal(raisedHands(...mirror(args)),null);
  }
});

test('un rezultat expirat ori din alt cadru nu se combină cu mâna curentă',()=>{
  const args=sample(), [poses,hands]=args;
  for (const diagnostic of [{stale:true},{expired:true},{conflict:true}]) {
    assert.equal(raisedHands(...args,Object.freeze(diagnostic)),null);
  }
  poses.time=58;
  hands[0].time=58;
  hands[1].time=57;
  assert.equal(raisedHands(...args),null);
  hands[1].time=58;
  assert.ok(raisedHands(...args));
  hands[0].expired=true;
  assert.equal(raisedHands(...args),null);
  assert.equal(raisedHands(poses,[],w,h),null);
});

test('oglindirea păstrează verdictul inclusiv la limita separării vizibile',()=>{
  for (const options of [{gap:2,dx:24,dy:-10},{gap:8,dx:14,dy:-18},
      {offset:56,gap:16,dx:40},{gap:36,y:282}]) {
    const args=sample(options);
    const original=raisedHands(...args);
    const reflected=raisedHands(...mirror(args));
    assert.equal(Boolean(reflected),Boolean(original));
  }
});

test('axe asimetrice în cadru portret, cu intersecția calculată în pixeli',()=>{
  const [poses,hands]=sample();
  hands[0]=fist('Right',500,170,20,-40);
  for (const p of [...poses[0],...hands.flatMap(hand=>hand.landmarks)]) {
    if (!p) continue;
    p.x=(p.x*w-210)/540;
    p.y=(p.y*h+210)/960;
  }
  const hint=raisedHands(poses,hands,540,960);
  assert.ok(Math.abs(hint.cross[0]-270)<1e-8);
  assert.ok(Math.abs(hint.cross[1]-420)<1e-8);
  assert.ok(Math.abs(hint.s-200)<1e-8);
  for (const bad of [0,-5,Infinity,NaN,undefined]) {
    assert.equal(raisedHands(poses,hands,540,bad),null);
    assert.equal(raisedHands(poses,hands,bad,960),null);
  }
});
