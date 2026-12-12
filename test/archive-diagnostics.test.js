import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ArchiveRun} from '../archive.js';
import {createArchive} from '../archive-store.js';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'voost-x-diagnostics-'));
  let handler;
  const server = createServer((req,res)=>handler(req,res));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const {port} = server.address(), origin = 'http://127.0.0.1:'+port;
  handler = createArchive(root,port);
  const send = globalThis.fetch;
  t.mock.method(globalThis,'fetch',(url,options)=>{
    assert.ok(url.startsWith('/api/tests'));
    return send(origin+url,{...options,headers:{origin,'Sec-Fetch-Site':'same-origin',...options.headers}});
  });
  const {MediaStream,MediaRecorder} = globalThis;
  t.after(async ()=>{
    Object.assign(globalThis,{MediaStream,MediaRecorder});
    await new Promise(resolve=>server.close(resolve));
    await rm(root,{recursive:true,force:true});
  });
  globalThis.MediaStream = class {};
  globalThis.MediaRecorder = class {
    static isTypeSupported() { return true; }
    start() { this.state='recording'; }
    stop() {
      this.state='inactive';
      this.ondataavailable({data:new Blob(['clip'])});
      this.onstop();
    }
  };
  let now=8000;
  t.mock.method(performance,'now',()=>now);
  const run = new ArchiveRun({source:'camera',settings:{zoom:1},elapsed:()=>0,notify(){}});
  t.after(()=>clearInterval(run.timer));
  run.camera({getVideoTracks:()=>[]});
  await run.queue;
  const read = file=>readFile(join(root,run.id,file),'utf8');
  function frame(ms,landmarks,active=[],visible=0) {
    now=8000+ms+120; // inference can finish in a later second
    run.analyzed(8000+ms,landmarks,{active,visible});
  }
  return {run,frame,read,report:async()=>JSON.parse(await read('session.json'))};
}

test('REC seconds include startup, gaps and peak holds without a manual mark or an alert',async t=>{
  const {run,frame,report}=await fixture(t);
  run.poseModel('lite',true);
  const pose=Array.from({length:17},()=>({visibility:.62,presence:.62,x:.25,y:.75}));
  frame(2100,[]);
  frame(2200,[pose,pose]);
  frame(2300,[pose],[],1);
  frame(2400,[pose]);
  pose[14].visibility=.61;
  frame(2500,[pose]);
  pose[15].presence=.61;
  frame(2600,[pose]);
  frame(2999,[pose,pose],[{held:.18,points:[1,2]},{held:.37}]);
  frame(5000,[]);
  await run.checkpoint();
  const pending=await report();
  await run.finish('stop',true);
  const saved=await report();
  assert.deepEqual(saved.diagnostics,pending.diagnostics);
  assert.deepEqual(saved.diagnostics,{
    pose_model:'lite-cpu',fallback_from:'heavy-gpu',first_frame_recording_ms:2100,truncated:false,
    seconds:[
      {recording_second:2,frames:7,x_active:1,max_hold_ms:370,approximate:{
        no_pose:1,multiple_poses:1,elbow_low:2,wrist_low:1,geometry_inactive:1,unvalidated:1}},
      {recording_second:5,frames:1,x_active:0,max_hold_ms:0,approximate:{
        no_pose:1,multiple_poses:0,elbow_low:0,wrist_low:0,geometry_inactive:0,unvalidated:0}},
    ],
  });
  assert.deepEqual([saved.manual_marks,saved.events,saved.errors],[[],[],[]]);
});

test('the archive rejects invalid diagnostics before replacing a journal, then accepts a legacy finish',async t=>{
  const {run,frame,report,read}=await fixture(t);
  run.poseModel('heavy',false);
  frame(1300,[]);
  await run.checkpoint();
  const original=await report();
  const update=body=>fetch('/api/tests/'+run.id+'/report',{
    method:'POST',headers:{'X-Voost-Archive':'1','Content-Type':'application/json'},
    body:JSON.stringify({report:body,bytes:0}),
  });
  for (const corrupt of [
    d=>d.note='private', d=>d.pose_model='unknown', d=>d.fallback_from='heavy-gpu',
    d=>d.first_frame_recording_ms=-1, d=>d.first_frame_recording_ms=2000,
    d=>d.seconds.push(d.seconds[0]), d=>d.seconds[0].points=[],
    d=>d.seconds[0].approximate.id=1, d=>d.seconds[0].approximate.elbow_low=1,
    d=>d.seconds[0].frames=1.5, d=>d.seconds[0].x_active=2,
    d=>d.seconds[0].max_hold_ms=1, d=>d.seconds[0]=null,
  ]) {
    const body=structuredClone(run.report);
    corrupt(body.diagnostics);
    assert.equal((await update(body)).status,400,String(corrupt));
  }
  assert.deepEqual(await report(),original);
  delete run.report.diagnostics;
  await run.finish('stop',true);
  assert.equal((await report()).archive,'saved');
  assert.equal(await read('camera.webm'),'clip');
});

test('an optional diagnostic rejected at finish cannot strand the recording or erase an analysis error',async t=>{
  const {run,report,read}=await fixture(t);
  run.poseModel('heavy',false);
  run.error('Analiza cadrului a eșuat');
  await run.checkpoint();
  const data=(await report()).diagnostics;
  assert.equal(data.pose_model,'heavy-gpu');
  assert.equal(data.fallback_from,null);
  assert.equal(data.first_frame_recording_ms,null);
  assert.deepEqual(data.seconds,[]);
  run.report.diagnostics.pose_model='invalid';
  await run.finish('error');
  const saved=await report();
  assert.equal(saved.archive,'saved');
  assert.equal(saved.status,'interrupted');
  assert.equal(saved.diagnostics,undefined);
  assert.equal(saved.errors.length,1);
  assert.equal(await read('camera.webm'),'clip');
});

test('long REC is bounded and legacy data takes priority within the 1 MiB request limit',async t=>{
  const {run,frame,read,report}=await fixture(t);
  run.poseModel('lite',false);
  for (let second=0;second<=1800;second++) frame(second*1000,[]);
  await run.checkpoint();
  const data=(await report()).diagnostics;
  assert.equal(data.pose_model,'lite-cpu');
  assert.equal(data.fallback_from,null);
  assert.equal(data.first_frame_recording_ms,0);
  assert.equal(data.truncated,true);
  assert.equal(data.seconds.length,1800);
  for (let i=1;i<=11000;i++) run.setting({at_ms:i*100,zoom:1,clarity:100,hold_ms:1200,original:false});
  assert.ok(Buffer.byteLength(JSON.stringify(run.report))>1024*1024);
  await run.finish('stop',true);
  const saved=await report();
  assert.equal(saved.archive,'saved');
  assert.equal(saved.settings.length,11001);
  assert.equal(await read('camera.webm'),'clip');
});

test('opting out freezes the existing counters and keeps marks and alerts separate',async t=>{
  const {run,frame,report}=await fixture(t);
  run.poseModel('lite',false);
  frame(320,[{}],[{held:0}]);
  frame(400,[{}],[{held:.08}]);
  run.markX();
  run.event({frame_ms:50,shown_ms:60});
  const done=run.finish('disabled');
  frame(1450,[]);
  await done;
  const saved=await report();
  assert.equal(saved.archive,'saved');
  assert.equal(saved.diagnostics.seconds.length,1);
  assert.equal(saved.diagnostics.seconds[0].x_active,2);
  assert.equal(saved.diagnostics.seconds[0].max_hold_ms,80);
  assert.deepEqual(saved.manual_marks,[{kind:'x',recording_ms:520}]);
  assert.deepEqual(saved.events,[{frame_ms:50,shown_ms:60,recording_ms:520}]);
  for (const changes of [{source:'demo'},{source:'video'},{recording_started_at:undefined}]) {
    const response=await fetch('/api/tests',{
      method:'POST',headers:{'X-Voost-Archive':'1','Content-Type':'application/json'},
      body:JSON.stringify({report:{...run.report,...changes},extension:'webm',size:4}),
    });
    assert.equal(response.status,400);
  }
});

for (const [selected,variant,warning,model,from] of [
  ['full','full',false,'full-gpu',null],
  ['auto','heavy',false,'heavy-gpu',null],
  ['auto','heavy',true,'heavy-gpu',null],
  ['auto','full',true,'full-gpu',null],
  ['auto','lite',true,'lite-cpu','heavy-gpu'],
  ['full','lite',true,'lite-cpu','full-gpu'],
  ['heavy','lite',true,'lite-cpu','heavy-gpu'],
  ['lite','lite',true,'lite-cpu','heavy-gpu'],
]) {
  test(`REC with ${selected}${warning?' and a warning':''} records ${model}`+(from?' after fallback from '+from:' without fallback'),async t=>{
    const {run,frame,report}=await fixture(t);
    run.poseModel(variant,warning,selected);
    frame(120,[]);
    await run.finish('stop',true);
    const {diagnostics}=await report();
    assert.equal(diagnostics.pose_model,model);
    assert.equal(diagnostics.fallback_from,from);
    assert.equal(diagnostics.seconds[0].frames,1);
  });
}

test('unknown or contradictory variants cannot mislabel samples or prevent saving a clip',async t=>{
  const {run,frame,read,report}=await fixture(t);
  run.poseModel('dual',false,'auto');
  for (const variant of ['future-model','constructor',undefined,'heavy']) {
    run.poseModel(variant,true,'full');
    frame(200,[]);
  }
  run.markX();
  run.event({frame_ms:110,shown_ms:115});
  await run.queue;
  const pending=await report();
  assert.deepEqual(pending.diagnostics,{
    pose_model:null,fallback_from:null,first_frame_recording_ms:null,seconds:[],truncated:false,
  });
  await run.finish('stop',true);
  const saved=await report();
  assert.equal(saved.archive,'saved');
  assert.deepEqual(saved.diagnostics,pending.diagnostics);
  assert.deepEqual(saved.manual_marks,[{kind:'x',recording_ms:320}]);
  assert.deepEqual(saved.events,[{frame_ms:110,shown_ms:115,recording_ms:320}]);
  assert.deepEqual(saved.errors,[]);
  assert.equal(await read('camera.webm'),'clip');
});

for (const pose_model of ['heavy-gpu','full-gpu','lite-cpu']) {
  test('the archive preserves a historical Dual fallback to '+pose_model,async t=>{
    const {run,frame,report}=await fixture(t);
    Object.assign(run.report.diagnostics,{pose_model,fallback_from:'dual-gpu'});
    frame(400,[]);
    await run.finish('stop',true);
    assert.deepEqual((await report()).diagnostics,run.report.diagnostics);
  });
}

test('invalid fallback pairs cannot replace a valid Dual journal',async t=>{
  const {run,frame,report}=await fixture(t);
  run.report.diagnostics.pose_model = 'dual-gpu';
  frame(400,[]);
  await run.checkpoint();
  const before=await report();
  assert.equal(before.diagnostics.pose_model,'dual-gpu');
  for (const [pose_model,fallback_from] of [
    ['dual-gpu','dual-gpu'],['dual-gpu','heavy-gpu'],['full-gpu','full-gpu'],
    ['full-gpu','heavy-gpu'],['heavy-gpu','full-gpu'],['lite-cpu','lite-cpu'],
    ['lite-cpu','future-model'],['future-model','dual-gpu'],
  ]) {
    const body=structuredClone(run.report);
    Object.assign(body.diagnostics,{pose_model,fallback_from});
    const response=await fetch('/api/tests/'+run.id+'/report',{
      method:'POST',headers:{'X-Voost-Archive':'1','Content-Type':'application/json'},
      body:JSON.stringify({report:body,bytes:0}),
    });
    assert.equal(response.status,400,`${fallback_from} to ${pose_model}`);
  }
  assert.deepEqual(await report(),before);
  await run.finish('stop',true);
  assert.equal((await report()).archive,'saved');
});
