import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {PoseControl} from '../vision.js';
import {ArchiveRun} from '../archive.js';

test('X rapid is a separate, opt-in control above the image', () => {
  const page = readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const controls = page.split('<div class="screen">')[0];
  const checkbox = controls.match(/<input id="pixelEnabled"[^>]+>/)?.[0];
  assert.ok(checkbox);
  assert.match(checkbox,/type="checkbox"/);
  assert.doesNotMatch(checkbox,/\bchecked\b/);
  assert.match(controls,/id="pixelBar"[^>]*hidden[\s\S]*X rapid din imagine[\s\S]*65\/100/);
});

function node() {
  const el = Object.assign(new EventTarget(), {
    dataset:{}, children:[], parentElement:{dataset:{},classList:{toggle(){},remove(){}}},
    setAttribute(){}, removeAttribute(){}, load(){}, pause(){}, async play(){},
    append(...children) { this.children.push(...children); },
    prepend(child) { this.children.unshift(child); child.parentElement=this; },
    remove() { const list=this.parentElement.children; list.splice(list.indexOf(this),1); },
    replaceChildren(...children) { this.children=children; },
    showModal() { this.open=true; }, close() { this.open=false; this.onclose?.(); },
  });
  const ctx = {
    canvas:el, save(){}, restore(){}, setTransform(){}, clearRect(){}, beginPath(){}, closePath(){},
    arc(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, fillRect(){}, rect(){},
    createLinearGradient:()=>({addColorStop(){}}),
    strokeRect(...rect) { el.box=rect; },
    drawImage(source) { el.stamp=el.display ? 255 : source.stamp; },
    getImageData(x,y,width,height) {
      const data = new Uint8ClampedArray(width*height*4);
      data[0] = el.stamp;
      return {width,height,data};
    },
    putImageData(frame) { el.frame=frame; el.stamp=frame.data[0]; },
  };
  el.getContext = type => type==='2d' ? ctx : null;
  return el;
}

// Only the test loader substitutes the optional module. Drive the real monitor
// with distinct media, playback and wall clocks and an empty Pose result.
export class PixelAlert {
  reset() {}
  observe() {}
}

const proposal = score => ({score,quality:.8,x:320,y:220,s:100,points:[[270,170],[370,170],[370,270],[270,270]]});

// The archive test uses the real journal with synthetic laptop and network boundaries.
export {ArchiveRun};
export const isLaptop = () => true;

async function monitor(t,{missing=false,archive=false}={}) {
  const app = new URL('../app.js?pixel='+encodeURIComponent(t.name),import.meta.url);
  const imports = [], samples = [], ui = {};
  const hook = registerHooks({resolve(name,context,next) {
    if (archive && context.parentURL===app.href && name==='./archive.js') {
      return {url:import.meta.url,shortCircuit:true};
    }
    if (context.parentURL!==app.href || name!=='./pixel-alert.js') return next(name,context);
    imports.push(name);
    if (missing) throw Error('module missing');
    return {url:import.meta.url,shortCircuit:true};
  }});
  let now=0, tick, present, serial=0;
  const byId = id => ui[id] ??= node();
  byId('screen').display=true;
  if (archive) {
    byId('poseBar').after=byId('framing').after=()=>{};
    byId('transport').classList={toggle(){}};
  }
  const video = Object.assign(byId('video'),{
    readyState:2,videoWidth:1920,videoHeight:1080,duration:90,currentTime:77,
    requestVideoFrameCallback(fn) { present=fn; return 1; }, cancelVideoFrameCallback(){},
  });
  const track = {stop(){},getSettings:()=>({zoom:1}),getCapabilities:()=>({zoom:{min:1,max:4}}),async applyConstraints(){}};
  const mediaDevices = {getUserMedia:async()=>({getTracks:()=>[track],getVideoTracks:()=>[track]})};
  t.mock.getter(globalThis,'navigator',()=>({mediaDevices}));
  const browser = {
    location:{origin:'null'}, window:new EventTarget(),
    document:Object.assign(new EventTarget(),{getElementById:byId,querySelector:byId,createElement:node}),
    requestAnimationFrame(fn) { tick=fn; return 1; }, cancelAnimationFrame(){},
  };
  Object.assign(globalThis,browser);
  t.after(() => {
    ui.demo.onclick?.();
    hook.deregister();
    for (const key of Object.keys(browser)) delete globalThis[key];
  });
  t.mock.method(performance,'now',()=>now);
  t.mock.method(PoseControl.prototype,'load',async function () {
    this.model={variant:'lite',close(){},run:()=>({poses:video.poses || [],people:video.poses?.length || 0,landmarks:[]})};
  });
  const pose = t.mock.method(PoseControl.prototype,'run');
  const resets = t.mock.method(PixelAlert.prototype,'reset');
  t.mock.method(PixelAlert.prototype,'observe',(frame,ms)=>{
    samples.push({frame,ms,now});
    if (video.fail) throw Error('analysis failed');
    return {active:[proposal(99)],events:(video.scores || []).map(proposal)};
  });
  await import(app);
  await Promise.all([import('../motion.js'),import('../motion-map.js'),import('../skeleton.js')]);
  ui.motionEnabled.checked=ui.trackBody.checked=ui.trackHands.checked=false;
  ui.clarity.valueAsNumber=100;
  const file=()=>ui.file.onchange({target:{files:[new Blob()]}});
  function toggle(enabled) {
    ui.pixelEnabled.checked=enabled;
    return ui.pixelEnabled.onchange();
  }
  function frame(delay,mediaTime) {
    now+=delay;
    if (mediaTime!==undefined) {
      video.stamp=++serial;
      present(now,{mediaTime,presentedFrames:serial});
    }
    tick();
  }
  return {ui,video,imports,samples,pose,resets,file,toggle,frame};
}

test('fresh monitor pixels reach X rapid without landmarks, at most 15 times per second',async t=>{
  const {ui,imports,samples,pose,file,toggle,frame} = await monitor(t);
  assert.equal(ui.pixelBar.hidden,true);
  file();
  assert.equal(ui.pixelBar.hidden,false);
  assert.equal(ui.pixelEnabled.checked,false);
  await ui.play.onclick();
  frame(0,1);
  assert.deepEqual(imports,[]);
  await toggle(true);
  frame(100,1.12345);
  frame(20,1.2);
  frame(40,1.3);
  assert.equal(samples.length,1);
  assert.equal(samples[0].ms,1.12345*1000);
  assert.deepEqual([samples[0].frame.width,samples[0].frame.height,samples[0].frame.data[0]],[960,540,2]);
  frame(7);
  frame(100,1.3);
  assert.deepEqual(samples.map(s=>s.ms),[1.12345*1000,1300]);
  assert.equal(pose.mock.callCount(),3);
  assert.equal(ui.pixelCards.children.length,0);
  await toggle(false);
  frame(100,1.4);
  assert.equal(samples.length,2);
  assert.equal(pose.mock.callCount(),4);
});

test('only integer events above 65 create a marked preview and clean original, outside the automatic list',async t=>{
  const {ui,video,file,toggle,frame,samples} = await monitor(t);
  file();
  await toggle(true);
  await ui.play.onclick();
  video.scores=[65,64,65.8,'99',101,NaN];
  frame(0,2);
  assert.equal(ui.pixelCards.children.length,0);
  video.scores=[66,100];
  frame(100,2.1234);
  assert.equal(ui.pixelCards.children.length,2);
  video.scores=[];
  frame(100,2.3);
  const [latest,first] = ui.pixelCards.children;
  assert.match(latest.children[1].children[0].textContent,/100\/100/);
  const [preview,label] = first.children;
  assert.match(label.textContent,/Alertă vizuală de verificat/);
  assert.match(label.children[0].textContent,/66\/100.*00:02,123/);
  assert.equal(preview.stamp,2);
  const [x,y,w,h]=preview.box;
  assert.ok(x<320*preview.width/960 && x+w>320*preview.width/960);
  assert.ok(y<220*preview.height/540 && y+h>220*preview.height/540);
  first.onclick();
  assert.ok(ui.pixelDialog.open);
  assert.equal(ui.pixelPhoto.frame,samples[1].frame);
  assert.equal(ui.pixelPhoto.box,undefined);
  assert.equal(ui.items.children.length+ui.suggestions.children.length,0);
  assert.deepEqual(window.voostExport().events,[]);
  ui.pixelDialog.close();
  assert.equal(ui.pixelPhoto.width,0);
  await toggle(false);
  assert.equal(ui.pixelCards.children.length,0);
});

test('only four photos survive, and expiry closes a detail even while paused',async t=>{
  const {ui,video,file,toggle,frame} = await monitor(t);
  t.mock.timers.enable({apis:['setTimeout']});
  file();
  await toggle(true);
  await ui.play.onclick();
  video.scores=[78];
  for (let i=0;i<5;i++) frame(100,i/10);
  assert.deepEqual(ui.pixelCards.children.map(card=>card.children[0].stamp),[5,4,3,2]);
  ui.play.onclick();
  ui.pixelCards.children[0].onclick();
  t.mock.timers.tick(59_999);
  assert.ok(ui.pixelDialog.open);
  t.mock.timers.tick(1);
  assert.equal(ui.pixelDialog.open,false);
  assert.equal(ui.pixelPhoto.width,0);
  assert.equal(ui.pixelCards.children.length,0);
});

test('pause, interruption, reframing and a fresh session break continuity',async t=>{
  const {ui,video,file,toggle,frame,resets,samples} = await monitor(t);
  file();
  await toggle(true);
  await ui.play.onclick();
  video.scores=[88];
  frame(100,.1);
  function breaks(action) {
    const before=resets.mock.callCount();
    action();
    assert.ok(resets.mock.callCount()>before);
  }
  breaks(()=>ui.play.onclick());
  await ui.play.onclick();
  frame(100,.2);
  for (const event of ['waiting','seeking','stalled']) {
    breaks(()=>video.dispatchEvent(new Event(event)));
  }
  ui.zoom.valueAsNumber=2;
  breaks(()=>ui.zoom.oninput());
  breaks(()=>frame(901));
  frame(100,1.3);
  assert.equal(samples.length,3);
  ui.pixelCards.children[0].onclick();
  breaks(file);
  assert.equal(ui.pixelCards.children.length,0);
  assert.equal(ui.pixelDialog.open,false);
  ui.demo.onclick();
  assert.ok(ui.pixelBar.hidden && !ui.pixelEnabled.checked);
});

test('camera uses presented media time and suspends the analyzer during device zoom',async t=>{
  const {ui,video,toggle,frame,resets,samples} = await monitor(t);
  ui.camera.onclick();
  assert.equal(ui.pixelBar.hidden,false);
  assert.equal(ui.pixelEnabled.checked,false);
  await toggle(true);
  await ui.play.onclick();
  video.scores=[81];
  frame(100,4.56789);
  const before=resets.mock.callCount();
  ui.cameraZoom.valueAsNumber=2;
  const zoom=ui.cameraZoom.onchange();
  assert.ok(resets.mock.callCount()>before);
  frame(100,4.7);
  await zoom;
  frame(100,4.8);
  assert.deepEqual(samples.map(s=>s.ms),[4.56789*1000,4800]);
  assert.equal(ui.pixelCards.children.length,2);
  await toggle(false);
  assert.equal(ui.pixelCards.children.length,0);
  assert.deepEqual(window.voostExport().events,[]);
});

for (const failure of ['missing','analysis','remote']) {
  test('ordinary monitoring continues after optional failure · '+failure,async t=>{
    const {ui,video,file,toggle,frame,imports,pose} = await monitor(t,{missing:failure==='missing'});
    file();
    video.fail=failure==='analysis';
    if (failure==='remote') location.origin='https://invalid.example';
    await toggle(true);
    await ui.play.onclick();
    frame(0,0);
    frame(100,.1);
    assert.equal(imports.length,failure==='remote' ? 0 : 1);
    assert.equal(ui.pixelEnabled.checked,false);
    assert.match(ui.pixelStatus.textContent,/indisponibil/);
    assert.equal(pose.mock.callCount(),2);
    assert.deepEqual(window.voostExport().events,[]);
  });
}

test('a late import cannot reactivate the mode after a source switch',async t=>{
  const {ui,file,toggle,frame,samples} = await monitor(t);
  file();
  const pending=toggle(true);
  ui.demo.onclick();
  await pending;
  ui.camera.onclick();
  await ui.play.onclick();
  frame(0,3);
  assert.equal(ui.pixelEnabled.checked,false);
  assert.equal(ui.pixelStatus.textContent,'Oprit');
  assert.equal(samples.length,0);
});

test('only the independent 1.2 s gesture enters the existing journal and export',async t=>{
  const reports=[];
  t.mock.method(ArchiveRun,'notice',()=>()=>{});
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    const {report}=JSON.parse(options.body);
    reports.push(report);
    return Response.json({id:'sim',bytes:0,archive:'saved',status:report.status});
  });
  const {ui,video,file,toggle,frame} = await monitor(t,{archive:true});
  file();
  await toggle(true);
  await ui.play.onclick();
  video.poses=[{crown:[320,204],span:120,shoulders:[[260,300],[380,300]],
    arms:[[280,217],[360,217],[353,143],[287,143]]}];
  for (let i=0;i<=12;i++) {
    video.scores=i===0 || i===12 ? [93] : [];
    frame(i ? 100 : 0,i/10);
  }
  video.currentTime=1.2;
  video.onended();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(ui.pixelCards.children.length,2);
  assert.deepEqual(window.voostExport().events.map(e=>e.frame_ms),[1200]);
  assert.deepEqual(reports.at(-1).events.map(e=>e.frame_ms),[1200]);
  assert.doesNotMatch(JSON.stringify(reports),/pixel|quality|score|points/i);
});
