import childProcess from 'node:child_process';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import {isIPv4} from 'node:net';

const loopback = '127.0.0.1';
const host = loopback + ':8797';
const origin = 'http://' + host;

function local(req) {
  const {socket,headers:h} = req;
  return socket.localAddress===loopback && socket.localPort===8797 &&
    socket.remoteAddress===loopback && !socket.encrypted && h.host===host &&
    (h.origin===undefined || h.origin===origin) &&
    [undefined,'none','same-origin'].includes(h['sec-fetch-site']) &&
    !Object.keys(h).some(k => /^(forwarded$|x-forwarded-|x-real-ip$|cf-|via$|x-original-|tailscale-)/i.test(k));
}

const video = new Set(['H264','H265','VP8','VP9','AV1','M-JPEG','MPEG-4 Video','MPEG-1/2 Video']);

async function read(stream,limit) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream.iterator({destroyOnReturn:false})) {
    bytes += chunk.length;
    if (bytes>limit) throw new RangeError();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,bytes);
}

// No redirect handling, forwarded request headers or URLs supplied by the browser.
async function media(port,path,method,limit,body) {
  const headers = body ? {'Content-Type':'application/sdp','Content-Length':body.length} : {};
  const response = await new Promise((resolve,reject) => {
    const request = http.request({hostname:loopback,port,path,method,headers,agent:false,
      signal:AbortSignal.timeout(3500)},resolve);
    request.on('error',reject);
    request.end(body);
  });
  try {
    return {status:response.statusCode,headers:response.headers,body:await read(response,limit)};
  } finally { response.destroy(); }
}

function isReady(item) {
  return (item?.online ?? item?.available ?? item?.ready)===true && item.available!==false;
}

function videoCodec(item) {
  const tracks = Array.isArray(item.tracks2) ? item.tracks2.map(row => row?.codec) : item.tracks;
  return (Array.isArray(tracks) && tracks.find(name => video.has(name))) || null;
}

async function status(path,playback) {
  let items = [];
  try {
    const response = await media(19997,'/v3/paths/list','GET',512*1024);
    if (response.status===200) {
      const list = JSON.parse(response.body).items;
      if (Array.isArray(list)) items = list;
    }
  } catch { /* The operator still needs the publishing address when MediaMTX is offline. */ }
  const source = items.find(row => row?.name===path);
  const sourceReady = isReady(source);
  const compat = playback!==path;
  const stream = compat ? items.find(row => row?.name===playback) : source;
  const ready = sourceReady && (!compat || isReady(stream));
  const state = {ready,codec:ready ? videoCodec(stream) : null};
  return compat ? {...state,compat,sourceReady} : state;
}

function qrCode(address) {
  const script = 'import sys,qrcode; qrcode.make(sys.stdin.buffer.read()).save(sys.stdout.buffer,format="PNG")';
  return new Promise((resolve,reject) => {
    const child = childProcess.execFile('python',['-I','-c',script],{
      shell:false,windowsHide:true,timeout:4000,maxBuffer:256*1024,encoding:'buffer',
      env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}
    },(error,output) => {
      if (error || output.subarray(0,8).toString('hex')!=='89504e470d0a1a0a') return resolve(null);
      resolve(output);
    });
    child.stdin.on('error',reject);
    child.stdin.end(address);
  }).catch(() => null);
}

function send(res,code,headers={},data) {
  res.writeHead(code,headers);
  res.end(data);
}

const whep = '/api/drone/whep';
const maxSDP = 64*1024;
const isSDP = headers => headers['content-type']?.split(';')[0].trim().toLowerCase()==='application/sdp';

function sessionId(location,endpoint) {
  if (typeof location!=='string') return null;
  for (const prefix of [endpoint+'/', 'http://127.0.0.1:18889'+endpoint+'/', 'whep/']) {
    if (!location.startsWith(prefix)) continue;
    const id = location.slice(prefix.length);
    if (/^[A-Za-z0-9_-]{1,128}$/.test(id)) return id;
  }
  return null;
}

function createWhep(endpoint) {
  const sessions = new Map();
  return async function negotiate(req,res) {
    if (req.method==='DELETE' && sessions.has(req.url)) {
      const id = sessions.get(req.url);
      sessions.delete(req.url);
      const {status} = await media(18889,endpoint+'/'+id,'DELETE',4096);
      return send(res,status===200 || status===204 ? 204 : status===404 ? 404 : 503);
    }
    if (req.method!=='POST' || req.url!==whep) return send(res,404);
    if (!isSDP(req.headers) || req.headers['content-encoding']) return send(res,415);
    if (Number(req.headers['content-length'])>maxSDP) return send(res,413,{Connection:'close'});
    const timer = setTimeout(() => req.destroy(),5000);
    let offer;
    try { offer = await read(req,maxSDP); }
    catch (error) { return send(res,error instanceof RangeError ? 413 : 400,{Connection:'close'}); }
    finally { clearTimeout(timer); }
    if (!offer.length) return send(res,400);
    const {status,headers,body} = await media(18889,endpoint,'POST',maxSDP,offer);
    if (status===404) return send(res,404);
    const id = sessionId(headers.location,endpoint);
    if (status!==201 || !isSDP(headers) || !body.length || !id) return send(res,503);
    // Keep the publishing path and MediaMTX session identifier out of the public URL.
    const location = whep+'/'+randomUUID();
    if (sessions.size>=128) sessions.delete(sessions.keys().next().value);
    sessions.set(location,id);
    send(res,201,{'Content-Type':'application/sdp',Location:location},body);
  };
}

// Match the original string, before URL parsing can discard or normalize extra input.
const phonePage = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2}ts\.net:8843\/drone-copy\.html$/;

export function createDrone(env) {
  const {VOOST_X_DRONE_IP:ip,VOOST_X_DRONE_PATH:path} = env;
  if (!isIPv4(ip) || !/^live\/[a-f0-9]{32}$/.test(path)) return null;
  const [first,second] = ip.split('.').map(Number);
  if (ip!==loopback && !(first===100 && second>=64 && second<=127)) return null;
  const address = 'rtmp://'+ip+':19350/'+path;
  const phone = env.VOOST_X_DRONE_PHONE_URL;
  const phoneCopy = ip!==loopback && typeof phone==='string' && phonePage.test(phone);
  const playback = env.VOOST_X_DRONE_COMPAT==='1' ? 'normalized' : path;
  const negotiate = createWhep('/'+playback+'/whep');
  let qr;
  async function handle(req,res) {
    if (req.method==='GET' && req.url==='/api/drone/status') {
      const state = await status(path,playback);
      if (phoneCopy) state.phoneCopy = true;
      return send(res,200,{'Content-Type':'application/json'},JSON.stringify({...state,address,localTest:ip===loopback}));
    }
    if (req.method==='GET' && req.url==='/api/drone/qr.png') {
      qr ??= qrCode(phoneCopy ? phone+'#'+address : address);
      const png = await qr;
      return png ? send(res,200,{'Content-Type':'image/png'},png) : send(res,503);
    }
    try { await negotiate(req,res); }
    catch { send(res,503); }
  }
  return {local,handle};
}
