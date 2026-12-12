import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector, fromLandmarks, markerPoses} from '../detector.js';
import {features} from '../geometry.js';

const high = {
  crown:[200,150], span:100,
  shoulders:[[150,230],[250,230]],
  arms:[[164,140],[236,140],[224,85],[176,85]],
};
const open = {...high, arms:[[164,140],[236,140],[120,85],[280,85]]};
const hidden = {...high, shoulders:[null,null], upperLinks:[true,true]};
const lower = dy => ({...high, arms:high.arms.map(([x,y]) => [x,y+dy])});

function sample(detector, poses, start=0, end=40) {
  const events = [];
  for (let i=start;i<=end;i++) events.push(...detector.observe(poses,i/10).events);
  return events;
}

test('a brief crossing is ignored and a held overhead X only signals again after release', () => {
  const detector = new Detector();
  assert.equal(sample(detector, [high], 0, 5).length, 0);
  assert.equal(sample(detector, [open], 6, 20).length, 0);
  const [event, ...extra] = sample(detector, [high], 21, 65);
  assert.equal(event.time, 3.3);
  assert.equal(event.sustained, true);
  assert.equal(extra.length, 0);
  assert.equal(sample(detector, [open], 66, 78).length, 0);
  assert.equal(sample(detector, [high], 79, 112).length, 1);
});

test('a brief loss pauses the hold without duplicating an already signalled X', () => {
  const detector = new Detector();
  sample(detector, [high], 0, 8);
  assert.equal(detector.observe([], 0.9).visible, 0);
  assert.equal(detector.observe([high], 1).active[0].held, .8);
  assert.equal(sample(detector, [high], 11, 13).length, 0);
  assert.deepEqual(sample(detector, [high], 14, 38).map(e => e.time), [1.4]);
  sample(detector, [], 39, 45);
  assert.equal(sample(detector, [high], 46, 70).length, 0);
});

test('10 Hz for five seconds with one missing frame per second counts only adjacent observations', () => {
  for (const skip of [false,true]) {
    const detector = new Detector(), events = [];
    for (let i=0;i<=50;i++) {
      if (i%10===5) {
        if (!skip) assert.equal(detector.observe([],i/10).event,false);
        continue;
      }
      const result = detector.observe([high],i/10);
      events.push(...result.events);
      const observed = (i-2*Math.floor((i+5)/10))/10;
      assert.ok(Math.abs(result.active[0].held-observed)<1e-9, 'frame '+i);
    }
    assert.deepEqual(events.map(e => e.time),[1.4]);
  }
});

test('the nearest head retains its own hold when another X starts 44 px away', () => {
  const shift = ([x,y]) => [x+44,y];
  const other = {crown:shift(high.crown),span:100,shoulders:high.shoulders.map(shift),arms:high.arms.map(shift)};
  for (const poses of [[other,open],[open,other]]) {
    const detector = new Detector();
    assert.equal(sample(detector,[high],0,11).length,0);
    assert.equal(sample(detector,poses,12,23).length,0);
    const events = sample(detector,poses,24,46);
    assert.deepEqual(events.map(e => [e.time,e.points]),[[2.4,other.arms]]);
  }
});

test('a high X remains observable when the crowd covers the shoulders', () => {
  const detector = new Detector();
  assert.equal(detector.observe([hidden],0).partial,true);
  assert.equal(sample(detector,[high],1,6).length,0);
  const [event,...extra] = sample(detector,[hidden],7,34);
  assert.equal(event.time,1.2);
  assert.equal(event.partial,true);
  assert.equal(extra.length,0);
  assert.equal(sample(detector,[high],35,60).length,0);
});

test('an uncertain start is disclosed even if shoulders reappear by the time of the alert', () => {
  const detector=new Detector();
  sample(detector,[hidden],0,6);
  assert.equal(sample(detector,[high],7,19)[0].partial,true);
  sample(detector,[open],20,31);
  assert.equal(sample(detector,[high],32,55)[0].partial,false);
});

test('a long interruption resets the hold with or without empty frames', () => {
  for (const emptyFrames of [true,false]) {
    const detector = new Detector();
    sample(detector,[high],0,9);
    if (emptyFrames) sample(detector,[],10,24);
    assert.equal(sample(detector,[high],25,36).length,0);
    assert.deepEqual(sample(detector,[high],37,49).map(e => e.time),[3.7]);
  }
});

test('a missing frame cannot complete a release and rearm the same gesture', () => {
  const detector = new Detector();
  assert.equal(sample(detector,[high],0,14).length,1);
  sample(detector,[open],15,19);
  detector.observe([],2);
  sample(detector,[open],21,24);
  assert.equal(sample(detector,[high],25,45).length,0);
});

test('the crossing, not just the wrists, must be at head level or above', () => {
  assert.ok(features(high).candidate);
  for (const dy of [0,35,42,60,75,92]) {
    const [event,...extra] = sample(new Detector(),[lower(dy)]);
    assert.equal(event.time,1.2);
    assert.equal(event.level,dy<=42?'above':'head');
    assert.equal(extra.length,0);
  }
  for (const [label,pose] of Object.entries({
    chest: lower(150), neck: lower(116),
    lowElbow: {...high,arms:[[164,187],[236,130],[224,58],[176,82]]},
    downward: {...high,arms:[[164,85],[236,85],[224,140],[176,140]]},
    vee: open,
    applause: {...high,arms:[[164,140],[236,140],[203,85],[197,85]]},
    wave: {...high,arms:[[164,140],[236,290],[224,85],[240,345]]},
    offCenter: {...hidden,arms:high.arms.map(([x,y]) => [x+22,y])},
    farApart: {...hidden,arms:[[104,140],[296,140],[224,85],[176,85]]},
  })) {
    assert.equal(sample(new Detector(),[pose]).length,0,label);
    assert.equal(sample(new Detector(),[{...pose,shoulders:[null,null],upperLinks:[true,true]}]).length,0,label+' obscured');
  }
  assert.equal(sample(new Detector(),[{...hidden,crown:null}]).length,0);
});

function landmarks(width=400,height=350,mirror=false) {
  const pose = [];
  function set(i,[x,y]) {
    pose[i] = {x:(mirror ? width-x : x)/width,y:y/height,visibility:.95,presence:.95};
  }
  set(0,[200,194]);
  set(2,[191,185]); set(5,[209,185]);
  set(7,[180,185]); set(8,[220,185]);
  [...high.shoulders,...high.arms].forEach((p,i) => set(11+i,p));
  return pose;
}

test('camera geometry works in pixels across landscape, portrait and mirrored frames', () => {
  for (const [w,h] of [[960,540],[540,960]]) for (const mirror of [true,false]) {
    const pose = landmarks(w,h,mirror);
    const visible = fromLandmarks([pose],w,h);
    assert.equal(sample(new Detector(),visible).length,1);
    pose[11].visibility=.1;
    const one = fromLandmarks([pose],w,h);
    assert.deepEqual(one,[]);
    pose[12]=null;
    const occluded = fromLandmarks([pose],w,h);
    assert.deepEqual(occluded,[]);
    pose[13].visibility=.7;
    assert.equal(fromLandmarks([pose],w,h).length,0);
  }
});

test('either bilateral face pair can anchor the crown, with a matching nose', () => {
  for (const [i,j] of [[2,5],[7,8]]) {
    const pose=landmarks();
    pose[i]=pose[j]=null;
    assert.equal(sample(new Detector(),fromLandmarks([pose],400,350)).length,1);
    pose[0].x=.9;
    assert.deepEqual(fromLandmarks([pose],400,350),[]);
  }
});

test('both confident shoulder chains locate a covered face, including mirrored input', () => {
  for (const mirror of [true,false]) for (const dy of [0,42,75,150]) {
    const pose=landmarks(400,350,mirror);
    for (const i of [13,14,15,16]) pose[i].y+=dy/350;
    for (const covered of [false,true]) {
      if (covered) for (const i of [0,2,5,7,8]) pose[i].visibility=.1;
      const events=sample(new Detector(),fromLandmarks([pose],400,350));
      assert.equal(events.length,dy===150?0:1);
      if (events.length) assert.equal(events[0].inferredHead,covered);
    }
    pose[11]=pose[12]=null;
    assert.equal(sample(new Detector(),fromLandmarks([pose],400,350)).length,0);
  }
});

test('isolated limbs, cropped, nonfinite or low confidence landmarks cannot trigger', () => {
  for (const change of [
    p => {p[0]=null; p[12].visibility=.7;},
    p => {p[2]=p[5]=p[7]=p[8]=null; p[11].y=.85;},
    p => {p[15].visibility=.2;},
    p => {p[14].presence=.1;},
    p => {p[13].x=-1;},
    p => {p[16].y=NaN;},
    p => {p[7].x=.05; p[8].x=.95;},
  ]) {
    const pose=landmarks();
    change(pose);
    assert.deepEqual(fromLandmarks([pose],400,350),[]);
  }
});

test('one visible arm or a second, even headless, claim precludes attribution', () => {
  for (const upperLinks of [undefined,[true,false],[false,true]]) {
    assert.equal(sample(new Detector(),[{...hidden,upperLinks}]).length,0);
  }
  for (const i of [13,14,15,16]) {
    const complete=landmarks(), incomplete=[];
    incomplete[i]={...complete[i]};
    assert.deepEqual(fromLandmarks([complete,incomplete],400,350),[]);
  }
  const mixed = {...high,arms:[high.arms[1],high.arms[0],high.arms[3],high.arms[2]]};
  assert.equal(sample(new Detector(),[mixed]).length,0);
  assert.equal(sample(new Detector(),[high,{...lower(75),crown:[214,150]}]).length,0);
});

function withHands(fist=false,mirror=false) {
  const pose=landmarks(400,350,mirror);
  const put=(i,x,y)=>{ pose[i]={x:(mirror?400-x:x)/400,y:y/350,visibility:.98,presence:.96}; };
  put(23,165,335);
  put(24,235,335);
  for (const side of [0,1]) {
    const s = side ? -1 : 1;
    for (const [k,dx,dy] of [[17,18,8],[19,12,23],[21,3,14]]) {
      put(k+side,200+s*(24+(fist?2:dx)),85-(fist?3:dy));
    }
  }
  return pose;
}

test('open hands, closed fists, missing or uncertain fingers preserve a clear chain', () => {
  for (const mirror of [true,false]) for (const fist of [true,false]) {
    const person=withHands(fist,mirror);
    for (const hidden of [false,true]) {
      if (hidden) {
        person[0]=null;
        for (const i of [13,14,15,16,17,18,19,20,21,22]) person[i].y+=75/350;
      }
      assert.equal(sample(new Detector(),fromLandmarks([person],400,350)).length,1);
    }
    person[17]={...person[18],visibility:.3};
    person[20]={...person[19],presence:.2};
    person[21]=null;
    assert.equal(sample(new Detector(),fromLandmarks([person],400,350)).length,1);
  }
});

test('reject disconnected hands, reversed torso, mixed elbows and duplicate hand claims', () => {
  for (const edit of [
    p=>{p[21].x=.9;},
    p=>{for(const i of [17,19,21]) p[i]={...p[i+1]};},
    p=>{for(const i of [18,20,22]) p[i]={...p[16],x:.5,y:.31};},
    p=>{[p[23],p[24]]=[p[24],p[23]];},
    p=>{[p[13],p[14]]=[p[14],p[13]];},
  ]) {
    const person=withHands();
    edit(person);
    assert.deepEqual(fromLandmarks([person],400,350),[]);
  }
  const person=withHands(), other=[];
  for (const i of [17,19,21]) other[i+1]={...person[i]};
  assert.deepEqual(fromLandmarks([person,other],400,350),[]);
});

test('never join different people or count a shared arm twice', () => {
  const left=landmarks(), right=landmarks();
  left[14]=left[16]=null;
  right[13]=right[15]=null;
  assert.deepEqual(fromLandmarks([left,right],400,350),[]);
  const conflict = {...high, arms:[[160,125], high.arms[1], [230,90], high.arms[3]]};
  assert.equal(sample(new Detector(),[high,conflict]).length,0);
  const mirror = fromLandmarks([landmarks(620,350,true)],620,350)[0];
  const detector = new Detector();
  assert.equal(sample(detector, [high,mirror], 0, 40).length, 2);
  assert.equal(sample(detector, [open,mirror], 41, 52).length, 0);
  assert.equal(sample(detector, [high,mirror], 53, 75).length, 1);
});

test('a shared forearm blocks both estimates even when the other wrist is missing', () => {
  for (const hiddenWrist of [false,true]) {
    const a=landmarks(), b=landmarks();
    for (const i of [0,2,5,7,8,11,12,14,16]) b[i].x+=44/400;
    if (hiddenWrist) b[16].visibility=.1;
    const fromCamera = fromLandmarks([a,b],400,350);
    const conflict = {...high,crown:[244,150],shoulders:[[194,230],[294,230]],
      arms:[high.arms[0],[280,140],high.arms[2],hiddenWrist ? null : [220,85]]};
    for (const poses of [fromCamera,[high,conflict],[conflict,high]]) {
      const detector = new Detector();
      assert.equal(detector.observe(poses,0).visible,0);
      assert.equal(sample(detector,poses,1,25).length,0);
      assert.equal(sample(detector,[high],26,37).length,0);
      assert.deepEqual(sample(detector,[high],38,55).map(e => e.time),[3.8]);
    }
  }
});

function frameFor({head=true,shoulders=true,upper=true,forearms=true}={}) {
  const frame = {width:400,height:350,data:new Uint8ClampedArray(400*350*4)};
  const paint = (x,y,color) => frame.data.set(color,4*(Math.round(y)*400+Math.round(x)));
  function mark([x,y],color) {
    for(let dx=-5;dx<=5;dx++) for(let dy=-5;dy<=5;dy++) paint(x+dx,y+dy,color);
  }
  function link([x,y],[u,v],color) {
    for(let j=1;j<=9;j++) paint(x+(u-x)*j/10,y+(v-y)*j/10,color);
  }
  for(const i of [0,1]) {
    if (head) mark([180+40*i,185],[157,244,255]);
    if (shoulders) mark(high.shoulders[i],[255,53,181]);
    mark(high.arms[i],[0,237,164]);
    mark(high.arms[i+2],[255,220,32]);
    if (upper) link(high.shoulders[i],high.arms[i],[146,172,255]);
    if (forearms) link(high.arms[i],high.arms[i+2],[72,200,255]);
  }
  return frame;
}

test('synthetic pixels require body or head anchors and both connected arms', () => {
  assert.equal(markerPoses(frameFor({head:false}))[0].inferredHead,true);
  for (const missing of [{head:false,shoulders:false},{upper:false},{forearms:false},{shoulders:false,upper:false}]) {
    assert.deepEqual(markerPoses(frameFor(missing)),[]);
  }
  for(const shoulders of [true,false]) {
    const frame = frameFor({shoulders});
    assert.equal(markerPoses(frame).length,1);
    const detector = new Detector();
    for(let i=0;i<12;i++) assert.equal(detector.step(frame,i/10).event,false);
    const result = detector.step(frame,1.2);
    assert.equal(result.event,true);
    assert.equal(result.partial,!shoulders);
    assert.equal(detector.step(frame,1.3).event,false);
  }
});
