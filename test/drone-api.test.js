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

const host = '127.0.0.1:8797';
const origin = 'http://' + host;
const path = 'live/' + 'a0'.repeat(16);
const env = {PORT:'8797', VOOST_X_DRONE:'1', VOOST_X_DRONE_IP:'100.64.0.1', VOOST_X_DRONE_PATH:path};
const assets = ['drone-reader.js','drone-panel.js','drone-panel.css'];

// Exercise the real request handler without opening ports or using the operator's archive.
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(),'voost-x-drone-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  for (const name of ['package.json','server.js','archive.js','archive-store.js','index.html','drone-api.js']) {
    await copyFile(new URL('../'+name,import.meta.url),join(dir,name));
  }
  for (const name of assets) await writeFile(join(dir,name),'synthetic');
  const listen = t.mock.method(http.Server.prototype,'listen',() => {});
  const config = {...env};
  t.mock.property(process,'env',config);
  return async changes => {
    Object.assign(config,env,changes);
    await import(pathToFileURL(join(dir,'server.js')) + '?' + listen.mock.callCount());
    const {this:server,arguments:args} = listen.mock.calls.at(-1);
    assert.deepEqual(args.slice(0,2),[Number(config.PORT || 8796),'127.0.0.1']);
    return async (url,{method='GET',headers={},body='',socket={}}={}) => {
      const req = Readable.from([Buffer.from(body)]);
      Object.assign(req,{method,url,
        headers:{host,'sec-fetch-site':'same-origin',...headers},
        socket:{localPort:args[0],localAddress:'127.0.0.1',remoteAddress:'127.0.0.1',...socket}});
      const res = new PassThrough();
      const fields = {};
      res.setHeader = (key,value) => { fields[key.toLowerCase()] = value; };
      res.writeHead = (status,params={}) => {
        res.statusCode = status;
        for (const [k,v] of Object.entries(params)) res.setHeader(k,v);
      };
      server.emit('request',req,res);
      const data = await buffer(res);
      return {status:res.statusCode,headers:fields,data,text:data.toString()};
    };
  };
}

test('only the configured operator sees drone assets and the local archive on 8797',async t => {
  const start = await fixture(t);
  const request = await start();
  const page = await request('/',{headers:{'sec-fetch-site':'none'}});
  assert.match(page.text,/<html [^>]*data-drone="1"/);
  assert.match(page.text,/id="archive"[^>]*data-archive-port="8797"/);
  assert.match(page.text,/Documents\/VoostX-Tests/);
  assert.ok(!page.text.includes(path));
  assert.equal(page.headers['cache-control'],'no-store');
  for (const name of assets) {
    const asset = await request('/'+name);
    assert.equal(asset.text,'synthetic');
    assert.equal(asset.headers['cache-control'],'no-store');
    assert.equal(asset.headers['content-type'],name.endsWith('css') ? 'text/css' : 'text/javascript');
  }
  assert.equal((await request('/drone-api.js')).status,404);
  // Invalid synthetic body stops at validation, before any file operations.
  const post = {method:'POST',headers:{origin,'x-voost-archive':'1'}};
  assert.equal((await request('/api/tests',post)).status,415);
  for (const headers of [{host:'localhost:8797',origin:'http://localhost:8797'},{'x-forwarded-proto':'https'}]) {
    assert.doesNotMatch((await request('/',{headers})).text,/data-drone|data-archive-port="8797"/);
    assert.notEqual((await request('/drone-panel.js',{headers})).status,200);
    assert.equal((await request('/api/tests',{...post,headers:{...post.headers,...headers}})).status,403);
  }
});

test('invalid configuration and other ports leave the standard interface intact',async t => {
  const start = await fixture(t);
  for (const changes of [
    {PORT:undefined},{PORT:'8796'},{PORT:'8798'},{PORT:'08797'},{VOOST_X_DRONE:'true'},
    ...[undefined,'100.63.255.255','100.128.0.0','100.64.256.1','127.0.0.2','127.1','localhost','::1']
      .map(VOOST_X_DRONE_IP => ({VOOST_X_DRONE_IP})),
    ...[undefined,path.toUpperCase(),path.slice(0,-1),path+'a',path+'?x',path+'/more','/'+path]
      .map(VOOST_X_DRONE_PATH => ({VOOST_X_DRONE_PATH}))
  ]) {
    const request = await start(changes);
    const page = await request('/');
    assert.match(page.text,/data-archive-port="8796"/);
    assert.doesNotMatch(page.text,/data-drone/);
    for (const url of ['/drone-reader.js','/api/drone/status','/api/drone/qr.png']) {
      assert.equal((await request(url)).status,404);
    }
    assert.equal((await request('/api/tests',{method:'POST',headers:{origin,'x-voost-archive':'1'}})).status,403);
  }
  const normal = await start({PORT:'8796'});
  const headers = {host:'localhost:8796',origin:'http://localhost:8796','x-voost-archive':'1'};
  assert.equal((await normal('/api/tests',{method:'POST',headers})).status,415);
});

function media(t,respond) {
  const calls = [];
  t.mock.method(http,'request',(options,callback) => {
    const out = new PassThrough();
    out.on('finish',() => {
      const call = {...options,body:out.read()?.toString()};
      calls.push(call);
      const result = respond(call);
      if (result instanceof Error) return out.destroy(result);
      const {status=200,headers={},body=''} = result;
      const response = Readable.from([Buffer.from(body)]);
      callback(Object.assign(response,{statusCode:status,headers}));
    });
    return out;
  });
  return calls;
}

test('status selects only the configured MediaMTX path and exposes the address even offline',async t => {
  const start = await fixture(t);
  let result;
  const calls = media(t,() => result);
  const request = await start({VOOST_X_DRONE_IP:'100.127.255.255'});
  const base = {address:'rtmp://100.127.255.255:19350/'+path,localTest:false};
  for (const [item,ready,codec] of [
    [{name:path,online:true,available:true,tracks2:[{codec:'Opus'},{codec:'H264'}]},true,'H264'],
    [{name:path,ready:true,tracks:['H265']},true,'H265'],
    [{name:path,available:true,online:false,ready:true,tracks:['H264']},false,null],
    [{name:path,ready:true,tracks:['unrecognized']},true,null],
    [{name:path+'/other',ready:true,tracks:['H264']},false,null]
  ]) {
    result = {body:JSON.stringify({items:[{name:'another',ready:true},item]})};
    const response = await request('/api/drone/status');
    assert.equal(response.status,200);
    assert.equal(response.headers['cache-control'],'no-store');
    assert.match(response.headers['content-type'],/^application\/json/);
    assert.deepEqual(JSON.parse(response.text),{...base,ready,codec});
  }
  const local = await start({VOOST_X_DRONE_IP:'127.0.0.1'});
  for (result of [new Error('offline'),{status:302,headers:{location:'http://example.invalid'}},{body:'invalid'}]) {
    const response = await local('/api/drone/status');
    assert.deepEqual(JSON.parse(response.text),{address:'rtmp://127.0.0.1:19350/'+path,localTest:true,ready:false,codec:null});
  }
  assert.equal(calls.length,8);
  for (const call of calls) {
    assert.equal(call.hostname,'127.0.0.1');
    assert.equal(call.port,19997);
    assert.equal(call.method,'GET');
    assert.equal(call.path,'/v3/paths/list');
    assert.ok(call.signal instanceof AbortSignal);
  }
});

test('QR passes just the address over stdin once, including concurrent reads',async t => {
  const request = await (await fixture(t))();
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
  let input;
  const python = t.mock.method(childProcess,'execFile',(cmd,args,options,done) => {
    const stdin = new PassThrough();
    stdin.on('finish',() => {
      input = stdin.read().toString();
      done(null,png);
    });
    return {stdin};
  });
  const url = '/api/drone/qr.png';
  for (const response of [...await Promise.all([request(url),request(url)]),await request(url)]) {
    assert.equal(response.status,200);
    assert.equal(response.headers['cache-control'],'no-store');
    assert.equal(response.headers['content-type'],'image/png');
    assert.deepEqual(response.data,png);
  }
  assert.equal(python.mock.callCount(),1);
  const [cmd,args,options] = python.mock.calls[0].arguments;
  assert.equal(cmd,'python');
  assert.deepEqual(args.slice(0,2),['-I','-c']);
  assert.ok(!JSON.stringify([args,options]).includes(path));
  assert.equal(options.shell,false);
  assert.equal(input,'rtmp://100.64.0.1:19350/'+path);
});

test('missing QR utility returns 503 without disclosing details',async t => {
  const request = await (await fixture(t))();
  t.mock.method(childProcess,'execFile',() => { throw new Error(path); });
  const response = await request('/api/drone/qr.png');
  assert.equal(response.status,503);
  assert.equal(response.text,'');
});

const whep = '/api/drone/whep';
const upstream = '/'+path+'/whep';
const offer = {method:'POST',headers:{origin,'content-type':'application/sdp'},body:'v=0\r\ns=synthetic\r\n'};
const remove = {method:'DELETE',headers:{origin}};
const answer = {status:201,headers:{'content-type':'application/sdp',location:upstream+'/session-1'},
  body:'v=0\r\ns=answer\r\n'};

test('WHEP serves SDP, rewrites Location, and deletes only its own session once',async t => {
  const start = await fixture(t);
  const request = await start();
  const calls = media(t,call => call.method==='POST' ? answer : {status:200});
  const response = await request(whep,{...offer,headers:{...offer.headers,cookie:'private'}});
  assert.equal(response.status,201);
  assert.equal(response.text,answer.body);
  assert.equal(response.headers['cache-control'],'no-store');
  assert.equal(response.headers['content-type'],'application/sdp');
  const location = response.headers.location;
  assert.match(location,/^\/api\/drone\/whep\/[a-zA-Z0-9_-]+$/);
  assert.ok(!location.includes(path));
  assert.equal((await request(whep+'/foreign',remove)).status,404);
  assert.equal((await request(location+'?x',remove)).status,404);
  const other = await start();
  assert.equal((await other(location,remove)).status,404);
  assert.equal((await request(location,remove)).status,204);
  assert.equal((await request(location,remove)).status,404);
  assert.equal(calls.length,2);
  assert.deepEqual(calls.map(c => [c.method,c.path]),[['POST',upstream],['DELETE',upstream+'/session-1']]);
  assert.equal(calls[0].body,offer.body);
  assert.equal(calls[0].headers['Content-Type'],'application/sdp');
  for (const call of calls) {
    assert.equal(call.port,18889);
    assert.equal(call.hostname,'127.0.0.1');
    assert.ok(call.signal instanceof AbortSignal);
    assert.ok(!JSON.stringify(call.headers).includes('private'));
  }
});

test('drone requests require direct same-origin browser metadata and local Origin on writes',async t => {
  const request = await (await fixture(t))();
  const calls = media(t,() => answer);
  const qr = t.mock.method(childProcess,'execFile',() => { throw new Error(); });
  for (const changes of [
    {headers:{host:'localhost:8797'}},{headers:{host:'127.0.0.1:8796'}},
    {headers:{origin:'https://'+host}},{headers:{origin:'null'}},
    ...['same-site','cross-site','none',undefined].map(site => ({headers:{'sec-fetch-site':site}})),
    ...['forwarded','x-forwarded-host','x-forwarded-proto','via','x-real-ip','cf-connecting-ip','tailscale-user-login']
      .map(key => ({headers:{[key]:'proxy'}})),
    {socket:{localPort:8796}},{socket:{localAddress:'192.0.2.1'}},
    {socket:{remoteAddress:'192.0.2.2'}},{socket:{encrypted:true}}
  ]) {
    for (const [url,options] of [['/api/drone/status',{}],['/api/drone/qr.png',{}],[whep,offer],[whep+'/other',remove]]) {
      const result = await request(url,{...options,...changes,headers:{...options.headers,...changes.headers}});
      assert.equal(result.status,403);
      assert.equal(result.headers['cache-control'],'no-store');
      assert.ok(!result.headers['access-control-allow-origin']);
      assert.equal(result.text,'');
    }
  }
  for (const method of ['POST','DELETE']) {
    assert.equal((await request(whep,{method})).status,403);
  }
  assert.equal(qr.mock.callCount(),0);
  assert.equal(calls.length,0);
});

test('accepts only bounded SDP and fixed API routes',async t => {
  const request = await (await fixture(t))();
  const calls = media(t,() => answer);
  for (const [options,code] of [
    [{headers:{origin,'content-type':'text/plain'}},415],
    [{headers:{...offer.headers,'content-length':'100000'}},413],
    [{body:'x'.repeat(65537)},413],[{body:''},400],
    [{method:'PATCH'},404],[{method:'OPTIONS'},404]
  ]) {
    assert.equal((await request(whep,{...offer,...options})).status,code);
  }
  for (const url of [whep+'?url=https://example.invalid',whep+'/',whep+'/id','/api/drone/whip',
    '/api/drone/status?x','/api/drone/qr.png/','/api/drone/../other','/v3/paths/list']) {
    assert.equal((await request(url,offer)).status,404);
    assert.equal((await request(url)).status,404);
  }
  assert.equal(calls.length,0);
});

test('invalid upstream replies and redirects fail closed without relaying private data',async t => {
  const request = await (await fixture(t))();
  let result;
  const calls = media(t,() => result);
  const results = [
    {status:404,body:path},{status:500,body:path},{status:307,headers:answer.headers},
    {...answer,body:'x'.repeat(65537)}, {...answer,headers:{location:answer.headers.location}},
    new Error(path),
    ...[undefined,'http://example.invalid'+upstream+'/id',upstream+'/../admin',upstream+'/id?x',
      upstream+'/id#x',upstream+'/%2f','/other/whep/id','//127.0.0.1:18889'+upstream+'/id']
      .map(location => ({...answer,headers:{...answer.headers,location}}))
  ];
  for (result of results) {
    const response = await request(whep,offer);
    assert.equal(response.status,result.status===404 ? 404 : 503);
    assert.equal(response.text,'');
    assert.equal(response.headers.location,undefined);
    assert.equal(response.headers['cache-control'],'no-store');
  }
  assert.equal(calls.length,results.length);
  assert.ok(calls.every(call => call.method==='POST' && call.path===upstream));
});

test('isolated 8797 still accepts a synthetic demo in a temporary archive',async t => {
  const dir = await mkdtemp(join(tmpdir(),'voost-x-drone-archive-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const request = await (await fixture(t))({VOOST_X_TESTS_DIR:dir});
  const body = JSON.stringify({report:{source:'demo',status:'complete',duration_ms:0,events:[],errors:[],settings:[{}]}});
  const headers = {origin,'content-type':'application/json','content-length':String(body.length),'x-voost-archive':'1'};
  const response = await request('/api/tests',{method:'POST',headers,body});
  assert.equal(response.status,201);
  assert.equal(JSON.parse(response.text).archive,'pending');
});
