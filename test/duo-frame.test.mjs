import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PoseControl} from '../vision.js';

const current = () => true;
const video = {videoWidth:1001,videoHeight:751,width:320,height:180};
const monitor = {width:960,height:720};

function fixture(t,{source='camera',mobile=false,href='http://localhost:8796/'}={}) {
  const checkbox = () => ({parentElement:{hidden:true},disabled:true,checked:true});
  const duo = checkbox(), torso = checkbox();
  const nodes = {source:{dataset:{source}},torsoFrame:torso,duoFrame:duo};
  globalThis.location = new URL(href);
  globalThis.window = new EventTarget();
  const draws=[], fills=[], apis=[], gpu=[];
  globalThis.document = {
    getElementById:id=>nodes[id],
    createElement:()=>({getContext(type) {
      if (type==='webgl2') {
        const gl = {getParameter:()=>'Intel',isContextLost:()=>false,loseContext:t.mock.fn(),getExtension:()=>gl};
        gpu.push(gl);
        return gl;
      }
      return {canvas:this,
        drawImage(...args) { draws.push([this.canvas,...args]); },
        fillRect(...args) { fills.push([this.canvas,this.fillStyle,...args]); },
      };
    }}),
  };
  t.mock.getter(globalThis,'navigator',()=>({userAgentData:{mobile}}));
  t.mock.method(globalThis,'fetch',async url=>new Response(url.pathname));
  const digest=t.mock.method(crypto.subtle,'digest',async (algorithm,bytes)=>{
    assert.equal(algorithm,'SHA-256');
    assert.equal(new TextDecoder().decode(bytes),'/pose-heavy.task');
    return Buffer.from('64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b','hex');
  });
  const select = {options:['auto','full','heavy','lite'].map(value=>({value}))};
  const status = {dataset:{}};
  const pose = new PoseControl(select,status,async config=>{
    const api={config,landmarks:[],calls:[],close:t.mock.fn(),
      detectForVideo(input,stamp) {
        this.calls.push({input,stamp});
        return {landmarks:this.landmarks};
      },
    };
    apis.push(api);
    return api;
  });
  t.after(()=>{
    pose.close();
    delete globalThis.document;
    delete globalThis.location;
    delete globalThis.window;
  });
  pose.setState('ready');
  function start(active=current) {
    duo.checked=true;
    pose.setState('loading');
    return pose.load(active);
  }
  return {pose,select,status,duo,torso,nodes,start,apis,gpu,draws,fills,digest};
}

test('opening Camera or Video offers mutually exclusive Auto options before loading',t=>{
  const {pose,select,duo,torso,nodes,status}=fixture(t,{source:'demo'});
  assert.equal(duo.checked,false);
  assert.equal(duo.parentElement.hidden,true);
  for (const source of ['camera','video']) {
    nodes.source.dataset.source=source;
    pose.setState('ready');
    assert.equal(select.value,'auto');
    assert.equal(duo.parentElement.hidden,false);
    assert.equal(duo.hidden,false);
    assert.equal(duo.disabled,false);
    torso.checked=true;
    duo.checked=true;
    duo.onchange();
    assert.equal(torso.checked,false);
    assert.match(status.textContent,/2 persoane/);
    torso.checked=true;
    torso.onchange();
    assert.equal(duo.checked,false);
    assert.match(status.textContent,/1 persoană/);
    for (const mode of ['lite','heavy','full']) {
      select.value=mode;
      select.onchange();
      assert.equal(duo.parentElement.hidden,true);
      assert.equal(duo.disabled,true);
    }
    select.value='auto';
    select.onchange();
  }
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const bar=html.match(/<div id="poseBar"[^>]*>([\s\S]*?)<\/div>/)[1];
  assert.match(bar,/<input id="torsoFrame"[^>]*>[^<]*<\/label>\s*<label for="duoFrame"[^>]*hidden[^>]*>\s*<input id="duoFrame" type="checkbox"[^>]*disabled>\s*Două persoane · stânga și dreapta\s*<\/label>/);
  assert.doesNotMatch(bar.match(/<input id="duoFrame"[^>]*>/)[0],/\bchecked\b/);
});

test('two verified foreground trackers stay locked through pause and both close on stop',async t=>{
  const {start,pose,duo,torso,status,apis,gpu,digest}=fixture(t);
  const loading=start();
  assert.equal(duo.disabled,true);
  await loading;
  assert.equal(pose.model.variant,'heavy');
  assert.equal(pose.model.focus,false);
  assert.equal(pose.model.duo,true);
  assert.equal(apis.length,2);
  assert.notEqual(apis[0].config.canvas,apis[1].config.canvas);
  assert.equal(digest.mock.callCount(),2);
  for (const {config,calls} of apis) {
    assert.equal(config.baseOptions.delegate,'GPU');
    assert.equal(config.runningMode,'VIDEO');
    assert.equal(config.numPoses,1);
    assert.equal(config.minPoseDetectionConfidence,.32);
    assert.equal(config.minPosePresenceConfidence,.5);
    assert.equal(config.minTrackingConfidence,.5);
    assert.deepEqual(calls.map(c=>c.stamp),[0]);
  }
  for (const phase of ['playing','paused']) {
    pose.setState(phase);
    assert.equal(duo.checked,true);
    assert.equal(duo.hidden,false);
    assert.equal(duo.disabled,true);
    assert.equal(torso.disabled,true);
    assert.match(status.textContent,/Heavy GPU.*2 persoane/);
    assert.doesNotMatch(status.textContent,/1 persoană|4 persoane/);
  }
  pose.close();
  pose.setState('stopped');
  assert.equal(duo.disabled,false);
  assert.deepEqual(apis.map(api=>api.close.mock.callCount()),[1,1]);
  assert.deepEqual(gpu.map(gl=>gl.loseContext.mock.callCount()),[1,1]);
});

function body(center=.5,span=.25) {
  const points=[];
  for (const [i,dx,y] of [[11,-.5,.4],[12,.5,.4],[13,-.42,.3],[14,.42,.3],[15,.23,.22],[16,-.23,.22]]) {
    points[i]=Object.freeze({x:center+span*dx,y,z:-.2,visibility:.99,presence:.95});
  }
  return points;
}

test('one snapshot feeds two unscaled padded crops, then both poses share monitor coordinates and time',async t=>{
  const {start,pose,apis,draws,fills}=fixture(t,{source:'video'});
  await start();
  const centers=[.42,.58];
  for (const [i,api] of apis.entries()) api.landmarks=[body(centers[i])];
  const result=pose.run(video,.1234,monitor);
  const snapshot=draws[0][0];
  assert.deepEqual([snapshot.width,snapshot.height],[1001,751]);
  assert.deepEqual(draws[0],[snapshot,video,0,0,1001,751]);
  assert.equal(draws.length,3);
  assert.equal(result.people,2);
  assert.equal(result.poses.length,2);
  assert.notEqual(apis[0].calls[1].input,apis[1].calls[1].input);
  for (const [i,api] of apis.entries()) {
    const {input,stamp}=api.calls[1], offset=i*410;
    assert.equal(stamp,123);
    assert.deepEqual([input.width,input.height],[591,1390]);
    assert.deepEqual(draws[i+1],[input,snapshot,offset,0,591,751,0,188,591,751]);
    assert.deepEqual(fills[2+i*2],[input,'#353535',0,0,591,188]);
    assert.deepEqual(fills[3+i*2],[input,'#353535',0,939,591,451]);
    for (let j=11;j<=16;j++) {
      const original=api.landmarks[0][j], p=result.landmarks[i][j];
      assert.ok(Math.abs(p.x-(offset+original.x*591)/1001)<1e-12);
      assert.ok(Math.abs(p.y-(original.y*1390-188)/751)<1e-12);
      assert.ok(Math.abs(p.z-original.z*591/1001)<1e-12);
      assert.equal(p.visibility,original.visibility);
      assert.equal(p.presence,original.presence);
    }
    assert.equal(result.poses[i].multiple,true);
    const shoulder=result.landmarks[i][11];
    assert.deepEqual(result.poses[i].shoulders[0],[shoulder.x*960,shoulder.y*720]);
  }
  apis[0].landmarks=[];
  assert.equal(pose.run(video,.1234,monitor).people,1);
  assert.equal(draws.filter(([,src])=>src===video).length,2);
  assert.deepEqual(apis.map(api=>api.calls.at(-1).stamp),[124,124]);
  pose.close();
  for (const canvas of [snapshot,...apis.map(api=>api.calls[1].input)]) {
    assert.deepEqual([canvas.width,canvas.height],[0,0]);
  }
});

test('only the owning half accepts the shoulders, with no extrapolated or padded joints',async t=>{
  const {start,pose,apis}=fixture(t);
  await start();
  const [left,right]=apis, frame={width:1000,height:500};
  const run=()=>pose.run(frame,1,monitor);
  const a=body(), b=body();
  a[15]={...a[15],x:1.04};
  b[16]={...b[16],x:-.04};
  a[17]={...a[15],x:.5,y:.75};
  left.landmarks=[a];
  right.landmarks=[b];
  const result=run();
  assert.equal(result.landmarks[0][15],null);
  assert.equal(result.landmarks[0][17],null);
  assert.equal(result.landmarks[1][16],null);
  assert.equal(result.poses.length,0);
  // Both trackers see the same participant in the overlap, first left then right.
  for (const center of [485,500,515]) {
    left.landmarks=[body(center/590,.1)];
    right.landmarks=[body((center-410)/590,.1)];
    left.landmarks[0][0]={x:.3,y:(125+80)/925};
    const {people,landmarks}=run();
    assert.equal(people,1);
    assert.equal(Boolean(landmarks[0][0]),center<500);
  }
  left.landmarks=[body(.93,.1)];
  right.landmarks=[body(.07,.1)];
  assert.deepEqual(run(),{people:0,landmarks:[],poses:[]});
  left.landmarks=[body()];
  left.landmarks[0][12]={x:1.01,y:.4};
  right.landmarks=[body(),body()];
  assert.equal(run().people,0);
});

test('one side can reacquire without feeding its black frame or old timestamps to the other',async t=>{
  const {start,pose,apis,nodes,duo}=fixture(t);
  await start();
  for (let i=1;i<=5;i++) {
    apis[0].landmarks=[i===1 ? body() : body(.08,.02)];
    apis[1].landmarks=[body()];
    assert.equal(pose.run(video,i/10,monitor).people,2);
  }
  assert.deepEqual(apis.map(api=>api.calls.map(c=>c.stamp)),[[0,100,200,300,400,499,500],[0,100,200,300,400,500]]);
  assert.equal(apis[0].calls[5].input,apis[0].calls[0].input);
  pose.close();
  nodes.source.dataset.source='demo';
  pose.setState('ready');
  assert.equal(duo.checked,false);
  nodes.source.dataset.source='video';
  pose.setState('ready');
  await start();
  assert.equal(pose.run(video,0,monitor).people,0);
  assert.deepEqual(apis.slice(2).map(api=>api.calls.map(c=>c.stamp)),[[0,1],[0,1]]);
});

for (const [label,settings] of [
  ['mobile',{mobile:true}],['demo',{source:'demo'}],
  ['DJI query',{href:'http://127.0.0.1:8797/?drone=1'}],
  ['DJI hash',{href:'http://localhost:8796/#drone'}],
  ['DJI page',{drone:true}],
]) {
  test(label+' disarms even a stale duo selection',async t=>{
    const {pose,duo,apis,start}=fixture(t,settings);
    if (settings.drone) document.documentElement={dataset:{drone:'1'}};
    pose.setState('ready');
    assert.equal(duo.hidden,true);
    await start();
    assert.equal(duo.checked,false);
    assert.equal(apis.length,1);
    assert.ok(!pose.model.duo);
    pose.run(video,1,monitor);
    assert.equal(apis[0].calls.at(-1).input,video);
  });
}

test('disarming a running duo on the DJI route stops both trackers before the next snapshot',async t=>{
  const {start,pose,duo,apis,draws}=fixture(t);
  await start();
  location.hash='#drone';
  window.dispatchEvent(new Event('hashchange'));
  assert.equal(duo.hidden,true);
  assert.equal(duo.checked,false);
  assert.throws(()=>pose.run(video,1,monitor));
  assert.equal(draws.length,0);
  assert.deepEqual(apis.map(api=>api.close.mock.callCount()),[1,1]);
});

test('a failed second creation releases the first tracker and both GPU contexts',async t=>{
  const {pose,apis,gpu,start}=fixture(t);
  const create=pose.create;
  pose.create=async config=>{
    if (config.baseOptions.delegate==='GPU' && apis.length===1) throw Error('right');
    return create(config);
  };
  await start();
  assert.deepEqual(apis.map(api=>api.config.baseOptions.delegate),['GPU','CPU']);
  assert.equal(apis[0].close.mock.callCount(),1);
  assert.deepEqual(gpu.map(gl=>gl.loseContext.mock.callCount()),[1,1]);
  assert.equal(pose.model.variant,'lite');
});

test('second warm-up failure closes both GPU models before a visible Lite fallback',async t=>{
  const {pose,apis,start,duo,status}=fixture(t);
  const create=pose.create;
  pose.create=async config=>{
    if (config.baseOptions.delegate==='CPU') assert.deepEqual(apis.map(api=>api.close.mock.callCount()),[1,1]);
    const api=await create(config);
    if (apis.length===2) api.detectForVideo=()=>{throw Error('warmup');};
    return api;
  };
  await start();
  pose.setState('playing');
  assert.equal(duo.hidden,true);
  assert.equal(duo.checked,false);
  assert.equal(pose.model.variant,'lite');
  assert.equal(status.dataset.warn,'true');
  assert.match(status.textContent,/Activ · Lite CPU.*Heavy GPU/);
  pose.run(video,1,monitor);
  assert.equal(apis[2].calls[0].input,video);
});

test('second inference failure discards the frame and requires a fresh Lite run',async t=>{
  const {pose,apis,start,status,select}=fixture(t);
  await start();
  apis[0].landmarks=[body()];
  apis[1].detectForVideo=()=>{throw Error('right');};
  assert.throws(()=>pose.run(video,1,monitor),/right/);
  assert.deepEqual(apis.map(api=>api.close.mock.callCount()),[1,1]);
  pose.close();
  pose.setState('stopped');
  assert.equal(select.value,'lite');
  assert.match(status.textContent,/Repornește.*Lite CPU/);
  await pose.load(current);
  assert.equal(pose.model.variant,'lite');
  assert.equal(pose.run(video,1,monitor).people,0);
});

test('reset during the second initialization leaves no tracker or stale Lite retry',async t=>{
  const {pose,apis,start,status}=fixture(t);
  let active=true;
  const create=pose.create;
  pose.create=async config=>{
    const api=await create(config);
    if (apis.length===2) active=false;
    return api;
  };
  await start(()=>active);
  assert.ok(!pose.model);
  assert.equal(status.dataset.warn,'false');
  assert.deepEqual(apis.map(api=>api.close.mock.callCount()),[1,1]);
});
