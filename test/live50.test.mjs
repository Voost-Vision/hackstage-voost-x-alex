import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector} from '../detector.js';
import {PoseControl,poseResult} from '../vision.js';
import {HandOverlay} from '../hands.js';

// Synthetic 960 x 540 monitor. The regular X scores between .50 and .65.
// The other two need finger support or the fist vector in the same frame.
function crossed(cx,kind='regular') {
  const pose=[];
  for (const side of [0,1]) {
    const point=(dx,y,q)=>({x:(cx+(side ? -dx : dx))/960,y:y/540,visibility:q,presence:q});
    const fist=kind==='fist', regular=kind==='regular';
    pose[11+side]=point(-50,300,.50);
    pose[13+side]=point(-40,fist ? 273 : 275,regular ? .50 : .40);
    pose[15+side]=point(fist ? 2 : 16,fist ? 215 : 245,regular ? .50 : fist ? .08 : .45);
    if (!regular) for (const [j,d] of [[17,-2],[19,2],[21,0]]) {
      pose[j+side]=point((fist ? 12 : 26)+d,(fist ? 204 : 234)+d,fist ? .10 : .75);
    }
  }
  return pose;
}

function element() {
  const node={
    dataset:{},parentElement:{dataset:{},classList:{toggle(){},remove(){}}},
    setAttribute(){},removeAttribute(){},append(){},prepend(){},replaceChildren(){},
    load(){},pause(){},async play(){},
  };
  node.getContext=type=>type!=='2d' ? null : {
    canvas:node,save(){},restore(){},setTransform(){},clearRect(){},drawImage(){},
    beginPath(){},closePath(){},arc(){},moveTo(){},lineTo(){},stroke(){},fill(){},
    fillRect(){},rect(){},strokeRect(){},createLinearGradient:()=>({addColorStop(){}}),
  };
  return node;
}

async function monitor(t,source,mode,afterRead) {
  const ui={}, byId=id=>ui[id] ??= element();
  const video=Object.assign(byId('video'),{videoWidth:1920,videoHeight:1080,readyState:0,duration:20});
  byId('device').value='user';
  byId('poseMode').options=['auto','full','heavy','lite'].map(value=>({value}));
  let tick,landmarks,now=0;
  const browser={
    location:new URL('http://localhost:8000/'),window:new EventTarget(),
    document:Object.assign(new EventTarget(),{getElementById:byId,querySelector:byId,createElement:element}),
    requestAnimationFrame(fn) { tick=fn; return 1; },cancelAnimationFrame(){},
  };
  Object.assign(globalThis,browser);
  t.after(()=>{
    ui.demo.onclick();
    for (const key of Object.keys(browser)) delete globalThis[key];
  });
  const track={readyState:'live',stop(){}};
  const getUserMedia=async()=>({getTracks:()=>[track],getVideoTracks:()=>[track]});
  t.mock.getter(globalThis,'navigator',()=>({mediaDevices:{getUserMedia}}));
  t.mock.method(performance,'now',()=>now);
  t.mock.method(HandOverlay.prototype,'sample',()=>{});
  t.mock.method(PoseControl.prototype,'load',async function () {
    this.model={
      variant:this.select.value==='auto' ? 'heavy' : this.select.value,
      duo:this.duo.checked,focus:mode==='auto' || mode==='full',close(){},
      run(input,time,screen) {
        const result=poseResult(landmarks,screen);
        afterRead?.(result);
        return result;
      },
    };
  });
  const run=t.mock.method(PoseControl.prototype,'run');
  const observe=Detector.prototype.observe;
  const observed=t.mock.method(Detector.prototype,'observe',function (poses,seconds) {
    // A fresh read at this point must already use the classic hint profile.
    assert.deepEqual(poseResult([crossed(480)],ui.screen).poses,[]);
    return observe.call(this,poses,seconds);
  });
  await import('../app.js?live50='+encodeURIComponent(t.name));
  await Promise.all([import('../motion.js'),import('../motion-map.js'),import('../skeleton.js')]);
  ui.motionEnabled.checked=ui.saveTests.checked=ui.trackHands.checked=false;
  if (source==='camera') ui.camera.onclick();
  else ui.file.onchange({target:{files:[new Blob()]}});
  ui.poseMode.value=mode==='duo' ? 'auto' : mode;
  ui.duoFrame.checked=mode==='duo';
  await ui.play.onclick();
  video.readyState=2;

  return points=>{
    landmarks=points;
    const i=run.mock.callCount();
    now=i*100;
    video.currentTime=now/1000;
    tick();
    assert.equal(run.mock.callCount(),i+1);
    assert.deepEqual(poseResult([crossed(480)],ui.screen).poses,[]);
    const call=observed.mock.calls[i];
    if (call?.error) throw call.error;
    return {read:run.mock.calls[i],result:call?.result,status:ui.poseStatus.textContent};
  };
}

test('Duo video măsoară un X la 0,50 și recuperează al doilea X la același prag',async t=>{
  const frame=await monitor(t,'video','duo');
  for (let i=0;i<15;i++) {
    const {read,result}=frame([crossed(240),crossed(720,i%2 ? 'fist' : 'close')]);
    assert.equal(read.result.poses.length,1);
    assert.equal(result.active.length,2);
    assert.equal(result.events.length,i===12 ? 2 : 0);
  }
  assert.deepEqual(window.voostExport().events.map(e=>e.frame_ms),[1200,1200]);
});

for (const [source,mode] of [['camera','auto'],['video','full'],['camera','heavy'],['video','lite'],['camera','duo']]) {
  test(source+' '+mode+' acceptă 0,50 și păstrează recuperarea doar în prim-plan și Duo',async t=>{
    const frame=await monitor(t,source,mode);
    assert.equal(frame([crossed(480)]).result.active.length,1);
    const weak=crossed(480);
    weak[11].presence=.499;
    assert.deepEqual(frame([weak]).result.active,[]);
    const {read,result}=frame([crossed(480,'close')]);
    assert.deepEqual(read.result.poses,[]);
    assert.equal(result.active.length,mode==='heavy' || mode==='lite' ? 0 : 1);
  });
}

for (const stage of ['Pose','Duo']) {
  test('profilul clasic revine după o excepție în '+stage,async t=>{
    const failure=new Error('cadru sintetic invalid');
    let duringRead,failed=false;
    const frame=await monitor(t,'video','duo',({poses,landmarks})=>{
      duringRead=poses.length;
      const interrupt=()=>{ failed=true; throw failure; };
      if (stage==='Pose') interrupt();
      // The model returned normally. The first subsequent read is in pairPoses.
      Object.defineProperty(landmarks,0,{get:interrupt});
    });
    const {read,result,status}=frame([crossed(240),crossed(720)]);
    assert.equal(duringRead,2);
    assert.equal(failed,true);
    assert.equal(read.error,stage==='Pose' ? failure : undefined);
    assert.equal(result,undefined);
    assert.match(status,/Oprit/);
  });
}
