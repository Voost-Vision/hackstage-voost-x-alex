import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PoseControl} from '../vision.js';

const current = () => true;
const video = Object.freeze({videoWidth:1280,videoHeight:721,width:320,height:180});
const screen = Object.freeze({width:960,height:540});

function fixture(t,{source='camera',href='http://localhost:8796/',mobile=false,gpu=true}={}) {
  const row = {hidden:true}, box = {disabled:true,parentElement:row};
  const nodes = {torsoFrame:box,source:{dataset:{source}}};
  const calls = [], draws = [], fills = [], contexts = [];
  const gl = {getExtension:()=>({}),getParameter:()=>'Intel',isContextLost:()=>false};
  globalThis.location = new URL(href);
  globalThis.window = new EventTarget();
  globalThis.document = {
    getElementById:id=>nodes[id],
    createElement() {
      return {getContext(type) {
        if (type==='webgl2') return gpu ? gl : null;
        const ctx = {
          canvas:this, setTransform(){},
          fillRect(...rect) { fills.push([this.canvas,this.fillStyle,...rect]); },
          drawImage(...args) { draws.push([this.canvas,...args]); },
        };
        contexts.push(ctx);
        return ctx;
      }};
    },
  };
  t.mock.getter(globalThis,'navigator',()=>({userAgentData:{mobile}}));
  t.mock.method(globalThis,'fetch',async url=>new Response(url.pathname));
  t.mock.method(crypto.subtle,'digest',async (_,bytes)=>Buffer.from(
    new TextDecoder().decode(bytes)==='/pose-full.task'
      ? '4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad'
      : '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b','hex'));
  const select = {options:['auto','full','lite','heavy'].map(value=>({value}))};
  const api = {
    landmarks:[],
    detectForVideo(input,stamp) {
      calls.push({input,stamp});
      return {landmarks:this.landmarks};
    },
    close(){},
  };
  const pose = new PoseControl(select,{dataset:{}},async config=>{
    api.config=config;
    return api;
  });
  t.after(()=>{
    pose.close();
    delete globalThis.location;
    delete globalThis.document;
    delete globalThis.window;
  });
  pose.setState('ready');
  return {pose,select,box,row,nodes,api,calls,draws,fills,contexts};
}

test('Auto offers an unchecked close-up option only for camera and local video, locked with the model',async t=>{
  const {pose,select,box,row,nodes}=fixture(t,{source:'demo'});
  assert.equal(select.value,'auto');
  assert.equal(row.hidden,true);
  assert.equal(box.checked,false);
  for (const source of ['camera','video']) {
    nodes.source.dataset.source=source;
    pose.setState('ready');
    assert.equal(row.hidden,false);
    assert.equal(box.disabled,false);
    box.checked=true;
    pose.setState('loading');
    assert.equal(box.disabled,true);
    await pose.load(current);
    for (const state of ['playing','paused']) {
      pose.setState(state);
      assert.equal(row.hidden,false);
      assert.equal(box.disabled,true);
      assert.equal(box.checked,true);
    }
    pose.close();
    pose.setState('stopped');
    assert.equal(box.disabled,false);
  }
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const bar=html.match(/<div id="poseBar"[^>]*>([\s\S]*?)<\/div>/)[1];
  assert.match(bar,/<label[^>]*hidden[^>]*>\s*<input id="torsoFrame" type="checkbox"[^>]*>\s*Prim-plan cu pumnii închiși\s*<\/label>/);
  assert.doesNotMatch(bar.match(/<input id="torsoFrame"[^>]*>/)[0],/\bchecked\b/);
  assert.equal(bar.match(/<option /g).length,4);
});

test('only the Auto input grows below the frame, with every joint restored before monitor conversion',async t=>{
  const {pose,box,api,calls,draws,fills,contexts}=fixture(t);
  box.checked=true;
  pose.setState('loading');
  await pose.load(current);
  pose.setState('playing');
  assert.equal(api.config.numPoses,1);
  assert.equal(contexts.length,1);
  const paddedHeight=1154; // round(721 * 1.6)
  const points=Array.from({length:33},(_,i)=>({
    x:i/32,y:(i-1)/32,z:-i/16,visibility:.2,presence:.84,
  }));
  const joints=[[400,360],[560,360],[420,216],[540,216],[515,128],[445,128]];
  joints.forEach(([x,y],i)=>Object.assign(points[11+i],{x:x/960,y:y/540,visibility:.99}));
  api.landmarks=[points.map(p=>Object.freeze({...p,y:p.y*721/paddedHeight}))];
  const result=pose.run(video,.1234,screen);
  const [warmup,first]=calls;
  const pad=first.input;
  assert.notEqual(pad,video);
  assert.notEqual(pad,warmup.input);
  assert.notEqual(pad,api.config.canvas);
  assert.deepEqual([pad.width,pad.height],[1280,paddedHeight]);
  assert.deepEqual(draws,[[pad,video,0,0,1280,721]]);
  assert.deepEqual(fills.at(-1),[pad,'#353535',0,721,1280,433]);
  assert.deepEqual(calls.map(c=>c.stamp),[0,123]);
  assert.equal(result.poses.length,1);
  for (const [i,p] of result.landmarks[0].entries()) {
    assert.ok(Math.abs(p.y-points[i].y)<1e-12);
    assert.deepEqual({...p,y:points[i].y},points[i]);
  }
  for (const [i,[x,y]] of [...result.poses[0].shoulders,...result.poses[0].arms].entries()) {
    assert.deepEqual([Math.round(x),Math.round(y)],joints[i]);
  }
  api.landmarks=[[{x:.22,y:.9,z:-.3}],[],[null,{x:.9,y:-.1}]];
  const crop={width:800,height:450};
  const next=pose.run(crop,.1234,screen);
  assert.equal(calls.at(-1).input,pad);
  assert.equal(calls.at(-1).stamp,124);
  assert.deepEqual([pad.width,pad.height],[800,720]);
  assert.deepEqual(fills.at(-1),[pad,'#353535',0,450,800,270]);
  assert.deepEqual(next.landmarks,[[{x:.22,y:.9*1.6,z:-.3}],[],[null,{x:.9,y:-.1*1.6}]]);
  assert.equal(contexts.length,2);
  pose.close();
  assert.deepEqual([pad.width,pad.height],[0,0]);
});

test('local video uses restored shoulders for reacquisition and keeps the black retry frame separate',async t=>{
  const {pose,box,api,calls}=fixture(t,{source:'video'});
  box.checked=true;
  await pose.load(current);
  for (let i=1;i<=5;i++) {
    const span=i===1 ? .2 : .02;
    const points=[];
    // At .55 in the extended image the shoulders are near the ORIGINAL bottom edge.
    for (const sign of [-1,1]) points[sign<0 ? 11 : 12]={x:.5+sign*span/2,y:i===1 ? .4 : .55,visibility:1};
    api.landmarks=[points];
    pose.run(video,i/10,screen);
  }
  assert.deepEqual(calls.map(c=>c.stamp),[0,100,200,300,400,499,500]);
  assert.equal(calls[5].input,calls[0].input);
  assert.equal(calls[5].input.height,256);
  assert.equal(calls[6].input,calls[1].input);
  assert.equal(calls[6].input.height,1154);
});

test('standard Auto, portrait and square pass the original frame and landmarks through unchanged',async t=>{
  const {pose,box,api,calls,draws,contexts}=fixture(t);
  api.landmarks=[[{x:.2,y:.6,z:.4}]];
  await pose.load(current);
  const check=frame=>{
    assert.equal(pose.run(frame,1,screen).landmarks,api.landmarks);
    assert.equal(calls.at(-1).input,frame);
  };
  check(video);
  assert.equal(contexts.length,1);
  pose.close();
  pose.setState('ready');
  box.checked=true;
  await pose.load(current);
  check({videoWidth:540,videoHeight:960,width:960,height:540});
  check({width:512,height:512});
  assert.equal(contexts.length,2);
  assert.deepEqual(draws,[]);
  pose.run(video,2,screen);
  check({width:400,height:600});
  assert.equal(draws.length,1);
});

for (const [name,settings,mode,variant] of [
  ['group',{},'heavy','heavy'],
  ['Lite',{},'lite','lite'],
  ['Full',{},'full','full'],
  ['phone',{mobile:true},'auto','lite'],
  ['remote host',{href:'http://example.test/'},'auto','lite'],
  ['CPU fallback',{gpu:false},'auto','lite'],
  ['demo',{source:'demo'},'auto','heavy'],
  ['DJI fragment',{href:'http://localhost:8796/#drone'},'auto','heavy'],
  ['DJI query',{href:'http://127.0.0.1:8797/?drone=1'},'auto','heavy'],
  ['DJI root',{drone:'documentElement'},'auto','heavy'],
  ['DJI body',{drone:'body'},'auto','heavy'],
]) {
  test(name+' cannot enable the extra input, even with a stale checkbox',async t=>{
    const {pose,box,row,select,api,calls,fills}=fixture(t,settings);
    if (settings.drone) document[settings.drone]={dataset:{drone:'1'}};
    if (settings.mobile) assert.equal(select.value,'lite');
    select.value=mode;
    select.onchange();
    if (settings.gpu!==false) assert.equal(row.hidden,true);
    box.checked=true;
    await pose.load(current);
    pose.setState('playing');
    assert.equal(row.hidden,true);
    assert.equal(box.disabled,true);
    assert.equal(box.checked,false);
    assert.equal(pose.model.variant,variant);
    assert.equal(api.config.numPoses,variant==='lite' || mode==='heavy' ? 4 : 1);
    api.landmarks=[[{x:.25,y:.75,z:.5}]];
    const {landmarks}=pose.run(video,1,screen);
    const input=calls.at(-1).input;
    if (mode==='full') {
      assert.equal(input,calls[0].input);
      assert.equal(input.height,721);
      assert.deepEqual(landmarks,[[{x:.75,y:.75,z:.5}]]);
    } else {
      assert.equal(input,video);
      assert.equal(landmarks,api.landmarks);
    }
    assert.ok(!fills.some(([,color])=>color==='#353535'));
  });
}

test('entering #drone while active hides and disarms the option immediately',async t=>{
  const {pose,box,row,calls}=fixture(t);
  box.checked=true;
  await pose.load(current);
  pose.setState('playing');
  location.hash='#drone';
  window.dispatchEvent(new Event('hashchange'));
  assert.equal(row.hidden,true);
  assert.equal(box.checked,false);
  pose.run(video,1,screen);
  assert.equal(calls.at(-1).input,video);
});

test('absent source metadata or incomplete optional controls leave standard Auto usable',async t=>{
  const {pose,box,nodes,calls}=fixture(t);
  delete box.parentElement;
  delete nodes.source;
  pose.setState('ready');
  assert.equal(box.hidden,true);
  assert.equal(box.disabled,true);
  await pose.load(current);
  pose.run(video,1,screen);
  assert.equal(calls.at(-1).input,video);
});

test('a late route change during warm-up cannot silently re-enable a cleared option',async t=>{
  const {pose,box,calls}=fixture(t);
  box.checked=true;
  pose.setState('loading');
  const ready=pose.load(current);
  for (const hash of ['#drone','']) {
    location.hash=hash;
    window.dispatchEvent(new Event('hashchange'));
  }
  await ready;
  pose.setState('playing');
  assert.equal(box.checked,false);
  pose.run(video,1,screen);
  assert.equal(calls.at(-1).input,video);
});
