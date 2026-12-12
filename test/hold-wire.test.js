import test from 'node:test';
import assert from 'node:assert/strict';
import {CrossReview,ReviewEpisodes} from '../cross-review.js';

const monitor={width:800,height:500}, quiet={events:[],active:[]};
const point=(x,y)=>({x:x/monitor.width,y:y/monitor.height,visibility:1});

// Unmirrored crop. Only shoulders and worker hands are visible at first.
function sample(x=240,fist=false) {
  const shoulders=[[x+80,300],[x-80,300]], wrists=[[x-48,140],[x+48,140]];
  const pose=[];
  for (const i of [0,1]) pose[11+i]=point(...shoulders[i]);
  const hands=wrists.map(([wx,wy],i)=>{
    const side=i ? 1 : -1;
    const landmarks=[point(wx,wy)];
    for (let finger=-2;finger<=2;finger++) for (let joint=0;joint<4;joint++) {
      const reach=24+joint*(fist ? -5 : 6);
      landmarks.push(point(wx+side*(reach+finger*2),wy-reach+finger*2));
    }
    return {handedness:i ? 'Right' : 'Left',landmarks,score:.97};
  });
  return {pose,hands,shoulders,wrists};
}

test('doar în prim-plan, după șase observații distincte și 1,2 s proprii',()=>{
  const {pose,hands,shoulders,wrists}=sample();
  const review=new CrossReview();
  const read=(time,foreground)=>review.observe([pose],hands,800,500,time,false,foreground);
  for (let i=0;i<20;i++) assert.equal(read(i/10),null);
  for (const t of [2,2.4,2.8,3.2,3.3,3.3,2.9]) assert.equal(read(t,true),null);
  const hit=read(3.4,true);
  assert.equal(hit?.fromHandsOnly,true);
  assert.equal(hit.ambiguous,true);
  assert.ok(Math.abs(hit.held-1.4)<1e-9);
  assert.deepEqual(review.activePoints,{shoulders,wrists});
});

function arms({pose,shoulders,wrists}) {
  pose[0]=point(shoulders[0][0]-80,190);
  for (const i of [0,1]) {
    pose[13+i]=point(shoulders[i][0],268);
    pose[15+i]=point(...wrists[i]);
  }
  return [13,14,15,16].map(i=>[pose[i].x*800,pose[i].y*500]);
}

test('indiciul fără coate păstrează episodul până la semnalarea aceleiași persoane',()=>{
  const a=sample(), b=sample(560), gate=new ReviewEpisodes(), removed=[];
  const review=new CrossReview();
  let shown=0;
  for (let ms=0;ms<=3600;ms+=100) {
    const frame=gate.frame(ms,[a.pose],monitor,quiet);
    const hit=review.observe([a.pose],a.hands,800,500,ms/1000,false,true);
    const hint=frame.review(review.activePoints,!!hit);
    if (hint) {
      assert.equal(ms,1200);
      shown++;
      hint.card={remove(){removed.push('A')}};
    }
  }
  assert.equal(shown,1);
  const aPoints=arms(a), bPoints=arms(b);
  const together=gate.frame(3700,[b.pose,a.pose],monitor,quiet);
  assert.equal(together.review(aPoints,true),false);
  const neighbor=together.review(bPoints,true);
  neighbor.card={remove(){removed.push('B')}};
  const frame=gate.frame(3800,[a.pose,b.pose],monitor,{events:[{points:aPoints}],active:[]});
  assert.equal(frame.events.length,1);
  assert.deepEqual(removed,['A']);
  assert.equal(frame.review({shoulders:a.shoulders,wrists:a.wrists},true),false);
});

test('un răspuns întârziat rămâne la cadrul său, chiar dacă workerul sare repausul',()=>{
  const a=sample(), rest=sample(), after=sample(), gate=new ReviewEpisodes(), shown=[];
  arms(after);
  rest.wrists=[[320,420],[160,420]];
  arms(rest);
  const review=new CrossReview();
  let pending;
  for (let ms=0;ms<=6200;ms+=50) {
    if (pending?.due===ms) pending.reply();
    const resting=ms>=2450 && ms<=3300;
    const poses=[resting ? rest.pose : ms<2450 ? a.pose : after.pose];
    const frame=gate.frame(ms,poses,monitor,quiet);
    if (!resting && (ms<2450 ? ms : ms-3350)%400===0) {
      pending={due:ms+400,reply(){
        const hit=review.observe(poses,a.hands,800,500,ms/1000,false,true);
        if (frame.review(review.activePoints,!!hit)) shown.push(ms);
      }};
    }
  }
  assert.deepEqual(shown,[2000,5350]);
});

test('pauza nu adună timp, iar un conflict, primary sau alt corp reiau măsurarea',()=>{
  const a=sample(), b=sample(560);
  for (const [gap,expected] of [
    ['pause',1400],['conflict',1900],['primary',1900],['reset',1900],
    ['mode',1900],['neighbor',1800],
  ]) {
    const review=new CrossReview(), hits=[];
    for (let ms=0;ms<=2400;ms+=100) {
      const current=ms>=600 && gap==='neighbor' ? b : a;
      const change=ms===600 && gap;
      if (change==='reset') { review.reset(); continue; }
      const poses=change==='conflict' ? [a.pose,b.pose] : [current.pose];
      const hit=review.observe(poses,change==='pause' ? [] : current.hands,
        800,500,ms/1000,change==='primary',change!=='mode');
      if (hit) hits.push(ms);
    }
    assert.deepEqual(hits,[expected],gap);
  }
});

test('la confirmare simultană au prioritate brațele, iar schimbarea palmă–pumn nu dublează cardul',()=>{
  for (const start of [0,600]) {
    const palm=sample(), fist=sample(240,true), gate=new ReviewEpisodes();
    const review=new CrossReview(), shown=[];
    arms(palm);
    for (let ms=0;ms<=4400;ms+=100) {
      const {pose,hands}=ms>=start && ms<2600 ? palm : fist;
      const frame=gate.frame(ms,[pose],monitor,quiet);
      const hit=review.observe([pose],hands,800,500,ms/1000,false,true);
      if (frame.review(review.activePoints,!!hit)) {
        shown.push([ms,!!hit.fromHandsOnly]);
        if (!start) assert.deepEqual(review.activePoints,hit.points);
      }
    }
    assert.deepEqual(shown,[[1200,start!==0]]);
  }
});

test('un răspuns întârziat nu poate readuce indiciul după confirmarea automată',()=>{
  const a=sample(), b=sample(560), gate=new ReviewEpisodes(), review=new CrossReview();
  let pending;
  for (let ms=0;ms<=1200;ms+=200) {
    const frame=gate.frame(ms,[a.pose],monitor,quiet);
    if (ms===1200) pending=frame;
    else {
      const hit=review.observe([a.pose],a.hands,800,500,ms/1000,false,true);
      frame.review(review.activePoints,!!hit);
    }
  }
  const confirmed=sample(), points=arms(confirmed);
  const frame=gate.frame(1400,[b.pose,confirmed.pose],monitor,{events:[{points}],active:[]});
  assert.equal(frame.events.length,1);
  const hit=review.observe([a.pose],a.hands,800,500,1.2,false,true);
  assert.ok(hit?.fromHandsOnly);
  assert.equal(pending.review(review.activePoints,true),false);
  const neighbor={shoulders:b.shoulders,wrists:b.wrists};
  assert.equal(pending.review(neighbor,true),false);
  assert.ok(frame.review(neighbor,true));
});

test('un indiciu fără coate rămâne asociat și la limita de întârziere de 450 ms',()=>{
  const a=sample(), review=new CrossReview(), gate=new ReviewEpisodes();
  let pending, shown=0, removed=0;
  for (let ms=0;ms<=4500;ms+=25) {
    if (ms%450===0) pending?.();
    const frame=gate.frame(ms,[a.pose],monitor,quiet);
    if (ms%450===0) pending=()=>{
      const hit=review.observe([a.pose],a.hands,800,500,ms/1000,false,true);
      const episode=frame.review(review.activePoints,!!hit);
      if (episode) {
        shown++;
        episode.card={remove(){removed++}};
      }
    };
  }
  const confirmed=sample(), points=arms(confirmed);
  gate.frame(4525,[confirmed.pose],monitor,{events:[{points}],active:[]});
  assert.equal(shown,1);
  assert.equal(removed,1);
});
