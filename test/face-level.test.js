import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector, fromLandmarks} from '../detector.js';

// Heights increase up from the shoulder midpoint, in shoulder widths.
// Each forearm passes through (.06, lift), away from its own midpoint.
function crossing(lift, {scale=120, roll=0, mirror=false, anchor='eyes', faceScale=1, eyes=.45}={}) {
  const pose=[], angle=roll*Math.PI/180, c=Math.cos(angle), s=Math.sin(angle);
  function put(i,x,y) {
    pose[i]={x:(640+(mirror?-1:1)*scale*(c*x+s*y))/1280,
      y:(540+scale*(s*x-c*y))/960, visibility:.98, presence:.98};
  }
  if (anchor!=='shoulders') {
    put(0,0,eyes-.08*faceScale);
    if (anchor==='ears') {
      put(7,-.20*faceScale,eyes-.04*faceScale);
      put(8,.20*faceScale,eyes-.04*faceScale);
    } else {
      put(2,-.09*faceScale,eyes);
      put(5,.09*faceScale,eyes);
    }
  }
  put(11,-.5,0);
  put(12,.5,0);
  put(13,.06-.27,lift-.27);
  put(14,.06+.21,lift-.21);
  put(15,.06+.38,lift+.38);
  put(16,.06-.42,lift+.42);
  const poses=fromLandmarks([pose],1280,960);
  assert.equal(poses.length,1);
  assert.equal(!!poses[0].inferredHead,anchor==='shoulders');
  return poses;
}

function signals(poses) {
  const detector=new Detector(), events=[];
  for (let i=0;i<=18;i++) {
    const frame=detector.observe(poses,i/10);
    assert.equal(frame.visible,1);
    events.push(...frame.events.map(e=>[e.time,e.level]));
  }
  return events;
}

for (const anchor of ['eyes','ears','shoulders']) {
  test(`crossing height estimated from ${anchor} survives scale, roll and reflection`, () => {
    for (const scale of [64,120,240]) for (const roll of [-12,0,12]) for (const mirror of [false,true]) {
      const view={scale,roll,mirror,anchor};
      for (const [region,lift,level] of [
        ['chest',-.08,null], ['neck with wrists above eyes',.20,null],
        ['mouth',.28,'head'], ['forehead',.62,'head'], ['overhead',.94,'above'],
      ]) {
        assert.deepEqual(signals(crossing(lift,view)),level ? [[1.2,level]] : [],
          JSON.stringify({region,...view}));
      }
    }
  });
}

test('a visible face can move and change scale independently of the shoulders', () => {
  // The crossing remains fixed. Moving only the eyes and nose up places it below the face.
  assert.deepEqual(signals(crossing(.29)),[[1.2,'head']]);
  assert.deepEqual(signals(crossing(.29,{eyes:.53})),[]);
  assert.deepEqual(signals(crossing(.27,{faceScale:.75})),[]);
  assert.deepEqual(signals(crossing(.33,{faceScale:.75})),[[1.2,'head']]);
  assert.deepEqual(signals(crossing(.27,{faceScale:1.15})),[[1.2,'head']]);
});

test('the nominal lower edge includes the boundary without drifting under roll', () => {
  for (const roll of [-12,0,12]) for (const anchor of ['eyes','ears','shoulders']) for (const mirror of [false,true]) {
    const view={roll,anchor,mirror};
    assert.deepEqual(signals(crossing(.245,view)),[],JSON.stringify(view));
    assert.deepEqual(signals(crossing(.25,view)),[[1.2,'head']],JSON.stringify(view));
  }
});

test('a linked demo pose with hidden shoulders still needs a face-level crossing', () => {
  function markers(lift) {
    return [{...crossing(lift)[0],shoulders:[null,null],upperLinks:[true,true]}];
  }
  assert.deepEqual(signals(markers(.2)),[]);
  assert.deepEqual(signals(markers(.28)),[[1.2,'head']]);
});

test('dropping below the face breaks the hold even while both wrists stay high', () => {
  const detector=new Detector(), face=crossing(.32), neck=crossing(.2);
  const events=[];
  for (let i=0;i<=26;i++) {
    const frame=detector.observe(i===11 ? neck : face,i/10);
    if (i===11) assert.equal(frame.active.length,0);
    if (i===12) assert.equal(frame.active[0].held,0);
    events.push(...frame.events.map(e=>e.time));
  }
  assert.deepEqual(events,[2.4]);
});
