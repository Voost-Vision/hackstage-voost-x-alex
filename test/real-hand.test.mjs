import test from 'node:test';
import assert from 'node:assert/strict';
import {HandOverlay} from '../hands.js';

const monitor = {width:800, height:500};
const point = (x,y,visibility=.95) => ({x:x/800,y:y/500,visibility});
function body(x=250) {
  const pose = [];
  pose[11]=point(x+40,360);
  pose[12]=point(x+200,360);
  pose[13]=point(x,280);
  pose[15]=point(x,160);
  return pose;
}

// Coordinates in monitor pixels, relative to the root. The four finger
// bases are the same when the fingertips curl back into a fist.
function palm(x=250, closed=false) {
  const points = [[0,0],[-13,-7],[-23,-16],[-31,-25],[-37,-31]];
  for (const [u,v] of [[-15,-37],[-5,-42],[5,-40],[15,-34]]) {
    points.push([u,v],[u,v-14],[u,v+(closed ? -6 : -24)],[u,v+(closed ? 5 : -33)]);
  }
  return points.map(([u,v])=>point(x+u,160+v));
}

function live(t) {
  let time=10, stamp;
  t.mock.method(performance,'now',()=>time);
  const status={}, reviews=[];
  const ctx={
    canvas:{...monitor,getContext:()=>ctx},
    clearRect(){ this.dots=0; this.labels=[]; },
    arc(){ this.dots++; }, fillText(label){ this.labels.push(label); },
    measureText(){ return {width:70}; }, save(){}, restore(){}, beginPath(){},
    stroke(){}, fill(){}, moveTo(){}, lineTo(){}, roundRect(){},
  };
  const worker={
    postMessage(frame){ stamp=frame.time; }, terminate(){},
    send(data){ this.onmessage({data}); },
  };
  const overlay=new HandOverlay(ctx.canvas,status,()=>worker);
  overlay.setState('live');
  t.after(()=>overlay.setState('stopped'));
  worker.send({ready:true});
  const raw={canvas:monitor,getImageData:()=>({data:new Uint8ClampedArray(4)})};
  return {
    ctx,status,reviews,overlay,
    frame(poses,bodyVisible=true) {
      time+=10;
      overlay.sample(raw,data=>reviews.push(data));
      overlay.showPose(poses,monitor,bodyVisible);
    },
    reply(landmarks, names=['None'], extra={}) {
      const gestures=names.map(categoryName=>[{categoryName,score:.95}]);
      const data={time:stamp,landmarks,gestures,handedness:[],...extra};
      worker.send(data);
      return data;
    },
    wait(ms){ time+=ms; },
  };
}

test('o mână izolată de braț nu primește puncte sau etichetă, indiferent de schelet', t=>{
  const {frame,reply,ctx,status,reviews}=live(t);
  for (const visible of [true,false]) {
    frame([body()],visible);
    const data=reply([palm(650),palm(500,true)],['None','Closed_Fist']);
    assert.deepEqual(ctx.labels,[]);
    assert.equal(ctx.dots,visible ? 0 : 3);
    assert.equal(status.textContent,'Caut mâini…');
    assert.equal(reviews.at(-1),data);
    assert.equal(data.landmarks.length,2);
  }
  frame([]);
  reply([palm()],['Open_Palm']);
  assert.equal(ctx.dots,0);
});

test('forma palmei contează chiar când modelul este sigur și rădăcina atinge încheietura', t=>{
  const {frame,reply,ctx}=live(t);
  for (const edit of [
    p=>p.fill(p[0]),
    p=>p.forEach(q=>q.x=p[0].x),
    p=>p.forEach(q=>q.y=2*p[0].y-q.y),
    p=>{ [p[9],p[13]]=[p[13],p[9]]; },
    p=>{ p[5]=point(60,140); },
    p=>{ p[20]=point(720,440); },
    p=>{ delete p[17]; },
    p=>{ p[1].x=NaN; },
  ]) {
    const points=palm();
    edit(points);
    frame([body()]);
    reply([points],['Open_Palm']);
    assert.equal(ctx.dots,0,String(edit));
  }
});

test('pumnul, palma și o mână cu gest incert pot fi susținute de un singur antebraț', t=>{
  const {frame,reply,ctx}=live(t);
  for (const [gesture,label] of [['Closed_Fist','Pumn'],['Open_Palm','Palmă deschisă'],['None','Mână']]) {
    const pose=body();
    pose[15].visibility=.49;
    frame([pose]);
    reply([palm(254,gesture==='Closed_Fist')],[gesture]);
    assert.deepEqual(ctx.labels,[label]);
    assert.equal(ctx.dots,21);
  }
  const pose=body();
  delete pose[11];
  frame([pose]);
  reply([palm()],['Open_Palm']);
  assert.deepEqual(ctx.labels,['Palmă deschisă']);
  pose[15].visibility=.49;
  for (const categoryName of ['Right','Left']) {
    frame([pose]);
    reply([palm()],['Closed_Fist'],{handedness:[[{categoryName,score:.95}]]});
    assert.equal(ctx.dots,categoryName==='Left' ? 21 : 0);
  }
});

test('aceeași articulație nu poate confirma două mâini sau două corpuri', t=>{
  const {frame,reply,ctx}=live(t);
  const a=body();
  for (const poses of [
    [a,body(255)], [a,{16:point(253,161)}], [a,{14:a[13]}], [a,{12:a[11]}],
    [{...a,16:point(252,159),14:point(325,275)}],
    [{11:a[11],13:a[13]},{15:a[15]}],
  ]) {
    frame(poses);
    reply([palm()]);
    assert.deepEqual(ctx.labels,[]);
  }
  frame([a]);
  reply([palm(),palm(254,true)],['Open_Palm','Closed_Fist']);
  assert.deepEqual(ctx.labels,[]);
  frame([a,body(510)]);
  reply([palm(510,true),palm()],['Closed_Fist','Open_Palm']);
  assert.deepEqual(ctx.labels,['Pumn','Palmă deschisă']);
});

test('nu ajunge o încheietură izolată, foarte slabă sau cu antebraț neverosimil', t=>{
  const {frame,reply,ctx}=live(t);
  for (const patch of [
    {13:null}, {15:null}, {13:point(250,280,.03)}, {15:{...point(250,160),presence:.04}},
    {13:point(250,162)}, {13:point(560,410)}, {12:point(298,360)},
    {11:null,13:point(250,280,.4),15:point(250,160,.4)},
  ]) {
    frame([{...body(),...patch}]);
    reply([palm()],['Open_Palm']);
    assert.equal(ctx.dots,0,JSON.stringify(patch));
  }
});

test('răspunsul folosește doar prima postură, chiar când următoarea analiză reutilizează punctele', t=>{
  const {frame,reply,ctx}=live(t);
  const a=body();
  frame([a]);
  a[15].x=500/800;
  frame([body(500)]);
  reply([palm(500),palm(250,true)],['Open_Palm','Closed_Fist']);
  assert.deepEqual(ctx.labels,['Pumn']);
  frame([]);
  assert.deepEqual(ctx.labels,[]);
  frame([body()]);
  reply([palm()],['Open_Palm']);
  assert.deepEqual(ctx.labels,[]);
});

test('numai perechea brută poate fi reverificată după expirarea afișării', t=>{
  const {frame,reply,ctx,reviews,wait,overlay}=live(t);
  const pair=[palm(),palm(500,true)];
  const bodies=[body(),body(500)];
  const pixels=new Uint8ClampedArray(4);
  frame(bodies);
  wait(180);
  const delayed=reply(pair,[],{pixels,width:1});
  assert.equal(ctx.dots,0);
  assert.deepEqual(reviews,[delayed]);
  frame(bodies);
  wait(451);
  reply(pair,[],{pixels,width:1});
  frame(bodies);
  reply(pair,[],{time:-1});
  assert.equal(ctx.dots,0);
  frame(bodies);
  overlay.clear();
  reply(pair);
  assert.equal(ctx.dots,0);
  frame(bodies);
  overlay.setState('off');
  reply(pair);
  assert.equal(ctx.dots,0);
  assert.deepEqual(reviews,[delayed]);
});
