import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {copyFile, mkdtemp, rm, writeFile} from 'node:fs/promises';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough, Readable} from 'node:stream';
import {buffer} from 'node:stream/consumers';
import {pathToFileURL} from 'node:url';
import {createDrone} from '../drone-api.js';

const path = 'live/' + '1a'.repeat(16);
const env = {VOOST_X_DRONE_IP:'100.64.0.2', VOOST_X_DRONE_PATH:path};
const compat = {...env, VOOST_X_DRONE_COMPAT:'1'};
const address = 'rtmp://100.64.0.2:19350/' + path;

async function request(drone,route,method='GET',body='') {
  const req = Object.assign(Readable.from([Buffer.from(body)]),{
    url:'/api/drone/'+route,method,headers:{'content-type':'application/sdp'}
  });
  const res = {
    writeHead(status,headers) { Object.assign(this,{status,headers}); },
    end(data) { this.body = data; }
  };
  await drone.handle(req,res);
  return res;
}

function media(t,reply) {
  const calls = [];
  t.mock.method(http,'request',(options,receive) => {
    calls.push([options.method,options.port,options.path]);
    const stream = new PassThrough();
    stream.on('finish',() => {
      const {statusCode=200,headers={},body=''} = reply(options);
      receive(Object.assign(Readable.from([Buffer.from(body)]),{statusCode,headers}));
    });
    return stream;
  });
  return calls;
}

test('compat uses one MediaMTX snapshot and only the normalized codec when both paths are live',async t => {
  let response;
  const calls = media(t,() => response);
  const drone = createDrone(compat);
  const raw = {name:path,online:true,available:true,tracks2:[{codec:'H265'}]};
  const normalized = {name:'normalized',online:true,available:true,tracks2:[{codec:'Opus'},{codec:'H264'}]};
  const unrelated = {...normalized,name:'normalized/other'};
  for (const [items,sourceReady,ready] of [
    [[raw,normalized],true,true],
    [[raw,unrelated],true,false],
    [[normalized],false,false],
    [[{...raw,online:false,ready:true},normalized],false,false],
    [[raw,{...normalized,available:false,ready:true}],true,false],
    [[],false,false]
  ]) {
    response = {body:JSON.stringify({items})};
    const result = await request(drone,'status');
    assert.equal(result.status,200);
    assert.deepEqual(JSON.parse(result.body),{address,localTest:false,compat:true,
      sourceReady,ready,codec:ready ? 'H264' : null});
  }
  for (response of [{statusCode:503},{body:'invalid'}]) {
    const result = await request(drone,'status');
    assert.deepEqual(JSON.parse(result.body),{address,localTest:false,compat:true,
      sourceReady:false,ready:false,codec:null});
  }
  assert.deepEqual(calls,Array(8).fill(['GET',19997,'/v3/paths/list']));
});

test('compat negotiates and deletes WHEP only on normalized, without a raw fallback',async t => {
  const drone = createDrone(compat);
  let location = '/normalized/whep/test-session';
  const calls = media(t,({method}) => method==='DELETE' ? {statusCode:204} : {
    statusCode:201,headers:{'content-type':'application/sdp',location},body:'v=0\r\n'
  });
  const offer = () => request(drone,'whep','POST','v=0\r\n');
  const result = await offer();
  assert.equal(result.status,201);
  assert.match(result.headers.Location,/^\/api\/drone\/whep\/[\da-f-]+$/);
  const session = result.headers.Location.slice('/api/drone/'.length);
  assert.equal((await request(drone,session,'DELETE')).status,204);
  location = '/'+path+'/whep/raw-session';
  assert.equal((await offer()).status,503);
  assert.deepEqual(calls,[
    ['POST',18889,'/normalized/whep'],
    ['DELETE',18889,'/normalized/whep/test-session'],
    ['POST',18889,'/normalized/whep']
  ]);
});

const phone = 'https://test-host.test-tailnet.ts.net:8843/drone-copy.html';

function captureQR(t) {
  const inputs = [];
  t.mock.method(childProcess,'execFile',(cmd,args,options,done) => {
    const stdin = new PassThrough();
    stdin.on('finish',() => {
      inputs.push(stdin.read().toString());
      done(null,Buffer.from('89504e470d0a1a0a','hex'));
    });
    return {stdin};
  });
  return inputs;
}

test('phone QR carries the full publishing address only in the fragment, even in compat mode',async t => {
  media(t,() => ({body:'{"items":[]}'}));
  const inputs = captureQR(t);
  for (const config of [env,compat]) {
    const drone = createDrone({...config,VOOST_X_DRONE_PHONE_URL:phone});
    const status = await request(drone,'status');
    assert.deepEqual(JSON.parse(status.body),{address,localTest:false,ready:false,codec:null,
      phoneCopy:true,...(config===compat ? {compat:true,sourceReady:false} : {})});
    assert.equal((await request(drone,'qr.png')).status,200);
    const qr = inputs.pop();
    assert.equal(qr,phone+'#'+address);
    const url = new URL(qr);
    assert.equal(url.hash,'#'+address);
    url.hash = '';
    assert.equal(url.href,phone);
  }
});

test('invalid or absent phone page and loopback preserve raw QR and original status',async t => {
  const inputs = captureQR(t);
  const items = [{name:path,ready:true,tracks:['H265']},{name:'normalized',ready:true,tracks:['H264']}];
  media(t,() => ({body:JSON.stringify({items})}));
  const invalid = [
    undefined,'',phone+'?',phone+'?a=1',phone+'#',phone+'#x',phone+'/',phone+'\n',' '+phone,
    phone.replace('https:','http:'),phone.replace('8843','443'),phone.replace(':8843',''),
    phone.replace('test-host','user@test-host'),phone.replace('test-host','extra.test-host'),
    phone.replace('test-host.',''),phone.replace('test-host','-bad'),phone.replace('test-tailnet','bad-'),
    phone.replace('test-host','a'.repeat(64)),phone.replace('test-host','a_b'),
    phone.replace('ts.net','ts.net.invalid'),phone.replace('test-host','%61'),
    phone.replace('drone-copy','x/../drone-copy'),phone.replace('drone-copy','other')
  ];
  for (const url of [...invalid,phone]) {
    const localTest = url===phone;
    const ip = localTest ? '127.0.0.1' : env.VOOST_X_DRONE_IP;
    const drone = createDrone({...env,VOOST_X_DRONE_IP:ip,VOOST_X_DRONE_COMPAT:'true',VOOST_X_DRONE_PHONE_URL:url});
    const expected = 'rtmp://'+ip+':19350/'+path;
    const status = await request(drone,'status');
    assert.deepEqual(JSON.parse(status.body),{address:expected,localTest,ready:true,codec:'H265'});
    assert.equal((await request(drone,'qr.png')).status,200);
    assert.equal(inputs.pop(),expected);
  }
});

test('8796 serves the three static copy files directly and via HTTPS proxy, without operator access',async t => {
  const dir = await mkdtemp(join(tmpdir(),'voost-x-copy-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  for (const name of ['package.json','server.js','archive.js','archive-store.js','drone-api.js']) {
    await copyFile(new URL('../'+name,import.meta.url),join(dir,name));
  }
  const files = {'drone-copy.html':'text/html; charset=utf-8','drone-copy.css':'text/css','drone-copy.js':'text/javascript'};
  for (const name of [...Object.keys(files),'drone-copy.json','drone-reader.js']) {
    await writeFile(join(dir,name),'static '+name);
  }
  t.mock.property(process,'env',{...compat,PORT:'8796',VOOST_X_DRONE:'1',VOOST_X_DRONE_PHONE_URL:phone});
  const listen = t.mock.method(http.Server.prototype,'listen',() => {});
  await import(pathToFileURL(join(dir,'server.js')));
  const server = listen.mock.calls[0].this;
  assert.equal(server.listening,false);
  async function send(url,headers,method='GET') {
    const res = new PassThrough();
    res.setHeader = () => {};
    res.writeHead = (status,fields) => Object.assign(res,{status,fields});
    server.emit('request',{method,url,headers,socket:{localPort:8796}},res);
    const text = (await buffer(res)).toString();
    return {status:res.status,fields:res.fields,text};
  }
  const proxy = {host:new URL(phone).host,'x-forwarded-proto':'https'};
  for (const headers of [{host:'127.0.0.1:8796'},proxy]) {
    for (const [name,type] of Object.entries(files)) {
      for (const method of ['GET','HEAD']) {
        const result = await send('/'+name,headers,method);
        assert.equal(result.status,200);
        assert.equal(result.fields['Content-Type'],type);
        assert.equal(result.text,method==='GET' ? 'static '+name : '');
      }
      assert.equal((await send('/'+name,headers,'POST')).status,404);
    }
    for (const url of ['/drone-copy.json','/drone-reader.js','/drone-api.js','/api/drone/status','/api/drone/qr.png']) {
      assert.equal((await send(url,headers)).status,404);
    }
  }
});
