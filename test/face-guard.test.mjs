import test from 'node:test';
import assert from 'node:assert/strict';
import {HandOverlay} from '../hands.js';
import {SkeletonOverlay} from '../skeleton.js';

const monitor = {width:800, height:500};
const point = (x,y,visibility=.97) => ({x:x/800, y:y/500, visibility});

function face() {
  const pose = [];
  pose[0]=point(400,165);
  pose[2]=point(380,145);
  pose[5]=point(420,145);
  return pose;
}

function surface() {
  const ctx = {
    canvas:{...monitor,getContext:()=>ctx},
    clearRect() { this.dots=[]; this.lines=[]; this.labels=[]; },
    arc(x,y,r) { if (r<5) this.dots.push([x,y]); },
    moveTo(x,y) { this.pen=[x,y]; },
    lineTo(x,y) { this.lines.push([...this.pen,x,y]); },
    fillText(label) { this.labels.push(label); },
    measureText() { return {width:60}; },
    save(){}, restore(){}, setLineDash(){}, rect(){}, clip(){}, roundRect(){},
    beginPath(){}, fill(){}, stroke(){},
  };
  return ctx;
}

function skeleton(poses) {
  const ctx=surface();
  const body=new SkeletonOverlay(ctx.canvas);
  body.draw(poses,monitor);
  const {dots,lines}=ctx;
  body.clear();
  return {dots,lines};
}

function hand(x,y,closed=false) {
  const points=[point(x,y),point(x-10,y-8),point(x-18,y-12),point(x-22,y-20),point(x-28,y-24)];
  for (const offset of [-12,-4,4,12]) {
    for (const dy of [32,40,closed?34:49,closed?27:57]) points.push(point(x+offset,y-dy));
  }
  return points;
}

function live(poses,points,categoryName,bodyVisible=true) {
  const ctx=surface(), status={};
  const worker={postMessage({time}) { this.time=time; }, terminate(){}};
  const overlay=new HandOverlay(ctx.canvas,status,()=>worker);
  overlay.setState('live');
  worker.onmessage({data:{ready:true}});
  let review;
  overlay.sample({canvas:monitor,getImageData:()=>({data:new Uint8ClampedArray(4)})},data=>review=data);
  overlay.showPose(poses,monitor,bodyVisible);
  const data={time:worker.time,landmarks:[points],gestures:[[{categoryName,score:.99}]],
    handedness:[[{categoryName:'Left',score:.99}]]};
  const original=structuredClone(data);
  worker.onmessage({data});
  const {dots,labels}=ctx;
  overlay.setState('stopped');
  assert.equal(review,data);
  assert.deepEqual(review,original);
  return {dots,labels};
}

test('o încheietură izolată la nas sau ochi dispare și când aparține altei posturi', () => {
  for (const index of [0,2,5]) {
    const pose=face(), fragment=[];
    fragment[16]=pose[index];
    for (const poses of [[pose,fragment],[fragment,pose],[Object.assign(pose.slice(),fragment)]]) {
      assert.deepEqual(skeleton(poses).dots,[]);
    }
  }
});

test('nici forma plauzibilă a mâinii, nici scorul mare nu confirmă un braț fals la nas', () => {
  for (const arm of [
    {11:point(320,300),12:point(480,300),13:point(380,260,.48)},
    {11:point(394,185),13:point(400,200)},
    {11:point(300,300),12:point(315,300),13:point(360,250)},
    {13:point(400,202)},
  ]) {
    const pose=Object.assign(face(),arm,{15:point(400,165)});
    for (const visible of [true,false]) {
      const {dots,labels}=live([pose],hand(400,165),'Open_Palm',visible);
      assert.deepEqual(labels,[]);
      assert.ok(!dots.some(([x,y])=>x===400 && y===165));
    }
    assert.ok(!skeleton([pose]).dots.some(([x,y])=>x===400 && y===165));
  }
});

test('fragmentele comprimate pe fața vecină nu lasă nici umăr, nici cot pe ochi', () => {
  const pose=face(), fragment=[];
  fragment[11]=pose[2];
  fragment[13]=pose[5];
  fragment[15]=pose[0];
  for (const poses of [[fragment,pose],[pose,fragment]]) {
    assert.deepEqual(skeleton(poses).dots,[]);
    assert.deepEqual(live(poses,hand(400,165,true),'Closed_Fist',false),{dots:[],labels:[]});
  }
});

test('eticheta Mână cere un antebraț clar și când numai baza degetelor acoperă fața', () => {
  const pose=face(), arm=[];
  arm[11]=point(305,355);
  arm[13]=point(365,315,.55);
  arm[15]=point(400,206);
  const points=hand(400,206);
  assert.deepEqual(live([arm,pose],points,'None').labels,[]);
  arm[13]=point(365,315);
  assert.deepEqual(live([arm,pose],points,'None').labels,['Mână']);
});

test('antebrațul clar susține palma peste ochi și pumnul, inclusiv fără umărul în cadru', () => {
  for (const crop of [false,true]) {
    const pose=face();
    if (!crop) {
      pose[11]=point(300,325);
      pose[12]=point(500,325);
    }
    pose[13]=point(345,270);
    pose[15]=point(400,165);
    assert.deepEqual(skeleton([pose]).lines.at(-1),[345,270,400,165]);
    for (const [gesture,label] of [['Open_Palm','Palmă deschisă'],['Closed_Fist','Pumn'],['None','Mână']]) {
      const {labels,dots}=live([pose],hand(400,165,gesture==='Closed_Fist'),gesture);
      assert.deepEqual(labels,[label]);
      assert.equal(dots.length,21);
    }
  }
});

test('ambele antebrațe din X ajung la ochi chiar dacă o altă postură are un punct pe nas', () => {
  const pose=face(), fragment=[];
  pose[11]=point(300,340);
  pose[12]=point(500,340);
  pose[13]=point(320,260);
  pose[14]=point(480,260);
  pose[15]=pose[5];
  pose[16]=pose[2];
  fragment[15]=pose[0];
  const {lines,dots}=skeleton([fragment,pose]);
  assert.deepEqual(lines.filter(line=>line[1]===260),[[320,260,420,145],[480,260,380,145]]);
  assert.equal(dots.length,6);
});

test('un nas singur sau o pereche incompatibilă nu stabilesc poziția feței', () => {
  const pose=face();
  pose[15]=pose[0];
  for (const eye of [undefined,point(420,145,.2),point(381,145)]) {
    pose[5]=eye;
    assert.deepEqual(skeleton([pose]).dots,[[400,165]]);
  }
});
