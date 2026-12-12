import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector,fistAxis,foregroundPoses,fromLandmarks,pairPoses} from '../detector.js';

const w=960, h=540, left=240, right=720;
// Synthetic monitor pixels, already projected from the two sectors.
function body(x,kind='fist') {
  const pose=[];
  const put=(i,dx,y,visibility=.97)=>{ pose[i]={x:(x+dx)/w,y:y/h,visibility}; };
  for (const side of [0,1]) {
    const sign=side ? -1 : 1;
    put(11+side,-80*sign,355);
    if (kind==='fist') {
      put(13+side,-67*sign,315,.4);
      put(15+side,3*sign,219,.1);
      put(17+side,23*sign,194,.04);
      put(19+side,30*sign,192,.06);
      put(21+side,28*sign,199,.03);
    } else if (kind==='rest' || kind==='V') {
      put(13+side,-90*sign,kind==='V' ? 270 : 420);
      put(15+side,-126*sign,kind==='V' ? 160 : 500);
    } else {
      const confidence=kind==='close' ? .48 : .96;
      put(13+side,-61*sign,286,confidence);
      put(15+side,46*sign,175,confidence);
      put(17+side,70*sign,155,confidence);
      put(19+side,76*sign,143,confidence);
    }
  }
  return pose;
}

const input=(...raw)=>pairPoses(fromLandmarks(raw,w,h),raw,w,h);
const points=p=>[13,14,15,16].map(i=>[p[i].x*w,p[i].y*h]);

test('două X-uri la încheieturi folosesc același timp și se confirmă o singură dată fiecare',()=>{
  const detector=new Detector(), a=body(left), b=body(right), events=[];
  const before=structuredClone([a,b]);
  assert.equal(fromLandmarks([a,b],w,h).length,0);
  for (let i=0;i<24;i++) {
    const result=detector.observe(input(a,b),i/10);
    assert.deepEqual(result.active.map(p=>p.points),[points(a),points(b)]);
    assert.deepEqual(result.active.map(p=>Math.round(p.held*1000)),[i*100,i*100]);
    events.push(...result.events);
  }
  assert.deepEqual(events.map(e=>e.time),[1.2,1.2]);
  assert.deepEqual(events.map(e=>e.points),[points(a),points(b)]);
  assert.deepEqual([a,b],before);
});

test('nicio promovare când centrele sunt apropiate sau un vecin incomplet revendică brațul',()=>{
  for (const kind of ['fist','close','normal']) {
    const a=body(left,kind), near=body(left+95,kind);
    for (const b of [near,body(left+130,'rest')]) {
      assert.deepEqual(new Detector().observe(input(a,b),0).active,[],'centre apropiate');
    }
    for (const i of [13,15]) {
      const fragment=body(right,'rest');
      fragment[14]=null;
      fragment[i]={...a[i]};
      for (const raw of [[a,fragment],[fragment,a]]) {
        assert.deepEqual(new Detector().observe(input(...raw),0).active,[],'reper comun '+i);
      }
    }
  }
});

test('brațele din două posturi nu se completează, nici când se suprapun în imagine',()=>{
  const a=body(left,'close'), b=body(right,'close');
  for (const i of [14,16,18,20]) a[i]=null;
  for (const i of [13,15,17,19]) b[i]=null;
  assert.deepEqual(input(a,b),[]);
  const raised=body(left), neighbour=body(right,'V');
  // The wrist reaches across the X, without coinciding with any of its joints.
  neighbour[15]={x:(left-30)/w,y:203/h,visibility:.49};
  assert.deepEqual(new Detector().observe(input(raised,neighbour),0).active,[]);
});

test('un singur X lângă un V sau brațe coborâte, indiferent de sector și de scor',()=>{
  for (const kind of ['fist','close','normal']) for (const other of ['V','rest']) {
    for (const x of [left,right]) {
      const a=body(x,kind), b=body(w-x,other), detector=new Detector(), events=[];
      const raw=x===left ? [a,b] : [b,a];
      for (let i=0;i<18;i++) {
        const result=detector.observe(input(...raw),i/10);
        assert.equal(result.visible,2);
        assert.deepEqual(result.active.map(p=>p.points),[points(a)]);
        events.push(...result.events);
      }
      assert.deepEqual(events.map(e=>e.time),[1.2]);
    }
  }
});

test('vectorii verificați aparțin doar posturii din cadrul original',()=>{
  const a=body(left), b=body(right), frame=input(a,b);
  const {vector}=fistAxis([a],w,h);
  assert.throws(()=>frame.reverse(),TypeError);
  assert.throws(()=>{frame[1].arms[0][0]=42;},TypeError);
  for (const copy of [frame.slice(),structuredClone(frame),frame.map(p=>({...p,vector,candidate:true,fistVector:vector}))]) {
    assert.deepEqual(new Detector().observe(copy,0).active,[]);
  }
  const conflict=body(left,'normal');
  for (const i of [17,19]) conflict[i]={...conflict[16]};
  const weak=body(left);
  weak[15].visibility=.079;
  for (const bad of [conflict,weak]) {
    assert.deepEqual(new Detector().observe(input(bad,b),0).active.map(p=>p.points),[points(b)]);
  }
});

test('o a doua persoană intră, lipsește temporar și revine fără să primească timpul vecinului',()=>{
  const detector=new Detector(), events=[];
  for (let i=0;i<=24;i++) {
    const a=body(left,['normal','close','fist'][i%3]), b=body(right);
    const present=i>=4 && i!==10;
    const result=detector.observe(present ? input(a,b) : input(a),i/10);
    assert.equal(result.active.length,present ? 2 : 1);
    assert.equal(Math.round(result.active[0].held*1000),i*100);
    if (present) assert.equal(Math.round(result.active[1].held*1000),(i<10 ? i-4 : i-6)*100);
    events.push(...result.events.map(e=>[e.time,e.points[0][0]<w/2 ? left : right]));
  }
  assert.deepEqual(events,[[1.2,left],[1.8,right]]);
});

test('o încheietură respinsă întrerupe doar cronometrul persoanei care a coborât brațul',()=>{
  for (const x of [left,right]) {
    const detector=new Detector(), events=[];
    for (let i=0;i<=24;i++) {
      const raw=[body(left),body(right)], side=x===left ? 0 : 1;
      if (i===9) raw[side][15]={...raw[side][15],y:.9,visibility:.99};
      const result=detector.observe(input(...raw),i/10);
      if (i===10) assert.equal(result.active[side].held,0);
      events.push(...result.events.map(e=>[e.time,e.points[0][0]<w/2 ? left : right]));
    }
    assert.deepEqual(events,[[1.2,w-x],[2.2,x]]);
  }
});

test('revendicarea unei încheieturi slabe întrerupe X-ul și nu menține o semnalare veche',()=>{
  for (const [start,end,kind] of [[9,10,'fist'],[15,35,'normal']]) {
    const a=body(left,kind), b=body(right), claim=body(right);
    claim[15]={...a[16],visibility:.1};
    const detector=new Detector();
    for (let i=0;i<start;i++) detector.observe(input(a,b),i/10);
    for (let i=start;i<end;i++) assert.deepEqual(detector.observe(input(a,claim),i/10).active,[]);
    assert.equal(detector.observe(input(a,b),end/10).active[0].held,0);
    const events=[];
    for (let i=end+1;i<=end+14;i++) events.push(...detector.observe(input(a,b),i/10).events);
    assert.deepEqual(events.filter(e=>e.points[0][0]<w/2).map(e=>e.time),[(end+12)/10]);
  }
});

test('un vecin incomplet la distanță nu întrerupe X-ul și nu primește el însuși timp',()=>{
  const detector=new Detector(), a=body(right,'close'), b=body(left,'normal'), events=[];
  b[13]=null;
  for (let i=0;i<18;i++) {
    const result=detector.observe(i%2 ? input(b,a) : input(a),i/10);
    assert.deepEqual(result.active.map(p=>p.points),[points(a)]);
    events.push(...result.events);
  }
  assert.deepEqual(events.map(e=>e.time),[1.2]);
});

test('alternarea persoanei vizibile nu combină duratele, iar o pauză lungă le șterge',()=>{
  const detector=new Detector(), a=body(left), b=body(right);
  for (let i=0;i<20;i++) {
    const result=detector.observe(input(i%2 ? b : a),i/10);
    assert.equal(result.active[0].held,0);
    assert.deepEqual(result.events,[]);
  }
  for (let i=20;i<=27;i++) assert.deepEqual(detector.observe(input(a,b),i/10).events,[]);
  assert.deepEqual(detector.observe(input(),2.8).active,[]);
  assert.deepEqual(detector.observe(input(a,b),3.2).active.map(p=>p.held),[0,0]);
});

test('două persoane au nevoie fiecare de șase observații distincte, chiar după 1,2 s',()=>{
  const detector=new Detector(), raw=[body(left),body(right,'close')];
  const group=fromLandmarks(raw,w,h);
  assert.equal(foregroundPoses(group,raw,w,h),group);
  assert.deepEqual(new Detector().observe(group,0).active,[]);
  detector.observe(input(),-.3);
  for (const time of [0,.3,.6,.9,1.2,1.2]) {
    const result=detector.observe(input(...raw),time);
    assert.deepEqual(result.active.map(p=>p.held),[time,time]);
    assert.deepEqual(result.events,[]);
  }
  assert.deepEqual(detector.observe(input(...raw),1.5).events.map(e=>e.time),[1.5,1.5]);
});
