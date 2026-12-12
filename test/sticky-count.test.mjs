import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector,fromLandmarks,pairPoses} from '../detector.js';

function sticky() {
  const detector=new Detector();
  detector.sticky=true;
  return detector;
}

// Synthetic monitor coordinates. Change only the wrist lift to cross the
// score threshold, or only the spread to narrow the intersection.
function body(x=256,lift=48,spread=12) {
  const p=[];
  const joints=[[-50,300],[50,300],[-36,210],[36,210],[spread,210-lift],[-spread,210-lift]];
  joints.forEach(([dx,y],i)=>{ p[11+i]={x:(x+dx)/1024,y:y/512,visibility:1}; });
  return p;
}
const frame=(...poses)=>fromLandmarks(poses,1024,512);
const strong=frame(body()), weak=frame(body(256,36)), narrow=frame(body(256,48,9));

function start(d) {
  let result;
  for (let i=0;i<=8;i++) result=d.observe(strong,i/10);
  assert.equal(result.active[0].held,.8);
  return result.active[0];
}

test('o oscilație de scor sau de geometrie păstrează ultimul X fără timp suplimentar',()=>{
  for (const gap of [weak,narrow,[]]) {
    const d=sticky(), last=start(d);
    for (const time of [.9,.9,1]) {
      const r=d.observe(gap,time);
      assert.deepEqual(r.active,[{...last,paused:true}]);
      assert.equal(r.visible,gap.length);
      assert.equal(r.event,false);
      assert.deepEqual(r.events,[]);
    }
    assert.deepEqual(d.observe(strong,1.1).active,[last]);
    const events=[];
    for (let i=12;i<=28;i++) events.push(...d.observe(strong,i/10).events);
    assert.deepEqual(events.map(e=>e.time),[1.5]);
  }
});

test('450 ms de la ultimul X valid inclusiv, chiar dacă tipul pauzei se schimbă',()=>{
  const partial=body();
  partial[13]=null;
  for (const [time,held] of [[1.25,.8],[1.251,0]]) {
    const d=sticky(), last=start(d);
    for (const [i,gap] of [weak,[],frame(partial),narrow].entries()) {
      assert.deepEqual(d.observe(gap,(9+i)/10).active,[{...last,paused:true}]);
    }
    assert.equal(d.observe(strong,time).active[0].held,held);
  }
  const d=sticky(), last=start(d);
  assert.deepEqual(d.observe(weak,1.25).active,[{...last,paused:true}]);
  assert.deepEqual(d.observe(weak,1.251).active,[]);
  assert.equal(d.observe(strong,1.3).active[0].held,0);
});

test('un X complet și continuu păstrează asocierea de bază când se mișcă brațele și umerii',()=>{
  const d=sticky(), ordinary=new Detector(), events=[];
  for (let i=0;i<=18;i++) {
    const raw=body(i%2 ? 274 : 256);
    if (i%2) raw[13].y=raw[14].y=246/512;
    const poses=frame(raw), r=d.observe(poses,i/10);
    assert.deepEqual(r,ordinary.observe(poses,i/10));
    assert.equal(Math.round(r.active[0].held*10),i);
    events.push(...r.events.map(e=>e.time));
  }
  assert.deepEqual(events,[1.2]);
});

test('după un singur cadru X nu apare o pauză cu progres zero',()=>{
  for (const gap of [weak,narrow,[]]) {
    const d=sticky();
    assert.equal(d.observe(strong,0).active[0].held,0);
    for (const time of [.1,.1,.2]) {
      const r=d.observe(gap,time);
      assert.deepEqual(r.active,[]);
      assert.deepEqual(r.events,[]);
    }
    assert.equal(d.observe(strong,.3).active[0].held,0);
  }
});

test('fără transfer la un salt, la schimbarea brațelor ori la deplasări cumulate în pauză',()=>{
  const changed=body();
  changed[13].y=changed[14].y=246/512;
  for (const seq of [[frame(body(362))],[[],frame(changed)],[weak,frame(changed)],[[],frame(body(271))],
    [frame(body(263,36)),frame(body(270,36)),frame(body(277))]]) {
    const d=sticky();
    start(d);
    let r;
    for (const [i,p] of seq.entries()) r=d.observe(p,(9+i)/10);
    assert.deepEqual(r.active.map(a=>a.held),[0]);
    assert.deepEqual(r.events,[]);
    assert.deepEqual(d.observe([],1.15).active,[]);
    assert.equal(d.observe(strong,1.2).active[0].held,0);
  }
});

test('revenirea verifică poziția cotului față de umeri, chiar dacă fiecare reper rămâne aproape',()=>{
  // The elbow moves 12 px left while the shoulders move 7 px right.
  // In body coordinates that is a 19 px change across a 100 px span.
  const shifted=body(263);
  shifted[13].x=208/1024;
  for (const gap of [null,[],weak]) {
    const d=sticky();
    start(d);
    if (gap) assert.equal(d.observe(gap,.9).active[0].paused,true);
    const resumed=d.observe(frame(shifted),1);
    assert.equal(resumed.active[0].held,0);
    assert.deepEqual(resumed.events,[]);
  }
});

test('nici după un singur cadru cu gest întrerupt nu se adună două X-uri scurte',()=>{
  const clap=body(256,48,3), open=body(256,48,-2), reversed=body();
  clap[13]=null;
  open[11]=open[12]=null;
  reversed[15]=null;
  reversed[23]={...reversed[12],y:.9};
  reversed[24]={...reversed[11],y:.9};
  for (const gap of [clap,open,reversed,body(256,48,-58)]) {
    const d=sticky(), events=[];
    start(d);
    assert.deepEqual(d.observe(frame(gap),.9).active,[]);
    for (let i=10;i<=22;i++) {
      const r=d.observe(strong,i/10);
      assert.equal(Math.round(r.active[0].held*10),i-10);
      events.push(...r.events.map(e=>e.time));
    }
    assert.deepEqual(events,[2.2]);
  }
});

test('un vecin deja urmărit nu poate revendica încheietura unui X absent',()=>{
  const d=sticky(), pair=frame(body(),body(390)), neighbour=body(390);
  for (let i=0;i<=8;i++) assert.equal(d.observe(pair,i/10).active.length,2);
  neighbour[16]=body()[15];
  assert.deepEqual(d.observe(frame(neighbour),.9).active,[]);
  assert.deepEqual(d.observe(pair,1).active.map(a=>a.held),[0,0]);
});

test('un braț coborât, un vecin care revendică brațul sau un trunchi inversat anulează X-ul',()=>{
  const lowered=body(), fragment=[], reversed=body(), jump=body(340);
  lowered[13]=null;
  lowered[15].y=.85;
  fragment[16]=body()[15];
  reversed[23]={...reversed[12],y:.9};
  reversed[24]={...reversed[11],y:.9};
  jump[16]=null;
  const contested=[body(),body(281)];
  for (const [label,gap] of Object.entries({
    lowered:frame(lowered), shared:frame(body(),fragment), reversed:frame(reversed), jump:frame(jump),
    duo:pairPoses(frame(...contested),contested,1024,512)
  })) {
    const d=sticky();
    start(d);
    assert.deepEqual(d.observe(gap,.9).active,[],label);
    assert.equal(d.observe(strong,1).active[0].held,0);
  }
});

test('V, aplauze, brațe jos și X la piept opresc progresul fără a începe un alt X',()=>{
  const chest=body(), rest=body();
  chest[13].y=chest[14].y=360/512;
  chest[15].y=chest[16].y=310/512;
  rest[13].y=rest[14].y=.76;
  rest[15].y=rest[16].y=.93;
  for (const raw of [body(256,48,-64),body(256,48,3),rest,chest]) {
    const d=sticky();
    start(d);
    for (let i=9;i<=24;i++) {
      const r=d.observe(frame(raw),i/10);
      assert.deepEqual(r.active,[]);
      assert.deepEqual(r.events,[]);
    }
    assert.equal(d.observe(strong,2.5).active[0].held,0);
  }
});

test('numai a șasea observație validă poate confirma 1,2 s, iar derularea șterge progresul',()=>{
  const d=sticky();
  d.observe([],-.3);
  for (const time of [0,.3,.6,.9,1.2,1.2]) {
    const r=d.observe(strong,time);
    assert.equal(r.active[0].held,time);
    assert.deepEqual(r.events,[]);
  }
  for (const time of [1.3,1.4,1.5]) {
    const r=d.observe(weak,time);
    assert.equal(r.active[0].held,1.2);
    assert.equal(r.active[0].sustained,false);
    assert.deepEqual(r.events,[]);
  }
  assert.deepEqual(d.observe(strong,1.6).events.map(e=>e.held),[1.2]);
  assert.deepEqual(d.observe(strong,1.6).events,[]);
  assert.equal(d.observe(weak,1.7).active[0].paused,true);
  assert.deepEqual(d.observe([],0).active,[]);
  assert.equal(d.observe(strong,.1).active[0].held,0);
});

test('un singur card la repere fluctuante, apoi un nou X numai după 850 ms de repaus',()=>{
  const missing=body(), veto=body();
  missing[16].visibility=.1;
  for (const i of [17,19,21]) veto[i]={...veto[16]};
  const gaps=[frame(missing),narrow,frame(veto),weak,[]];
  for (const ms of [849,850]) {
    const d=sticky(), events=[];
    for (let i=0;i<60;i++) {
      const paused=i%5===3;
      const r=d.observe(paused ? gaps[Math.floor(i/5)%gaps.length] : strong,i/10);
      assert.equal(r.active.length,1);
      assert.equal(!!r.active[0].paused,paused);
      events.push(...r.events.map(e=>e.time));
    }
    assert.deepEqual(events,[2]);
    const released=frame(body(256,48,-58));
    for (let i=60;i<=68;i++) d.observe(released,i/10);
    d.observe(released,6+ms/1000);
    for (let i=70;i<=86;i++) events.push(...d.observe(strong,i/10).events.map(e=>e.time));
    assert.deepEqual(events,ms===850 ? [2,8.2] : [2]);
  }
});

test('Duo și grup păstrează timpul fiecărui corp la schimbarea ordinii și la pierderea unei încheieturi',()=>{
  const duo=(...poses)=>pairPoses(frame(...poses),poses,1024,512);
  for (const [read,xs] of [[duo,[256,768]],[frame,[256,512,768]]]) {
    const d=sticky(), events=[];
    for (let i=0;i<32;i++) {
      const raw=xs.map(x=>body(x)), gap=i===7 || i===8;
      if (i===7) raw[0][15]=null;
      if (i===8) raw.shift();
      if (i%2) raw.reverse();
      const r=d.observe(read(...raw),i/10);
      assert.equal(r.active.length,xs.length);
      for (const x of xs) {
        const a=r.active.find(p=>p.points[0][0]===x-36);
        assert.equal(!!a.paused,gap && x===256);
        assert.equal(Math.round(a.held*10),x===256 && i>=7 ? Math.max(6,i-3) : i);
      }
      events.push(...r.events.map(e=>[e.time,e.points[0][0]+36]));
    }
    assert.deepEqual(events,[...xs.slice(1).map(x=>[1.2,x]),[1.5,256]]);
  }
});

test('în Duo o contradicție anulează numai progresul corpului afectat',()=>{
  const d=sticky(), events=[];
  for (let i=0;i<=24;i++) {
    const raw=[body(),body(768)];
    if (i===9) { raw[0][15].y=.9; raw[0][14]=null; }
    const r=d.observe(pairPoses(frame(...raw),raw,1024,512),i/10);
    if (i===9) assert.deepEqual(r.active.map(a=>a.points[0][0]),[732]);
    events.push(...r.events.map(e=>[e.time,e.points[0][0]+36]));
  }
  assert.deepEqual(events,[[1.2,768],[2.2,256]]);
});

test('în Duo, un X verificat la încheieturi rămâne în pauză când dispar reperele degetelor',()=>{
  function fist(x,tips) {
    const p=[];
    for (const sign of [1,-1]) {
      const side=sign===1 ? 0 : 1;
      const put=(i,dx,y)=>{p[i+side]={x:(x+sign*dx)/1024,y:y/512,visibility:.99};};
      put(11,-80,355);
      put(13,-67,315);
      put(15,3,219);
      if (tips) {
        put(17,23,194);
        put(19,30,192);
        put(21,28,199);
      }
    }
    return p;
  }
  const d=sticky(), events=[];
  for (let i=0;i<26;i++) {
    const raw=[fist(256,i!==8),fist(768,true)];
    const r=d.observe(pairPoses(frame(...raw),raw,1024,512),i/10);
    assert.equal(r.active.length,2);
    const left=r.active.find(p=>p.points[0][0]<512);
    assert.equal(!!left.paused,i===8);
    events.push(...r.events.map(e=>[e.time,e.points[0][0]]));
  }
  assert.deepEqual(events,[[1.2,701],[1.4,189]]);
});

test('reperele rămase trebuie să aparțină aceluiași corp și când lipsesc ambii umeri',()=>{
  const partial=body();
  partial[11]=partial[12]=null;
  const d=sticky(), last=start(d);
  assert.deepEqual(d.observe(frame(partial),.9).active,[{...last,paused:true}]);
  partial[15].y=.85;
  assert.deepEqual(d.observe(frame(partial),1).active,[]);
  assert.equal(d.observe(strong,1.1).active[0].held,0);
});

test('apariția unui vecin îndepărtat nu întrerupe o postură locală incompletă',()=>{
  const d=sticky(), last=start(d), partial=body();
  partial[16]=null;
  const r=d.observe(frame(partial,body(768)),.9);
  assert.ok(r.active.some(a=>a.held===0));
  assert.deepEqual(r.active.filter(a=>a.paused),[{...last,paused:true}]);
  assert.deepEqual(d.observe(frame(body(),body(768)),1).active.map(a=>Math.round(a.held*10)),[8,1]);
});

test('opțiunea este locală instanței și o pauză nu poate începe un X',()=>{
  const ordinary=new Detector();
  start(ordinary);
  assert.deepEqual(ordinary.observe(weak,.9).active,[]);
  assert.equal(ordinary.observe(strong,1).active[0].held,0);
  const d=sticky();
  for (let i=0;i<32;i++) {
    const r=d.observe(i%2 ? weak : narrow,i/10);
    assert.deepEqual(r.active,[]);
    assert.deepEqual(r.events,[]);
  }
  assert.equal(d.observe(strong,3.2).active[0].held,0);
});
