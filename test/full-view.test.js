import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PoseControl} from '../vision.js';
import {Detector} from '../detector.js';
import {armChains} from '../hands.js';
import {handEvidence} from '../hand-evidence.js';

const current = () => true;
const bytes = Uint8Array.of(8,9,10);
const fullHash = '4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad';
const frame = Object.freeze({width:1024,height:1024});
const monitor = Object.freeze({width:512,height:512});

function fixture(t,{href='http://localhost:8796/',mobile=false,renderer='Intel',failure}={}) {
  const requests=[], configs=[], draws=[], calls=[], released=[];
  const gl = {
    getExtension:name => name === 'WEBGL_lose_context'
      ? {loseContext:()=>released.push('context')} : {UNMASKED_RENDERER_WEBGL:1},
    getParameter:()=>renderer, isContextLost:()=>false,
  };
  const ctx = {
    setTransform(...args) { this.transform=args; },
    drawImage(source,...rect) {
      draws.push({source,rect,transform:this.transform,operation:this.globalCompositeOperation});
    },
  };
  globalThis.document = {createElement() {
    return {getContext(type) {
      if (type==='webgl2') return renderer ? gl : null;
      if (type==='2d' && failure!=='canvas') { ctx.canvas=this; return ctx; }
      return null;
    }};
  }};
  globalThis.location = new URL(href);
  t.after(()=>{ delete globalThis.location; delete globalThis.document; });
  t.mock.getter(globalThis,'navigator',()=>({userAgentData:{mobile}}));
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    requests.push({url:url.href,options});
    return new Response(bytes,{status:failure==='missing' ? 404 : 200});
  });
  const digest = t.mock.method(crypto.subtle,'digest',async (algorithm,input)=>{
    assert.equal(algorithm,'SHA-256');
    assert.deepEqual(input,bytes);
    return Uint8Array.from(Buffer.from(failure==='digest' ? '00'.repeat(32) : fullHash,'hex')).buffer;
  });
  const select={options:['auto','full','lite','heavy'].map(value=>({value}))}, status={dataset:{}};
  const api = {
    landmarks:[],
    detectForVideo(input,stamp) {
      calls.push({input,stamp,width:input.width,height:input.height});
      if (failure==='warmup') throw Error('warmup');
      return {landmarks:this.landmarks};
    },
    close() { released.push('model'); },
  };
  const pose = new PoseControl(select,status,async config=>{
    configs.push(config);
    if (failure==='init' && config.baseOptions.delegate==='GPU') throw Error('init');
    if (config.baseOptions.delegate==='CPU') return {
      detectForVideo(input,stamp) { calls.push({input,stamp}); return {landmarks:[]}; },
      close() { released.push('cpu'); },
    };
    return api;
  });
  t.after(()=>pose.close());
  function load(active=current) {
    select.value='full';
    select.onchange();
    pose.setState('loading');
    return pose.load(active);
  }
  return {pose,load,select,status,requests,digest,configs,gl,ctx,draws,calls,released,api};
}

test('Full is optional, verified and warmed up privately with the Auto one-person settings',async t=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const selector=html.match(/<select id="poseMode"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(selector,/<option value="full">Full GPU · prim-plan<\/option>/);
  const {pose,load,select,status,requests,digest,configs,ctx,draws,calls,released}=fixture(t);
  assert.equal(select.value,'auto');
  assert.equal(requests.length,0);
  await load();
  assert.equal(digest.mock.callCount(),1);
  assert.deepEqual(requests,[{url:'http://localhost:8796/pose-full.task',
    options:{mode:'same-origin',redirect:'error',cache:'no-store'}}]);
  assert.deepEqual(configs,[{canvas:configs[0].canvas,baseOptions:{delegate:'GPU',modelAssetBuffer:bytes},
    runningMode:'VIDEO',numPoses:1,minPoseDetectionConfidence:.32,minPosePresenceConfidence:.5,minTrackingConfidence:.5}]);
  assert.notEqual(configs[0].canvas,ctx.canvas);
  assert.deepEqual(calls,[{input:ctx.canvas,stamp:0,width:256,height:256}]);
  assert.equal(draws.length,0);
  assert.match(status.textContent,/Pregătire · Full GPU/);
  pose.setState('playing');
  assert.match(status.textContent,/^Activ · Full GPU.*Prim-plan · 1 persoană$/);
  assert.equal(status.dataset.warn,'false');
  pose.setState('paused');
  assert.match(status.textContent,/^Pauză · Full GPU/);
  assert.equal(select.disabled,true);
  await pose.load(current);
  assert.equal(configs.length,1);
  pose.close();
  assert.deepEqual(released,['model','context']);
  assert.equal(ctx.canvas.width,0);
  assert.equal(ctx.canvas.height,0);
});

test('one reflected copy per native or cropped frame, including disappearance and return after resizing',async t=>{
  const {pose,load,api,ctx,draws,calls}=fixture(t,{href:'http://127.0.0.1:8796/'});
  await load();
  const video=Object.freeze({videoWidth:3840,videoHeight:2160,width:320,height:180});
  const crop={width:401,height:729};
  for (const [i,source] of [video,crop,crop,video].entries()) {
    const w=source.videoWidth ?? source.width, h=source.videoHeight ?? source.height;
    api.landmarks=i===1 ? [] : [[{x:.125,y:.375}]];
    const result=pose.run(source,0,monitor);
    assert.deepEqual(result.landmarks,i===1 ? [] : [[{x:.875,y:.375}]]);
    assert.equal(result.people,i===1 ? 0 : 1);
    assert.equal(draws[i].source,source);
    assert.deepEqual(draws[i],{source,rect:[0,0,w,h],transform:[-1,0,0,1,w,0],operation:'copy'});
    assert.equal(calls[i+1].input,ctx.canvas);
    assert.deepEqual(calls[i+1],{input:ctx.canvas,stamp:i+1,width:w,height:h});
    assert.notEqual(ctx.canvas,source);
    if (i===1) Object.assign(crop,{width:509,height:729});
  }
  assert.equal(draws.length,4);
  assert.equal(calls.length,5); // one blank warm-up, then four observations
});

test('all 33 landmarks retain depth and confidence on the original side, with no clipping or mutation',async t=>{
  const {pose,load,api}=fixture(t);
  await load();
  const points=Array.from({length:33},(_,i)=>Object.freeze({
    x:(i-1)/30,y:i/32,z:-i/16,visibility:i/34,presence:1-i/35,
  }));
  api.landmarks=[Object.freeze(points)];
  const [restored]=pose.run(frame,1).landmarks;
  assert.equal(restored.length,33);
  function check(index,source) {
    assert.deepEqual(restored[index],{...points[source],x:1-points[source].x});
  }
  check(0,0);
  for (let i=1;i<=3;i++) { check(i,i+3); check(i+3,i); }
  for (let i=7;i<=31;i+=2) { check(i,i+1); check(i+1,i); }
  assert.ok(restored[0].x>1 && restored[31].x<0);
  assert.equal(restored[4].x,1);
  assert.equal(restored[32].x,0);
  const partial=[];
  partial[12]={x:null,y:.5,visibility:1};
  partial[15]=null;
  partial[18]={x:.25,y:.75};
  api.landmarks=[partial];
  const [next]=pose.run(frame,2).landmarks;
  assert.ok(Number.isNaN(next[11].x));
  assert.equal(next[16],null);
  assert.equal(next[15],undefined);
  assert.deepEqual(next[17],{x:.75,y:.75});
});

test('off-centre crossed arms line up with unreflected hand evidence and monitor pixels',async t=>{
  const {pose,load,api}=fixture(t);
  await load();
  const points=[], hands=[];
  const point=(x,y)=>({x:x/512,y:y/512,visibility:.99,presence:.99});
  // The reflected model sees the crossing centred at 320. The monitor sees it at 192.
  for (const side of [0,1]) {
    const sign=side ? -1 : 1;
    points[11+side]=point(320+sign*64,300);
    points[13+side]=point(320+sign*48,240);
    points[15+side]=point(320-sign*32,160);
    points[23+side]=point(320+sign*48,440);
    for (const i of [17,19,21]) points[i+side]=point(320-sign*48,144);
    // Hands stay in the original crop, aligned with restored wrists 15 and 16.
    hands.push({handedness:side ? 'Right' : 'Left',score:.94,landmarks:
      Array.from({length:21},(_,i)=>i ? point(192-sign*48,144) : point(192-sign*32,160))});
  }
  api.landmarks=[points];
  const {poses,landmarks}=pose.run(frame,0,monitor);
  assert.equal(armChains(landmarks,monitor).length,2);
  assert.deepEqual(poses[0].shoulders,[[256,300],[128,300]]);
  assert.deepEqual(poses[0].hips,[[240,440],[144,440]]);
  assert.deepEqual(poses[0].arms,[[240,240],[144,240],[160,160],[224,160]]);
  assert.deepEqual(poses[0].hands.map(hand=>hand.centre),[[144,144],[240,144]]);
  points[15].visibility=.4;
  const uncertain=pose.run(frame,.1,monitor);
  assert.deepEqual(uncertain.poses,[]);
  assert.deepEqual(handEvidence(uncertain.landmarks,hands,512,512),poses);
  assert.equal(landmarks[0][16].visibility,.99);
});

test('one continuous X survives Full input size changes and keeps the original hold duration',async t=>{
  const {pose,load,api,calls}=fixture(t);
  await load();
  const points=[], detector=new Detector(), events=[];
  const joints=[[242,316],[142,316],[228,226],[156,226],[168,171],[216,171]];
  joints.forEach(([x,y],i)=>{points[i+11]={x:x/512,y:y/512,visibility:.99};});
  api.landmarks=[points];
  for (let i=0;i<20;i++) {
    const input=i<8 ? frame : monitor;
    const {poses}=pose.run(input,i/10,monitor);
    events.push(...detector.observe(poses,i/10).events);
  }
  assert.equal(calls.length,21);
  assert.deepEqual(events.map(event=>event.time),[1.2]);
  assert.deepEqual(events[0].points,[[356,226],[284,226],[296,171],[344,171]]);
});

for (const [failure,settings,warning,released] of [
  ['no WebGL',{renderer:null},/WebGL 2/,[]],
  ['software',{renderer:'Intel (software)'},/WebGL 2/,['context']],
  ['missing',{},/pose-full\.task/,['context']],
  ['digest',{},/SHA-256.*Full/,['context']],
  ['init',{},/Full GPU nu a pornit/,['context']],
  ['canvas',{},/Canvas 2D/,['model','context']],
  ['warmup',{},/Full GPU nu a pornit/,['model','context']],
]) {
  test('Full startup falls back to original Lite input and releases resources on '+failure,async t=>{
    const f=fixture(t,{failure,...settings});
    await f.load();
    f.pose.setState('playing');
    assert.deepEqual(f.released,released);
    assert.equal(f.select.value,'lite');
    assert.equal(f.status.dataset.warn,'true');
    assert.match(f.status.textContent,/^Activ · Lite CPU · max. 4 persoane/);
    assert.match(f.status.textContent,warning);
    const lite=f.configs.at(-1);
    assert.deepEqual(lite.baseOptions,{delegate:'CPU',modelAssetPath:'http://localhost:8796/pose.task'});
    assert.equal(lite.numPoses,4);
    assert.equal(lite.minPoseDetectionConfidence,.5);
    f.pose.run(frame,0);
    assert.equal(f.calls.at(-1).input,frame);
    assert.equal(f.draws.length,0);
  });
}

for (const settings of [{mobile:true},{href:'https://localhost:8796/'},{href:'http://192.168.1.1/'}]) {
  test('Full stays unavailable outside local laptop mode '+JSON.stringify(settings),async t=>{
    const {pose,load,select,requests,configs}=fixture(t,settings);
    assert.equal(select.value,'lite');
    const full=select.options.find(o=>o.value==='full');
    assert.ok(full.hidden && full.disabled);
    await load(); // even a forced selection cannot start Full
    assert.deepEqual(requests,[]);
    assert.deepEqual(configs.map(o=>o.baseOptions.delegate),['CPU']);
    assert.equal(pose.model.variant,'lite');
  });
}

test('a stale Full load releases the private model and canvas without replacing the session',async t=>{
  const {pose,load,configs,released,ctx}=fixture(t);
  await load(()=>false);
  assert.ok(!pose.model);
  assert.deepEqual(released,['model','context']);
  assert.equal(ctx.canvas.width,0);
  assert.equal(configs.length,1);
});

test('without SHA-256 Full skips the request and a failed Lite fallback never appears active',async t=>{
  const {pose,load,select,status,requests,released}=fixture(t);
  t.mock.getter(globalThis,'crypto',()=>undefined);
  pose.create=async config=>{
    assert.equal(config.baseOptions.delegate,'CPU');
    throw Error('Lite unavailable');
  };
  await assert.rejects(load(),/Lite unavailable/);
  pose.setState('stopped');
  assert.equal(select.disabled,false);
  assert.deepEqual(requests,[]);
  assert.deepEqual(released,['context']);
  assert.doesNotMatch(status.textContent,/Activ/);
  assert.match(status.textContent,/Lite CPU nu a pornit/);
});

for (const failure of ['copy','inference','context']) {
  test('Full '+failure+' failure interrupts the hold and starts Lite only on restart',async t=>{
    const {pose,load,api,ctx,gl,configs,calls,select,status,released}=fixture(t);
    await load();
    pose.setState('playing');
    if (failure==='copy') ctx.drawImage=()=>{throw Error('copy');};
    if (failure==='inference') api.detectForVideo=()=>{throw Error('inference');};
    if (failure==='context') gl.isContextLost=()=>true;
    assert.throws(()=>pose.run(frame,1),/copy|inference|WebGL/);
    pose.close();
    pose.setState('stopped');
    assert.equal(configs.length,1);
    assert.deepEqual(released,['model','context']);
    assert.equal(ctx.canvas.width,0);
    assert.equal(select.value,'lite');
    assert.match(status.textContent,/Full GPU s-a oprit.*Lite CPU/);
    pose.setState('ready');
    await pose.load(current);
    pose.setState('playing');
    pose.run(frame,0);
    assert.deepEqual(calls.at(-1),{input:frame,stamp:0});
    assert.match(status.textContent,/^Activ · Lite CPU · max. 4 persoane$/);
  });
}
