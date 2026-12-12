import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp, readFile, readdir, rm, truncate} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ArchiveRun, isLaptop} from '../archive.js';
import {createArchive, localRequest} from '../archive-store.js';
import {AnalysisResolution, cropFor} from '../zoom.js';

const settings = {zoom:1,clarity:100,hold_ms:1200};
const report = {source:'video',status:'interrupted',duration_ms:0,events:[],errors:[],settings:[settings]};

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'voost-x-'));
  let handler;
  const server = createServer((req,res)=>handler(req,res));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const {port} = server.address();
  const origin = 'http://127.0.0.1:'+port;
  handler = createArchive(root,port);
  const fetchImpl = globalThis.fetch;
  globalThis.fetch = (url,options) => fetchImpl(origin+url,{...options,
    headers:{origin,'Sec-Fetch-Site':'same-origin',...options.headers}});
  t.after(async ()=>{
    globalThis.fetch = fetchImpl;
    await new Promise(resolve=>server.close(resolve));
    await rm(root,{recursive:true,force:true});
  });
  const request = (path,body,headers={},method='POST') => fetch('/api/tests'+path,{
    method,body:body && (Buffer.isBuffer(body)?body:JSON.stringify(body)),
    headers:{'X-Voost-Archive':'1','Content-Type':Buffer.isBuffer(body)?'application/octet-stream':'application/json',...headers},
  });
  const read = async id => JSON.parse(await readFile(join(root,id,'session.json'),'utf8'));
  function run(source,file) {
    const messages = [];
    const session = new ArchiveRun({source,file,settings,elapsed:()=>1234,notify:(...args)=>messages.push(args)});
    t.after(()=>clearInterval(session.timer));
    session.messages = messages;
    return session;
  }
  return {root,read,run,request};
}

test('only the two exact HTTP origins on the configured loopback listener may write', () => {
  for (const host of ['127.0.0.1:8796','localhost:8796']) {
    const socket = {remoteAddress:'127.0.0.1',localPort:8796};
    const headers = {origin:'http://'+host,host,'sec-fetch-site':'same-origin','x-voost-archive':'1'};
    assert.ok(isLaptop(headers.origin));
    assert.ok(localRequest({socket,headers},8796));
    for (const origin of ['https://'+host,'http://localhost:8797','http://[::1]:8796','null','http://localhost.invalid:8796']) {
      assert.equal(isLaptop(origin),false);
      assert.equal(localRequest({socket,headers:{...headers,origin}},8796),false);
    }
    for (const changes of [{origin:undefined},{host:'example.test'},{'sec-fetch-site':'cross-site'},
      {'x-voost-archive':undefined},{'x-forwarded-for':'127.0.0.1'},{forwarded:'proxy'},{'cf-ray':'test'}]) {
      assert.equal(localRequest({socket,headers:{...headers,...changes}},8796),false);
    }
    assert.equal(localRequest({socket:{...socket,remoteAddress:'192.0.2.1'},headers},8796),false);
    assert.equal(localRequest({socket:{...socket,localPort:8797},headers},8796),false);
  }
});

test('no read access, unsafe filename or unbounded body, even for an active session', async t=>{
  const {root,request,read} = await fixture(t);
  const payload = {report,extension:'mp4',size:4};
  assert.equal((await request('',payload,{origin:'https://localhost:8796'})).status,403);
  assert.equal((await request('',{...payload,extension:'../outside'})).status,400);
  assert.equal((await request('',{...payload,padding:'x'.repeat(1024*1024)})).status,413);
  assert.deepEqual(await readdir(root),[]);
  const created = await request('',payload);
  assert.equal(created.status,201);
  const {id} = await created.json();
  const path = '/'+id+'/media';
  assert.equal((await request('',undefined,{},'GET')).status,403);
  assert.equal((await request('/'+id+'/session.json',undefined,{},'GET')).status,403);
  assert.equal((await request(path,Buffer.from('x'),{'X-Offset':'1'})).status,409);
  assert.equal((await request(path,Buffer.from('ab'),{'X-Offset':'0'})).status,200);
  assert.equal((await request(path,Buffer.from('ab'),{'X-Offset':'0'})).status,409);
  assert.equal((await request(path,Buffer.from('abc'),{'X-Offset':'2'})).status,413);
  const finish = await request('/'+id+'/finish',{report:{...report,status:'complete'},bytes:2});
  assert.equal((await finish.json()).archive,'failed');
  assert.equal((await read(id)).status,'interrupted');
  assert.equal((await request(path,Buffer.from('cd'),{'X-Offset':'2'})).status,409);
  assert.deepEqual((await readdir(join(root,id))).sort(),['original.mp4.part','session.json']);
});

test('distinct demo runs preserve checkpoints, timing, zoom, failure and post-stop verdicts',async t=>{
  const {run,read,root} = await fixture(t);
  const a = run('demo'), b = run('demo');
  a.setting({...settings,zoom:3});
  a.event({zone:'Scena Nord',frame_ms:1200,shown_ms:1214,verdict:null});
  await a.queue;
  assert.equal((await read(a.id)).archive,'pending');
  assert.equal((await read(a.id)).status,'interrupted');
  b.error('source error');
  await Promise.all([a.finish('ended',true),b.finish('error')]);
  assert.notEqual(a.id,b.id);
  assert.deepEqual(await readdir(join(root,a.id)),['session.json']);
  await a.verdict(0,'verified');
  const saved = await read(a.id), failed = await read(b.id);
  assert.equal(saved.archive,'saved');
  assert.equal(saved.status,'complete');
  assert.equal(saved.duration_ms,1234);
  assert.equal(saved.events[0].verdict,'verified');
  assert.equal(saved.events[0].shown_ms,1214);
  assert.equal(saved.settings[1].zoom,3);
  assert.equal(failed.status,'interrupted');
  assert.equal(failed.errors[0].message,'source error');
  assert.equal(a.messages.at(-1)[0],'saved');
});

test('local file survives a source change byte for byte, across multiple slices',async t=>{
  const {run,read,root} = await fixture(t);
  const bytes = Buffer.alloc(2*1024*1024+57,0x53);
  bytes[bytes.length-1]=0x66;
  const file = new File([bytes],'private name.MOV',{type:'video/quicktime'});
  const session = run('video',file);
  await session.finish('source-change');
  const data = await read(session.id);
  assert.equal(data.archive,'saved');
  assert.equal(data.status,'interrupted');
  assert.equal(data.media.bytes,file.size);
  assert.equal(data.media.file,'original.mov');
  assert.equal(JSON.stringify(data).includes('private name'),false);
  assert.deepEqual(await readFile(join(root,session.id,'original.mov')),bytes);
});

test('the journal retains the X input at each change and the exact size used for an event',async t=>{
  const {run,read} = await fixture(t);
  const session = run('video',new File(['original'],'clip.mp4'));
  const analysis = new AnalysisResolution(), crop = cropFor(3840,2160);
  const config = at_ms => ({at_ms,crop,...analysis.settings});
  analysis.reset(crop);
  session.setting(config(0));
  session.event({frame_ms:1200,settings:config(1200)});
  for (let i=0;i<8;i++) analysis.record(160);
  session.setting(config(1280));
  analysis.reset(crop,'native');
  session.setting(config(1800));
  await session.finish('ended',true);
  const saved = await read(session.id);
  assert.deepEqual(saved.settings.slice(1).map(s=>[s.analysis_mode,s.analysis_width,s.analysis_height]),
    [['auto',3840,2160],['auto',1920,1080],['native',3840,2160]]);
  assert.equal(saved.events[0].settings.analysis_width,3840);
  assert.deepEqual(saved.settings[2].crop,crop);
});

test('a completed copy is available during playback and verified again on finalization',async t=>{
  const {run,read,root} = await fixture(t);
  const a=run('video',new File(['original'],'clip.mp4'));
  await a.media;
  await a.queue;
  const path=join(root,a.id,'original.mp4');
  assert.equal(await readFile(path,'utf8'),'original');
  assert.equal((await read(a.id)).media.file,'original.mp4');
  await truncate(path,3);
  await a.finish('ended',true);
  const data=await read(a.id);
  assert.equal(data.archive,'failed');
  assert.ok(data.archive_error);
  assert.equal(a.messages.at(-1)[0],'failed');
});

test('space check refuses an impossible original without allocating or writing its bytes',async t=>{
  const {request,root} = await fixture(t);
  const response=await request('',{report,extension:'mp4',size:Number.MAX_SAFE_INTEGER});
  const {id}=await response.json();
  const chunk=await request('/'+id+'/media',Buffer.from('x'),{'X-Offset':'0'});
  assert.equal(chunk.status,507);
  assert.equal((await chunk.json()).error,'space');
  assert.deepEqual(await readdir(join(root,id)),['session.json']);
});

function syntheticCamera(t) {
  const originalStream = globalThis.MediaStream, originalRecorder = globalThis.MediaRecorder;
  t.after(()=>{globalThis.MediaStream=originalStream; globalThis.MediaRecorder=originalRecorder;});
  const video = {kind:'video'};
  globalThis.MediaStream = class { constructor(tracks) { this.tracks=tracks; } };
  globalThis.MediaRecorder = class {
    static isTypeSupported(type) { return type==='video/webm'; }
    constructor(stream,{mimeType}) { this.stream=stream; this.mimeType=mimeType; }
    start(timeslice) { this.state='recording'; this.timeslice=timeslice; }
    emit(text) { this.ondataavailable({data:new Blob([text])}); }
    stop() {
      this.state='inactive';
      setImmediate(()=>{ this.emit('end'); this.onstop(); });
    }
  };
  return {getVideoTracks:()=>[video],getTracks:()=>[video,{kind:'audio'}]};
}

test('a failed manual checkpoint keeps the recorder alive and the final clip and marks intact', async t=>{
  const {run,read,root}=await fixture(t);
  const camera=syntheticCamera(t), a=run('camera');
  a.camera(camera);
  await a.queue;
  const request=a.request;
  let fault=true;
  a.request=(path,...args)=>{
    if (path.endsWith('/report') && fault) {
      fault=false;
      throw Error('temporary');
    }
    return request(path,...args);
  };
  a.markX();
  await a.queue;
  const active=a.recording;
  if(active) a.recorder.emit('after');
  await a.finish('stop',true);
  assert.equal(active,true);
  assert.equal((await read(a.id)).manual_marks.length,1);
  assert.equal(await readFile(join(root,a.id,'camera.webm'),'utf8'),'afterend');
  assert.equal(a.messages.at(-1)[0],'saved');
});

test('manual X marks use the video clock even with zero detections and survive finalization',async t=>{
  const {run,read,root} = await fixture(t);
  const camera = syntheticCamera(t);
  let time = 8000;
  t.mock.method(performance,'now',()=>time);
  const a = run('camera');
  assert.equal(a.markX(),null);
  a.camera(camera);
  a.recorder.emit('original');
  time += 2050;
  assert.equal(a.recordingMs,2050);
  assert.deepEqual(a.markX(),{kind:'x',recording_ms:2050});
  await a.queue;
  const checkpoint = await read(a.id);
  assert.equal(checkpoint.archive,'pending');
  assert.deepEqual(checkpoint.manual_marks,[{kind:'x',recording_ms:2050}]);
  time += 3250;
  a.markX();
  time += 500;
  const done = a.finish('stop',true);
  assert.equal(a.markX(),null);
  await done;
  const saved = await read(a.id);
  assert.equal(saved.archive,'saved');
  assert.equal(saved.recording_duration_ms,5800);
  assert.deepEqual(saved.manual_marks,[{kind:'x',recording_ms:2050},{kind:'x',recording_ms:5300}]);
  assert.deepEqual(saved.events,[]);
  assert.equal(await readFile(join(root,a.id,'camera.webm'),'utf8'),'originalend');
});

test('a manual mark cannot take a detection verdict or start a second recorder',async t=>{
  const {run,read} = await fixture(t);
  const camera = syntheticCamera(t);
  const a = run('camera');
  a.camera(camera);
  const recorder = a.recorder;
  a.markX();
  a.camera(camera);
  assert.equal(a.recorder,recorder);
  a.event({frame_ms:1200,shown_ms:1214,verdict:null});
  a.markX();
  await a.finish('stop',true);
  await a.verdict(0,'verified');
  const saved = await read(a.id);
  assert.equal(saved.events.length,1);
  assert.equal(saved.events[0].verdict,'verified');
  assert.equal(saved.manual_marks.length,2);
  assert.ok(saved.manual_marks.every(mark=>!('verdict' in mark)));
  assert.match(a.messages.at(-1)[1],/2 marcaje X/);
});

test('closing the page warns from camera start through the final server reply, even after switching runs',async t=>{
  const {run} = await fixture(t);
  const camera = syntheticCamera(t);
  const page = new EventTarget();
  const canLeave = () => page.dispatchEvent(new Event('beforeunload',{cancelable:true}));
  const a = run('camera'), b = run('camera');
  assert.ok(canLeave());
  a.camera(camera,page);
  assert.ok(!canLeave());
  const previous = a.finish('source-change');
  assert.ok(!canLeave());
  b.camera(camera,page);
  await previous;
  assert.ok(!canLeave());
  const final = b.finish('disabled');
  assert.ok(!canLeave());
  await final;
  assert.ok(canLeave());
});

test('a late failed camera confirmation never becomes saved and releases the close warning',async t=>{
  const camera = syntheticCamera(t);
  const page = new EventTarget();
  const states = [];
  const finishing = Promise.withResolvers(), reply = Promise.withResolvers();
  const a = new ArchiveRun({source:'camera',settings,elapsed:()=>0,notify:state=>states.push(state),
    request:async(path,body,offset)=>{
      if (path.endsWith('/media')) return {id:'test',bytes:offset+body.size};
      if (path.endsWith('/finish')) {
        finishing.resolve();
        return reply.promise;
      }
      return {id:'test',archive:'pending'};
    }});
  a.camera(camera,page);
  a.markX();
  const done = a.finish('stop',true);
  await finishing.promise;
  assert.equal(states.at(-1),'pending');
  assert.equal(page.dispatchEvent(new Event('beforeunload',{cancelable:true})),false);
  reply.resolve({id:'test',archive:'saved',bytes:0});
  await done;
  assert.equal(states.at(-1),'failed');
  assert.ok(!states.includes('saved'));
  assert.equal(page.dispatchEvent(new Event('beforeunload',{cancelable:true})),true);
});

test('camera records video tracks only, drains the last blob after stop and never reuses a session',async t=>{
  const {run,read,root} = await fixture(t);
  const camera = syntheticCamera(t);
  for (const reason of ['source-change','stop','disabled']) {
    const a=run('camera');
    a.camera(camera);
    assert.deepEqual(a.recorder.stream.tracks,camera.getVideoTracks());
    assert.equal(a.recorder.state,'recording');
    a.recorder.emit('first');
    a.recorder.emit('second');
    const done = a.finish(reason,reason==='stop');
    assert.equal(a.recorder.state,'inactive');
    await done;
    const data = await read(a.id);
    assert.equal(data.status,reason==='stop'?'complete':'interrupted');
    assert.equal(data.archive,'saved');
    assert.equal(data.reason,reason);
    assert.equal(await readFile(join(root,a.id,'camera.webm'),'utf8'),'firstsecondend');
    assert.ok(data.recording_duration_ms>=0);
    assert.equal(a.messages.at(-1)[0],'saved');
  }
});

test('refused writes, absent recorder and disabled uploads never display a false success', async t=>{
  const {run,read} = await fixture(t);
  const error = run('camera');
  error.camera({getVideoTracks:()=>[]});
  await error.finish('error');
  assert.equal((await read(error.id)).archive,'failed');
  assert.equal(error.messages.at(-1)[0],'failed');
  const file = new File(['abc'],'private.mp4');
  const stopped = run('video',file);
  await stopped.finish('disabled');
  assert.equal((await read(stopped.id)).media.bytes,0);
  assert.equal(stopped.messages.at(-1)[0],'failed');
  const messages = [];
  const failed = new ArchiveRun({source:'video',file,settings,elapsed:()=>0,
    notify:state=>messages.push(state),request:async()=>{throw Error('space');}});
  await failed.finish('ended',true);
  assert.equal(messages.at(-1),'failed');
  assert.equal(messages.includes('saved'),false);
});

test('a late review cannot hide a failed archive behind a pending verdict', async ()=>{
  const states = [];
  const run = new ArchiveRun({source:'demo',settings,elapsed:()=>1400,
    notify:state=>states.push(state),request:async()=>{throw Error('space');}});
  run.event({frame_ms:1350,shown_ms:1370});
  await run.finish('ended',true);
  assert.equal(states.at(-1),'failed');
  await run.verdict(0,'verified');
  assert.equal(states.at(-1),'failed');
  assert.ok(!states.includes('saved'));
});
