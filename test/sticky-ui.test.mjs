import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {Detector} from '../detector.js';
import {PoseControl,poseResult} from '../vision.js';
import {HandOverlay} from '../hands.js';
import {MotionFocus} from '../motion.js';
import {ReviewEpisodes} from '../cross-review.js';

export function mountDronePanel() {}
export async function openDrone() {
  let zoom=1;
  const track={
    readyState:'live',stop(){},getCapabilities:()=>({zoom:{min:1,max:4}}),
    getSettings:()=>({zoom}),async applyConstraints({advanced}) { zoom=advanced[0].zoom; },
  };
  return {getTracks:()=>[track],getVideoTracks:()=>[track]};
}

function element() {
  const node=Object.assign(new EventTarget(),{
    ownerDocument:document,dataset:{},parentElement:{dataset:{},classList:{toggle(){},remove(){}}},
    setAttribute(){},removeAttribute(){},append(){},appendChild(){},pause(){},load(){},async play(){},
    children:[],
    replaceChildren(...children){this.children=children;},prepend(child){this.children.unshift(child);},
  });
  Object.defineProperty(node,'childElementCount',{get(){return this.children.length;}});
  const ctx={
    canvas:node,save(){},restore(){},setTransform(){},clearRect(){},drawImage(){},
    beginPath(){},closePath(){},arc(){},moveTo(){},lineTo(){},stroke(){},fill(){},
    fillRect(){},rect(){},strokeRect(){},createLinearGradient:()=>({addColorStop(){}}),
    getImageData:()=>({width:1,height:1,data:new Uint8ClampedArray(4)}),
  };
  node.getContext=type=>type==='2d' ? ctx : null;
  return node;
}

async function monitor(t,source) {
  const drone=source==='drone', app=new URL('../app.js?sticky='+encodeURIComponent(t.name),import.meta.url);
  const hook=registerHooks({
    resolve(name,context,next) {
      if (context.parentURL===app.href && ['./drone-reader.js','./drone-panel.js'].includes(name)) {
        return {url:import.meta.url,shortCircuit:true};
      }
      return next(name,context);
    },
  });
  const ui={}, byId=id=>ui[id] ??= element();
  let tick,now=0,landmarks=[];
  const browser={
    location:new URL(drone ? 'http://127.0.0.1:8797/' : 'http://localhost:8000/'),window:new EventTarget(),
    document:Object.assign(new EventTarget(),{getElementById:byId,querySelector:byId,createElement:element,
      documentElement:{dataset:{drone:drone ? '1' : '0'}}}),
    requestAnimationFrame(fn){tick=fn;return 1;},cancelAnimationFrame(){},
  };
  Object.assign(globalThis,browser);
  t.after(()=>{
    ui.demo.onclick?.();
    hook.deregister();
    for (const key of Object.keys(browser)) delete globalThis[key];
  });
  const video=Object.assign(byId('video'),{videoWidth:960,videoHeight:540,readyState:2,duration:20,currentTime:0});
  byId('device').value='user';
  t.mock.getter(globalThis,'navigator',()=>({mediaDevices:{getUserMedia:openDrone}}));
  t.mock.method(performance,'now',()=>now);
  t.mock.method(HandOverlay.prototype,'sample',()=>{});
  t.mock.method(PoseControl.prototype,'load',async function(){
    this.model={variant:'lite',close(){},run(input,time,screen){return poseResult(landmarks,screen);}};
  });
  const detect=Detector.prototype.observe;
  const observe=t.mock.method(Detector.prototype,'observe');
  const motion=t.mock.method(MotionFocus.prototype,'observe');
  const review=t.mock.method(ReviewEpisodes.prototype,'frame');
  const marks=t.mock.method(byId('screen').getContext('2d'),'moveTo');
  await import(app);
  await Promise.all([import('../motion.js'),import('../motion-map.js'),import('../skeleton.js')]);
  ui.saveTests.checked=ui.trackHands.checked=ui.trackBody.checked=false;
  if (source==='camera') ui.camera.onclick();
  if (source==='video') ui.file.onchange({target:{files:[new Blob()]}});
  await ui.play.onclick();
  assert.equal(observe.mock.callCount(),1);

  function frame(people=[],paused=[],events=[]) {
    landmarks=people;
    marks.mock.resetCalls();
    // Keep actual observations intact. Only the pending arm is simulated.
    if (paused.length) observe.mock.mockImplementationOnce(function(...args) {
      const current=detect.apply(this,args);
      return Object.freeze({...current,event:current.event || events.length>0,
        active:Object.freeze([...paused,...current.active]),events:Object.freeze([...events,...current.events])});
    });
    const before=observe.mock.callCount(), frames=review.mock.callCount();
    now+=100;
    video.currentTime=now/1000;
    tick();
    assert.equal(review.mock.callCount(),frames+1);
    assert.equal(motion.mock.callCount(),frames+1);
    // SleeveReview may also use its own detector later in the same frame.
    return observe.mock.calls[before].this;
  }
  return {ui,frame,first:observe.mock.calls[0].this,observe,motion,review,marks};
}

for (const source of ['camera','video','demo','drone']) {
  test(source+' selects sticky tracking on every new monitor detector',async t=>{
    const {ui,frame,first}=await monitor(t,source);
    const local=source==='camera' || source==='video';
    assert.equal(first.sticky,local);
    if (source==='demo') return;
    ui.zoom.valueAsNumber=2;
    ui.zoom.oninput();
    const cropped=frame();
    assert.notEqual(cropped,first);
    assert.equal(cropped.sticky,local);
    if (source==='camera') {
      ui.cameraZoom.valueAsNumber=2;
      await ui.cameraZoom.onchange();
      const adjusted=frame();
      assert.notEqual(adjusted,cropped);
      assert.equal(adjusted.sticky,true);
    }
  });
}

function crossed(x) {
  const pose=[];
  for (const [i,dx,y] of [[11,-60,350],[12,60,350],[13,-46,275],[14,46,275],[15,38,192],[16,-38,192]]) {
    pose[i]={x:(x+dx)/960,y:y/540,visibility:.99};
  }
  return pose;
}

test('a missing arm keeps only the last observed progress, even with no visible pose',async t=>{
  const {ui,frame,observe,motion,review,marks}=await monitor(t,'video');
  for (let i=0;i<8;i++) frame([crossed(240)]);
  assert.match(ui.guidance.textContent,/0,7 s din 1,2 s/);
  const pending={...observe.mock.calls.at(-1).result.active[0],paused:true};
  ui.trackHands.checked=true;
  for (let i=0;i<2;i++) {
    frame([],[pending]);
    assert.equal(ui.guideBar.hidden,false);
    assert.equal(ui.guideBar.dataset.active,'true');
    assert.equal(ui.state.textContent,'X în observare');
    assert.match(ui.quality.textContent,/așteaptă brațul/i);
    assert.match(ui.guidance.textContent,/0,7 s din 1,2 s/);
    assert.match(ui.guidance.textContent,/așteaptă brațul/i);
    assert.equal(marks.mock.callCount(),0);
    assert.deepEqual(motion.mock.calls.at(-1).arguments[1],[]);
    assert.deepEqual(review.mock.calls.at(-1).arguments[3].active,[]);
  }
  assert.deepEqual(window.voostExport().events,[]);
  assert.equal(ui.suggestions.childElementCount,0);
  // Let the real detector keep the measured hold for 400 ms. The next
  // empty frame is 500 ms after the last X, outside its 450 ms window.
  for (let i=0;i<2;i++) {
    frame();
    assert.match(ui.guidance.textContent,/0,7 s din 1,2 s/);
    assert.match(ui.guidance.textContent,/așteaptă brațul/i);
  }
  frame([],[{paused:true,held:0}]);
  assert.equal(ui.guideBar.dataset.active,'false');
  assert.equal(ui.state.textContent,'Vizibilitate insuficientă');
  assert.doesNotMatch(ui.guidance.textContent,/așteaptă|0,7 s/i);
});

test('a paused X never competes with a neighbour for drawing, motion, review or a signal',async t=>{
  const {ui,frame,observe,motion,review,marks}=await monitor(t,'camera');
  const a=crossed(240), b=crossed(720);
  for (let i=0;i<12;i++) frame(i<5 ? [b] : [a,b]);
  const pending={...observe.mock.calls.at(-1).result.active.find(p=>p.points[0][0]<480),paused:true};
  assert.ok(Math.abs(pending.held-.6)<1e-9);
  // Even an erroneously forwarded paused event must not latch an episode.
  frame([b],[pending],[pending]);
  const current=observe.mock.calls.at(-1).result.active[1];
  assert.equal(current.sustained,true);
  assert.equal(ui.state.textContent,'X menținut');
  assert.match(ui.guidance.textContent,/X menținut · 1,2 s.*Stânga.*0,6 s.*așteaptă brațul/i);
  assert.deepEqual(marks.mock.calls.map(c=>c.arguments),current.points.slice(0,2));
  const latest=motion.mock.calls.at(-1);
  assert.deepEqual(latest.arguments[1],[current]);
  assert.equal(latest.result.focus.x,.75);
  const measured=review.mock.calls.at(-1).arguments[3];
  assert.deepEqual(measured.active,[current]);
  assert.equal(measured.events.length,1);
  assert.equal(measured.events[0].points,current.points);
  assert.deepEqual(window.voostExport().events.map(e=>e.frame_ms),[1300]);
  assert.equal(ui.suggestions.childElementCount,0);
  for (let i=0;i<14;i++) frame([b,a]);
  assert.doesNotMatch(ui.guidance.textContent,/așteaptă/i);
  assert.equal(window.voostExport().events.length,2);
});

test('paused timers stay with their own side when the detector changes order',async t=>{
  const {ui,frame,marks,review}=await monitor(t,'video');
  const paused=(x,held)=>({paused:true,held,points:[[x-46,275],[x+46,275],[x+38,192],[x-38,192]]});
  const a=paused(240,.4), b=paused(720,.9);
  for (const pair of [[a,b],[b,a]]) {
    frame([],pair,pair);
    assert.match(ui.guidance.textContent,/Stânga · Menține X-ul · 0,4 s/);
    assert.match(ui.guidance.textContent,/Dreapta · Menține X-ul · 0,9 s/);
    assert.equal(marks.mock.callCount(),0);
    const result=review.mock.calls.at(-1).arguments[3];
    assert.deepEqual(result.events,[]);
    assert.equal(result.event,false);
  }
  frame([],[{paused:true,held:.4}]);
  assert.match(ui.guidance.textContent,/0,4 s.*așteaptă brațul/i);
  assert.doesNotMatch(ui.guidance.textContent,/0,9 s/);
  frame();
  assert.equal(ui.guideBar.dataset.active,'false');
  assert.deepEqual(window.voostExport().events,[]);
});
