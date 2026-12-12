import {test} from 'node:test';
import assert from 'node:assert/strict';
import {duoAxis, Detector} from '../detector.js';
import {score} from '../geometry.js';
import {weights} from '../classifier.js';

// Synthetic coordinates in pixels. The shoulders slope away from the head.
const width=1000, height=800;
function frame(changes={}, transform=(x,y)=>[x,y]) {
  const joints={
    0:[572,310], 2:[554,293], 5:[590,293],
    11:[352,357], 12:[532,443],
    13:[377,391], 14:[730,382], 15:[644,234], 16:[484,222],
    ...changes,
  };
  const pose=Array(33).fill(null);
  for (const [i,joint] of Object.entries(joints)) {
    if (!joint) continue;
    const [x,y]=transform(...joint);
    const [, ,visibility=.95,presence=visibility]=joint;
    pose[i]={x:x/width,y:y/height,visibility,presence};
  }
  return [pose];
}
const detect=(landmarks,diag)=>duoAxis(landmarks,width,height,diag);

test('Duo measures the X at the face despite wide elbows and offset shoulders',()=>{
  const input=frame(), original=structuredClone(input);
  const result=detect(input);
  assert.ok(result);
  assert.deepEqual(input,original);
  const pixels=i=>[input[0][i].x*width,input[0][i].y*height];
  assert.deepEqual(result.pose.shoulders,[11,12].map(pixels));
  assert.deepEqual(result.pose.arms,[13,14,15,16].map(pixels));
  assert.equal(result.vector.length,11);
  assert.ok(score(result.vector,weights)>=.50);
  assert.ok(result.pose.cross[0]>550 && result.pose.cross[0]<580);
});
const fists={
  2:null,5:null,0:[579,302],
  13:[380,437],14:[742,425],15:[574,286],16:[560,286],
  17:[608,250],19:[622,254],21:[607,259],
  18:[520,248],20:[511,256],22:[526,258],
};
test('Duo uses the direction of both fists when the wrists finish together',()=>{
  const input=frame(fists);
  const result=detect(input);
  assert.ok(result);
  assert.ok(result.vector[0]>0 && result.vector[0]<.10);
  assert.deepEqual(result.pose.hands[0].tips.map(q=>q[0]),[608,622,607]);
  assert.equal(detect(frame({...fists,17:null,19:null})),null);
  assert.equal(detect(frame({...fists,18:[606,251],20:[612,253],22:[605,249]})),null);
});

test('Duo verifies both diagonals independently of the angle between arms',()=>{
  const phone={13:[388,299],14:[719,423],15:[641,299],16:[485,198]};
  assert.equal(detect(frame(phone)),null);
  const above={13:[403,292],14:[706,297],15:[658,115],16:[471,112]};
  const result=detect(frame(above));
  assert.ok(result && result.pose.crown[1]<293 && result.pose.cross[1]<result.pose.crown[1]);
});

const front={11:[472,400],12:[672,400],13:[470,370],14:[674,370],15:[634,218],16:[510,218]};
test('A measured frontal Duo X still needs six observations and 1.2 seconds',()=>{
  const observe=(detector,time)=>detector.observe([detect(frame(front)).pose],time);
  // Prime the frame interval before the first measurement.
  const slow=new Detector();
  slow.observe([],-.30);
  for (const t of [0,.30,.60,.90,1.20]) assert.equal(observe(slow,t).event,false);
  assert.equal(observe(slow,1.50).event,true);
  const fast=new Detector();
  for (let i=0;i<12;i++) assert.equal(observe(fast,i/10).event,false);
  assert.equal(observe(fast,1.2).event,true);
  assert.equal(observe(fast,1.3).event,false);
});
test('Duo tolerates asymmetric elbows, mirroring, camera roll and a covered nose',()=>{
  const asymmetric={13:[372,427],14:[729,347],15:[658,213],16:[477,249]};
  for (const degrees of [-32,0,32]) for (const mirror of [-1,1]) {
    const a=degrees*Math.PI/180;
    const transform=(x,y)=>[
      500+mirror*((x-500)*Math.cos(a)-(y-400)*Math.sin(a)),
      400+(x-500)*Math.sin(a)+(y-400)*Math.cos(a),
    ];
    for (const shape of [asymmetric,{0:null},fists]) {
      assert.ok(detect(frame(shape,transform)),JSON.stringify({degrees,mirror,shape}));
    }
  }
});

test('Duo uses the trained decision at 0.50, even below the usual 0.65',()=>{
  const result=detect(frame({...fists,0:[596,302]}));
  assert.ok(result);
  const confidence=score(result.vector,weights);
  assert.ok(confidence>=.50 && confidence<.65);
  assert.equal(detect(frame({...fists,0:[597,302]})),null);
});

test('All six joint measurements require visibility and presence of at least 0.50',()=>{
  for (const i of [11,12,13,14,15,16]) {
    const input=frame(), joint=input[0][i];
    joint.visibility=joint.presence=.50;
    assert.ok(detect(input));
    for (const field of ['visibility','presence']) {
      joint[field]=.499;
      assert.equal(detect(input),null);
      joint[field]=.50;
    }
    joint.x=NaN;
    assert.equal(detect(input),null);
    input[0][i]=null;
    assert.equal(detect(input),null);
  }
  assert.equal(duoAxis(frame(),0,height),null);
  assert.equal(duoAxis(frame(),width,Infinity),null);
});

test('Duo abstains for multiple, conflicting or disconnected observations',()=>{
  assert.equal(detect([]),null);
  assert.equal(detect([...frame(),...frame()]),null);
  assert.equal(detect(frame(),Object.freeze({conflict:true})),null);
  assert.equal(detect(frame({11:[532,443],12:[352,357]})),null);
  assert.equal(detect(frame({0:null,2:null,5:null})),null);
  assert.equal(detect(frame({0:[463,310],2:[445,293],5:[481,293]})),null);
  assert.equal(detect(frame({23:[608,635],24:[246,603]})),null);
});

test('A V, touching wrists, a neck or chest crossing do not count as a head X',()=>{
  const shapes=[
    {...fists,15:[515,261],16:[619,261]},
    {...fists,15:[567,290],16:[567,290]},
    {...fists,15:[567,290],16:[532,263]}, // Wrist 15 lies on forearm 14–16.
    {13:[377,460],14:[730,451],15:[644,303],16:[484,291]},
    {13:[377,503],14:[730,494],15:[644,346],16:[484,334]},
  ];
  for (const shape of shapes) assert.equal(detect(frame(shape)),null);
});
test('Duo also accepts splayed palms and a foreshortened shoulder span in profile',()=>{
  const palms={...fists,17:[588,213],19:[660,218],21:[626,240],
    18:[528,212],20:[473,212],22:[500,237]};
  assert.ok(detect(frame(palms)));
  const profile={11:[470,434],12:[581,375],0:[576,290],
    13:[429,342],14:[688,324],15:[645,195],16:[514,202]};
  assert.ok(detect(frame(profile)));
});
