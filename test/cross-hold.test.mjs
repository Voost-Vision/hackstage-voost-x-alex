import test from 'node:test';
import assert from 'node:assert/strict';
import {CrossHold} from '../hand-evidence.js';

function frame(dx=0, s=100) {
  const point=(x,y)=>({x:200+dx+x*s, y:240+y*s});
  return {
    s, shoulders:[point(-.5,0),point(.5,0)],
    wrists:[point(.28,-1),point(-.28,-1)], cross:point(0,-.72)
  };
}

function gesture(hold,start,dx=0) {
  for (let i=0;i<6;i++) assert.equal(hold.observe(frame(dx),start+i/5),null);
  return hold.observe(frame(dx),start+1.2);
}

test('Un singur indiciu la 1,2 s, cu datele cadrului care confirmă X-ul',()=>{
  const hold=new CrossHold();
  for (const t of [0,.24,.48,.72,.96]) assert.equal(hold.observe(frame(),t),null);
  const now=Object.freeze({...frame(),label:'palmă'});
  assert.deepEqual(hold.observe(now,1.2),{...now,held:1.2,count:6});
  for (let i=7;i<=24;i++) {
    assert.equal(hold.observe({...frame(),label:i%2?'pumn':'palmă'},i*.2),null);
  }
  hold.reset();
  assert.deepEqual([hold.last,hold.held,hold.count],[null,0,0]);
});

test('Sunt necesare șase cadre distincte și durata minimă, inclusiv la 450 ms',()=>{
  const hold=new CrossHold();
  for (const t of [10,10.45,10.9,11.2,11.4,11.4,11.4]) {
    assert.equal(hold.observe(frame(),t),null);
  }
  assert.equal(hold.count,5);
  assert.equal(hold.observe(frame(),11.5).count,6);
  hold.reset();
  for (const t of [0,.2,.4,.6,.8,1,1.19999]) assert.equal(hold.observe(frame(),t),null);
  assert.equal(hold.observe(frame(),1.2).count,8);
});

test('Lipsa explicită suspendă timpul până la prima asociere, maximum 450 ms',()=>{
  const hold=new CrossHold();
  for (const t of [0,.2,.4,.6,.8,1]) assert.equal(hold.observe(frame(),t),null);
  for (const t of [1.1,1.3]) assert.equal(hold.observe(null,t),null);
  assert.equal(hold.observe(frame(),1.45),null);
  assert.equal(hold.count,7);
  assert.equal(hold.held,1);
  assert.equal(hold.observe(frame(),1.65).count,8);

  for (const gap of [[],[.9,1.1,1.24]]) {
    hold.reset();
    for (const t of [0,.2,.4,.6,.8]) hold.observe(frame(),t);
    for (const t of gap) hold.observe(null,t);
    assert.equal(hold.observe(frame(),1.25001),null);
    assert.deepEqual([hold.count,hold.held],[1,0]);
  }
});

test('La un ceas decalat durata raportată respectă pragul inclusiv cu rotunjiri binare',()=>{
  const hold=new CrossHold();
  const result=gesture(hold,10);
  assert.ok(result.held>=1.2);
  assert.equal(hold.held,result.held);
});

test('Întoarcerea în timp după un cadru lipsă pornește o măsurare distinctă',()=>{
  const hold=new CrossHold();
  assert.ok(gesture(hold,10));
  hold.observe(null,11.5);
  assert.equal(hold.observe(frame(),11.4),null);
  assert.deepEqual([hold.last.time,hold.held,hold.count],[11.4,0,1]);
  for (const t of [11.6,11.8,12,12.2,12.4]) assert.equal(hold.observe(frame(),t),null);
  assert.equal(hold.observe(frame(),12.6).count,7);
  assert.equal(hold.observe(frame(),NaN),null);
  assert.deepEqual([hold.last,hold.held,hold.count],[null,0,0]);
});

test('O poziție invalidă nu contribuie și nu face legătura între două secvențe',()=>{
  const hold=new CrossHold(), e=frame();
  for (const partial of [
    {s:0},{s:NaN},{s:Infinity},{shoulders:[e.shoulders[0],null]},
    {wrists:[e.wrists[0]]},{wrists:[e.wrists[0],{x:0,y:NaN}]},
    {wrists:undefined,points:[null,null,e.wrists[0],null]}
  ]) {
    hold.reset();
    for (let i=0;i<6;i++) hold.observe(e,i/5);
    assert.equal(hold.observe({...e,...partial},1.2),null);
    assert.equal(hold.observe(e,1.3),null);
    assert.deepEqual([hold.held,hold.count],[0,1]);
  }
});

test('Un cadru străin nu dublează indiciul, iar alt corp își poate confirma propriul X',()=>{
  const hold=new CrossHold();
  assert.ok(gesture(hold,0));
  assert.equal(hold.observe(frame(130),1.4),null);
  assert.equal(gesture(hold,1.6),null);
  assert.equal(gesture(hold,3,130).count,7);
});

test('Doar repausul observat rearmează același gest după confirmare',()=>{
  const hold=new CrossHold();
  assert.ok(gesture(hold,0));
  hold.observe(null,1.3);
  hold.observe(null,2.5);
  assert.equal(gesture(hold,2.6),null);
  for (let i=0;i<7;i++) hold.observe(null,4+i/5,true);
  assert.equal(gesture(hold,5.4),null);
  for (const t of [6.8,7.2,7.6]) hold.observe(null,t);
  assert.equal(gesture(hold,7.7),null);
  for (const t of [9,9.4,9.85]) hold.observe(null,t);
  assert.equal(gesture(hold,10).count,7);
});

test('Un conflict anulează măsurarea inclusiv dacă sosește pentru același cadru',()=>{
  for (const [e,t] of [[frame(50),1.2],[null,1.1],[frame(),1]]) {
    const hold=new CrossHold();
    for (let i=0;i<=5;i++) hold.observe(frame(),i/5);
    assert.equal(hold.observe(e,t,true),null);
    assert.deepEqual([hold.last,hold.held,hold.count],[null,0,0]);
    assert.equal(hold.observe(frame(),t),null);
    assert.equal(hold.count,0);
    for (let i=1;i<=6;i++) assert.equal(hold.observe(frame(),t+i/5),null);
    assert.equal(hold.observe(frame(),t+1.4).count,7);
  }
});

test('Poziția se poate schimba treptat și coatele pot dispărea',()=>{
  const hold=new CrossHold();
  for (let i=0;i<=6;i++) {
    const {wrists,...body}=frame(i*6,100+i*2);
    wrists[1].y+=i*3;
    const evidence=i%2 ? {...body,wrists} :
      {...body,cross:undefined,points:[i===0?{x:151,y:210}:null,null,...wrists]};
    const hint=hold.observe(evidence,i/5);
    if (i<6) assert.equal(hint,null);
    else assert.deepEqual(hint,{...evidence,held:1.2,count:7});
    assert.deepEqual(hold.last.wrists,wrists);
  }
});

test('Schimbarea între ele a două încheieturi apropiate întrerupe gestul',()=>{
  const hold=new CrossHold();
  const e=frame();
  e.wrists=[{x:211,y:145},{x:189,y:145}];
  for (let i=0;i<16;i++) {
    e.wrists.reverse();
    assert.equal(hold.observe(e,i/5),null);
  }
});

test('Alternarea umerilor, scării sau a unei singure încheieturi nu compune un X menținut',()=>{
  const base=frame();
  const alternatives=[
    frame(45), frame(0,145),
    {...base,shoulders:frame(32).shoulders},
    {...base,shoulders:[...base.shoulders].reverse()},
    {...base,wrists:[...base.wrists].reverse()},
    {...base,wrists:frame(34).wrists},
    {...base,wrists:[frame(42).wrists[0],base.wrists[1]]},
    {...base,wrists:[base.wrists[0],frame(-42).wrists[1]]},
    {...base,cross:{x:200,y:90}}
  ];
  for (const other of alternatives) {
    const hold=new CrossHold();
    for (let i=0;i<20;i++) assert.equal(hold.observe(i%2?other:base,i*.2),null);
    assert.deepEqual([hold.count,hold.held],[1,0]);
  }
});
