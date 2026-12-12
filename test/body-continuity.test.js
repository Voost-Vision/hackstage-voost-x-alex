import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector, fromLandmarks} from '../detector.js';

// Two complete chains, with no face required. Contradictory fingertips
// point at the opposite wrist without changing either forearm.
function body({dx=0, y=248, spread=26, shift=0, fingers=false}={}) {
  const pose = [];
  function put(i,x,y) {
    pose[i]={x:(x+dx)/1024,y:y/512,visibility:.99,presence:.99};
  }
  const middle=324+shift;
  const joints=[[260,342],[388,342],[middle-48,y],[middle+48,y],
    [middle+spread,y-62],[middle-spread,y-62]];
  joints.forEach(([x,y],i)=>put(11+i,x,y));
  if (fingers) for (const i of [17,19,21]) put(i,middle-spread,y-62+i-19);
  return pose;
}

const poses = (...people) => fromLandmarks(people,1024,512);

function run(detector, from, until, people, hz=10) {
  const events=[];
  for (let frame=from; frame<until; frame++) {
    events.push(...detector.observe(poses(...people),frame/hz).events);
  }
  return events.map(e=>e.time);
}

for (const y of [248,315]) {
  test(`a moving X survives a prolonged finger veto without confirming it (elbows at ${y})`,()=>{
    const detector=new Detector();
    assert.deepEqual(run(detector,0,15,[body({y})]),[1.2]);
    for (let frame=15; frame<37; frame++) {
      const vetoed=poses(body({y,dx:3*(frame-15),fingers:true}));
      assert.deepEqual(vetoed,[]);
      const result=detector.observe(vetoed,frame/10);
      assert.equal(result.visible,0);
      assert.deepEqual(result.active,[]);
      assert.deepEqual(result.events,[]);
    }
    const resumed=body({y,dx:66});
    const first=detector.observe(poses(resumed),3.7);
    assert.equal(first.active[0].held,0);
    assert.deepEqual(first.events,[]);
    assert.deepEqual(run(detector,38,60,[resumed]),[]);
  });
}

test('a narrow or off-centre intersection preserves only suppression, even with vetoed fingers',()=>{
  for (const shape of [{spread:12},{shift:23},{spread:12,fingers:true}]) {
    const strong=body(), weak=body(shape);
    for (const end of [8,15]) {
      const d=new Detector();
      assert.deepEqual(run(d,0,end,[strong]),end===8 ? [] : [1.2]);
      for (let i=end; i<40; i++) {
        const r=d.observe(poses(weak),i/10);
        assert.equal(r.visible,shape.fingers ? 0 : 1);
        assert.deepEqual(r.active,[]);
        assert.deepEqual(r.events,[]);
      }
      assert.equal(d.observe(poses(strong),4).active[0].held,0);
      assert.deepEqual(run(d,41,60,[strong]),end===8 ? [5.2] : []);
    }
  }
});

function lowered(dx) {
  const p=body({dx});
  p[13].y=p[14].y=.76;
  p[15].y=p[16].y=.90;
  return p;
}

test('a missing elbow and displaced wrist beside another arm cancel the unfinished hold',()=>{
  for (const side of [0,1]) for (const reverse of [false,true]) {
    const d=new Detector(), partial=body(), other=lowered(side ? 150 : -150);
    partial[13+side]=null;
    partial[15+side].x=(side ? 420 : 228)/1024;
    assert.deepEqual(run(d,0,8,[body()]),[]);
    assert.deepEqual(run(d,8,10,reverse ? [other,partial] : [partial,other]),[]);
    assert.equal(d.observe(poses(body()),1).active[0].held,0);
    assert.deepEqual(run(d,11,30,[body()]),[2.2]);
  }
});

test('one isolated missing elbow pauses a consistent X without counting either interval',()=>{
  const d=new Detector(), partial=body();
  partial[13]=null;
  assert.deepEqual(run(d,0,8,[body()]),[]);
  assert.deepEqual(run(d,8,9,[partial]),[]);
  assert.equal(d.observe(poses(body()),.9).active[0].held,.7);
  assert.deepEqual(run(d,10,30,[body()]),[1.4]);
});

test('a veto cannot suppress a second body, even if the estimates swap order',()=>{
  const d=new Detector(), first=body(), vetoed=body({fingers:true}), second=body({dx:300});
  assert.deepEqual(run(d,0,15,[first]),[1.2]);
  const events=[];
  for (let i=15; i<40; i++) {
    const pair=i%2 ? [second,vetoed] : [vetoed,second];
    const r=d.observe(poses(...pair),i/10);
    assert.equal(r.visible,1);
    assert.equal(r.active.length,1);
    events.push(...r.events.map(e=>e.time));
  }
  assert.deepEqual(events,[2.7]);
  assert.deepEqual(run(d,40,60,[first,second]),[]);
  assert.deepEqual(run(new Detector(),40,60,[first]),[5.2]);
});

test('a release or a real loss rearms after the last visible crossing',()=>{
  const strong=body(), vetoed=body({fingers:true});
  for (const [gap,again] of [[1.5,false],[1.501,true]]) {
    const d=new Detector();
    assert.deepEqual(run(d,0,15,[strong]),[1.2]);
    assert.deepEqual(run(d,15,41,[vetoed]),[]);
    d.observe([],4.1);
    const events=[];
    for (let i=0; i<18; i++) {
      if (d.observe(poses(strong),4+gap+i/10).event) events.push(i);
    }
    assert.deepEqual(events,again ? [12] : []);
  }
  // V, near-touching wrists and chest-level crossing.
  for (const release of [body({spread:-50}),body({spread:4}),body({y:415})]) {
    for (const ms of [849,850]) {
      const d=new Detector();
      assert.deepEqual(run(d,0,15,[strong]),[1.2]);
      assert.deepEqual(run(d,15,40,[vetoed]),[]);
      assert.deepEqual(run(d,40,49,[release]),[]);
      assert.deepEqual(d.observe(poses(release),4+ms/1000).events,[]);
      assert.deepEqual(run(d,50,70,[strong]),ms===850 ? [6.2] : []);
    }
  }
});

test('unseen, contested or disconnected arms cannot refresh suppression',()=>{
  const hidden=body({fingers:true}), shared=body({fingers:true}), reversed=body({fingers:true});
  hidden[13].visibility=.1;
  const claim=[];
  claim[16]=shared[15];
  reversed[23]={...reversed[12],y:.97};
  reversed[24]={...reversed[11],y:.97};
  for (const set of [[hidden],[shared,claim],[reversed],[body({fingers:true,dx:80})],[body({fingers:true,y:315})]]) {
    const d=new Detector();
    assert.deepEqual(run(d,0,15,[body()]),[1.2]);
    assert.deepEqual(poses(...set),[]);
    assert.deepEqual(run(d,15,40,set),[]);
    assert.deepEqual(run(d,40,60,[body()]),[5.2]);
  }
});

test('a reframe maps the same six joints but never carries unfinished time',()=>{
  const before={x:0,y:0,w:1024,h:512}, after={x:64,y:0,w:1024,h:512};
  for (const last of [8,15]) {
    const d=new Detector();
    assert.deepEqual(run(d,0,last,[body()]),last===8 ? [] : [1.2]);
    const next=d.reframed(before,after,1024,512);
    assert.deepEqual(run(next,last,40,[body({fingers:true,dx:-64})]),[]);
    assert.deepEqual(run(next,40,60,[body({dx:-64})]),last===8 ? [5.2] : []);
  }
});

test('a continuing pan through a finger veto keeps only a previously signalled X',()=>{
  const d=new Detector();
  assert.deepEqual(run(d,0,13,[body()]),[1.2]);
  for (let i=13; i<=32; i++) {
    const dx=i<=14 ? 16*(i-12) : 32+30*(i-14);
    const r=d.observe(poses(body({dx,fingers:i>14})),i/10);
    if (i>14) assert.deepEqual(r.active,[]);
    assert.deepEqual(r.events,[]);
  }
  assert.deepEqual(run(d,33,50,[body({dx:572})]),[]);
});

test('a distant incomplete neighbour does not interrupt an unrelated hold',()=>{
  const d=new Detector(), partial=body({dx:320});
  partial[13]=null;
  partial[15].x=.55;
  assert.deepEqual(run(d,0,8,[body()]),[]);
  assert.deepEqual(run(d,8,10,[partial,body()]),[]);
  assert.deepEqual(run(d,10,30,[body()]),[1.2]);
});

test('a nearby arm contests a missing link even when both estimates are incomplete',()=>{
  const d=new Detector(), partial=body(), other=lowered(150);
  partial[14]=null;
  other[14]=other[16]=null;
  assert.deepEqual(run(d,0,8,[body()]),[]);
  assert.deepEqual(poses(partial,other),[]);
  assert.deepEqual(run(d,8,10,[partial,other]),[]);
  assert.deepEqual(run(d,10,30,[body()]),[2.2]);
});

test('alternating finger, geometry and score failures never add observations during a pan',()=>{
  const variants=[{fingers:true},{spread:12},{spread:14,shift:5}];
  for (const hz of [8,10,15]) {
    const d=new Detector();
    assert.deepEqual(run(d,0,2*hz,[body()],hz),[Math.ceil(1.2*hz)/hz]);
    for (let i=0; i<3*hz; i++) {
      const p=body({...variants[i%3],dx:2*i});
      const r=d.observe(poses(p),2+i/hz);
      assert.deepEqual(r.active,[]);
      assert.deepEqual(r.events,[]);
    }
    const strong=body({dx:6*hz});
    assert.equal(d.observe(poses(strong),5).active[0].held,0);
    assert.deepEqual(run(d,5*hz+1,7*hz,[strong],hz),[]);
  }
});
