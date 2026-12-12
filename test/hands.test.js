import test from 'node:test';
import assert from 'node:assert/strict';
import {armChains, handViews, drawTracking, HandOverlay} from '../hands.js';

const monitor = {width:960,height:540};
const joint = (x,y) => ({x,y,visibility:.95,presence:.95});
const arm = {11:joint(.3,.6),13:joint(.2,.45),15:joint(.25,.25)};
const points = Array.from({length:21},(_,i) => ({x:.25+(i%5)*.02,y:.25-Math.floor(i/5)*.05}));
const result = {landmarks:[points],gestures:[[{categoryName:'Closed_Fist',score:.9}]]};

test('one visible arm is enough, with no face or X, but all its joints must belong to one credible pose', () => {
  const expected = [[arm[11],arm[13],arm[15]]];
  assert.deepEqual(armChains([arm],monitor),expected);
  assert.deepEqual(armChains([{11:arm[11],13:arm[13]},{15:arm[15]}],monitor),[]);
  assert.deepEqual(armChains([arm,{16:joint(.251,.25)}],monitor),[]);
  for (const change of [{presence:.4},{visibility:.1},{x:NaN},{y:1.2}]) {
    assert.deepEqual(armChains([{...arm,13:{...arm[13],...change}}],monitor),[]);
  }
  assert.deepEqual(armChains([{...arm,12:joint(.31,.6)}],monitor),[]);
});

test('categories follow the hand index, not a pose, with at most two hands and a neutral fallback', () => {
  const second = points.map(p => ({...p,x:p.x+.5}));
  const hands = handViews({landmarks:[points,second,points],gestures:[
    ...result.gestures,[{categoryName:'Open_Palm',score:.8}]]});
  assert.deepEqual(hands,[{points,label:'Pumn'},{points:second,label:'Palmă deschisă'}]);
  for (const gestures of [[],[[{categoryName:'Closed_Fist',score:.3}]],[[{categoryName:'Victory',score:.95}]]]) {
    assert.equal(handViews({...result,gestures})[0].label,'Mână');
  }
  assert.deepEqual(handViews({landmarks:[points.slice(1),[...points.slice(1),{x:NaN,y:0}]]}),[]);
});

function layer() {
  const ctx = {
    canvas:{...monitor,getContext:() => ctx},
    clearRect() { this.dots = []; this.labels = []; this.lines = []; },
    arc(x,y) { this.dots.push([x,y]); }, lineTo(x,y) { this.lines.push([x,y]); },
    measureText() { return {width:60}; }, fillText(...args) { this.labels.push(args); },
    beginPath(){}, moveTo(){}, stroke(){}, fill(){}, save(){}, restore(){}, roundRect(){},
  };
  return ctx;
}

test('all fingers project to the monitor in landscape and portrait without joining a body to a hand', () => {
  const ctx = layer();
  for (const [width,height] of [[1920,1080],[540,960]]) {
    Object.assign(ctx.canvas,{width,height});
    drawTracking(ctx,armChains([arm],monitor),handViews(result));
    assert.equal(ctx.dots.length,24);
    assert.equal(ctx.lines.length,23);
    assert.deepEqual(ctx.dots.slice(3),points.map(p => [p.x*width,p.y*height]));
    assert.equal(ctx.labels[0][0],'Pumn');
    drawTracking(ctx,[],[]);
    assert.deepEqual(ctx.dots,[]);
    assert.deepEqual(ctx.labels,[]);
  }
});

function fixture(t) {
  const ctx = layer(), status = {}, workers = [];
  const overlay = new HandOverlay(ctx.canvas,status,() => {
    const worker = {
      sent:[], postMessage(frame,transfer) { this.sent.push(structuredClone(frame,{transfer})); },
      send(data) { this.onmessage({data}); }, terminate() { this.closed = true; },
    };
    workers.push(worker);
    return worker;
  });
  t.after(() => overlay.setState('stopped'));
  const original = Uint8ClampedArray.of(7,8,9,255);
  const raw = {canvas:{width:1,height:1},getImageData:() => ({data:original.slice()})};
  overlay.setState('live');
  return {ctx,status,overlay,workers,raw,original};
}

test('secondary review accepts only the callback and pixels for its own fresh sample', t=>{
  const {overlay,workers,raw}=fixture(t), worker=workers[0], calls=[];
  let time=12;
  t.mock.method(performance,'now',()=>time);
  worker.send({ready:true});
  const sample=()=>overlay.sample(raw,data=>calls.push(data.time));
  sample();
  worker.send({...result,time:11});
  time=80;
  sample();
  worker.send({...result,time:80});
  time=95;
  sample();
  overlay.clear();
  worker.send({...result,time:95});
  time=120;
  sample();
  time=305;
  worker.send({...result,time:120});
  assert.deepEqual(calls,[80]);
});

test('an exact two-hand frame still reviews at 200 ms but never paints stale fingers',t=>{
  const {ctx,overlay,workers,raw}=fixture(t), worker=workers[0], calls=[];
  let time=10;
  t.mock.method(performance,'now',()=>time);
  worker.send({ready:true});
  for (const delay of [200,451]) {
    const stamp=time;
    overlay.sample(raw,data=>calls.push(data.time));
    time+=delay;
    worker.send({time:stamp,landmarks:[points,points],gestures:[],pixels:new Uint8ClampedArray(4),width:1});
    assert.equal(ctx.dots.length,0);
  }
  assert.deepEqual(calls,[10]);
});

test('only one copy in flight, clear immediately on loss, ignore responses from before a zoom or source switch', t => {
  const {ctx,status,overlay,workers,raw,original} = fixture(t);
  const first = workers[0];
  first.send({ready:true});
  overlay.sample(raw);
  overlay.sample(raw);
  assert.equal(first.sent.length,1);
  assert.deepEqual(first.sent[0].pixels,original);
  assert.equal(original.byteLength,4);
  first.send(result);
  assert.equal(ctx.dots.length,21);
  assert.equal(status.textContent,'Pumn');
  overlay.sample(raw);
  first.send({landmarks:[],gestures:[]});
  assert.equal(ctx.dots.length,0);
  assert.doesNotMatch(status.textContent,/Pumn/);
  overlay.sample(raw);
  overlay.clear();
  first.send(result);
  assert.equal(ctx.dots.length,0);
  overlay.sample(raw);
  overlay.setState('ready');
  overlay.setState('live');
  first.send(result);
  assert.ok(first.closed);
  assert.equal(ctx.dots.length,0);
});

test('original, toggle, pause, hardware zoom and stop hide and clear both layers of tracking', t => {
  const {ctx,overlay,workers,raw} = fixture(t);
  for (const state of ['original','paused','zoom','off','finished','stopped']) {
    overlay.setState('live');
    const worker = workers.at(-1);
    worker.send({ready:true});
    overlay.showPose([arm],monitor);
    overlay.sample(raw);
    worker.send(result);
    assert.equal(ctx.dots.length,24);
    overlay.sample(raw);
    overlay.setState(state);
    worker.send(result);
    assert.ok(ctx.canvas.hidden);
    assert.equal(ctx.dots.length,0);
    assert.equal(ctx.labels.length,0);
  }
});

test('a missing recognizer or worker leaves pose drawing active and does not request another frame', t => {
  const {ctx,overlay,workers,raw,status} = fixture(t);
  const worker = workers[0];
  worker.send({failed:true});
  overlay.sample(raw);
  overlay.showPose([arm],monitor);
  assert.equal(ctx.dots.length,3);
  assert.ok(worker.closed);
  assert.match(status.textContent,/Doar brațe/);
  assert.equal(worker.sent.length,0);
  const unsupported = new HandOverlay(ctx.canvas,status,() => { throw Error('Worker'); });
  unsupported.setState('live');
  unsupported.showPose([arm],monitor);
  assert.equal(ctx.dots.length,3);
});

test('a slow pose redraw drops fingers even before their expiry timer gets CPU time', t => {
  let time=50;
  t.mock.method(performance,'now',()=>time);
  const {ctx,overlay,workers,raw}=fixture(t);
  workers[0].send({ready:true});
  overlay.sample(raw);
  workers[0].send(result);
  assert.equal(ctx.dots.length,21);
  time+=205;
  overlay.showPose([arm],monitor);
  assert.equal(ctx.dots.length,3);
  assert.equal(ctx.labels.length,0);
});

test('a late result cannot revive fingers and a stalled worker cannot freeze the last hand on screen', t => {
  let time = 100;
  t.mock.method(performance,'now',() => time);
  t.mock.timers.enable({apis:['setTimeout']});
  const {ctx,overlay,workers,raw} = fixture(t);
  const worker = workers[0];
  worker.send({ready:true});
  overlay.showPose([arm],monitor);
  overlay.sample(raw);
  time += 200;
  worker.send(result);
  assert.equal(ctx.dots.length,3);
  overlay.sample(raw);
  worker.send(result);
  assert.equal(ctx.dots.length,24);
  overlay.sample(raw);
  t.mock.timers.tick(181);
  assert.equal(ctx.dots.length,3);
  assert.equal(ctx.labels.length,0);
  t.mock.timers.tick(3000);
  assert.ok(worker.closed);
  worker.send(result);
  assert.equal(ctx.dots.length,3);
});
