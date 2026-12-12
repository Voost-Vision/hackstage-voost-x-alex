import {randomUUID} from 'node:crypto';
import {lstat, mkdir, open, realpath, rename, statfs, unlink} from 'node:fs/promises';
import {homedir} from 'node:os';
import {isAbsolute, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {diagnosticLimit} from './archive.js';

const repo = fileURLToPath(new URL('.', import.meta.url));
const reserve = 128 * 1024 * 1024;
const extensions = new Set(['mp4','m4v','mov','webm','ogv','ogg','mkv','avi','mpeg','mpg','3gp','bin']);
export const defaultDirectory = join(homedir(),'Documents','VoostX-Tests');

class Failure extends Error {
  constructor(status, code) { super(code); this.status = status; }
}
const check = (ok, status = 400, code = 'invalid') => {
  if (!ok) throw new Failure(status, code);
};

function outsideRepo(path) {
  const rel = relative(repo, path);
  return isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep);
}

async function prepare(root) {
  check(isAbsolute(root) && !/^[\\/]{2}/.test(root) && outsideRepo(resolve(root)), 500, 'directory');
  await mkdir(root, {recursive:true, mode:0o700});
  const actual = await realpath(root);
  check(outsideRepo(actual) && !(await lstat(root)).isSymbolicLink(), 500, 'directory');
  return actual;
}

async function space(dir, bytes) {
  const {bavail,bsize} = await statfs(dir);
  check(bavail * bsize >= bytes + reserve, 507, 'space');
}

async function atomicJson(dir, value) {
  const data = JSON.stringify(value,null,2)+'\n';
  await space(dir,Buffer.byteLength(data));
  const path = join(dir,'session.json');
  const tmp = join(dir,randomUUID()+'.tmp');
  const file = await open(tmp,'wx',0o600);
  try {
    try {
      await file.writeFile(data);
      await file.sync();
    } finally { await file.close(); }
    await rename(tmp,path);
  } catch (error) {
    await unlink(tmp).catch(()=>{});
    throw error;
  }
}

async function readBody(req, binary) {
  const type = binary ? 'application/octet-stream' : 'application/json';
  check(req.headers['content-type'] === type,415,'type');
  const size = Number(req.headers['content-length']);
  check(Number.isSafeInteger(size) && size>0 && size <= (binary ? 2 : 1)*1024*1024,413,'size');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    check(bytes <= size,413,'size');
    chunks.push(chunk);
  }
  check(bytes === size);
  const body = Buffer.concat(chunks,bytes);
  if (binary) return body;
  try { return JSON.parse(body.toString('utf8')); }
  catch { throw new Failure(400,'json'); }
}

const count = (n,max)=>Number.isSafeInteger(n) && n>=0 && n<=max;
function exact(value,keys) {
  check(value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key)));
}

function validateDiagnostics(report) {
  const {diagnostics:data,recording_duration_ms:duration=Number.MAX_SAFE_INTEGER} = report;
  check(report.source==='camera' && typeof report.recording_started_at==='string' &&
    count(duration,Number.MAX_SAFE_INTEGER));
  exact(data,['pose_model','fallback_from','first_frame_recording_ms','seconds','truncated']);
  const {pose_model:model,fallback_from:fallback,first_frame_recording_ms:first,seconds,truncated} = data;
  check([null,'lite-cpu','heavy-gpu','full-gpu','dual-gpu'].includes(model));
  check(fallback===null ||
    (fallback==='dual-gpu' && ['heavy-gpu','full-gpu','lite-cpu'].includes(model)) ||
    (model==='lite-cpu' && ['heavy-gpu','full-gpu'].includes(fallback)));
  check(Array.isArray(seconds) && seconds.length<=diagnosticLimit && typeof truncated==='boolean' &&
    (!truncated || seconds.length===diagnosticLimit));
  check(seconds.length ? model && count(first,duration) : first===null);
  let previous = -1;
  for (const row of seconds) {
    exact(row,['recording_second','frames','x_active','max_hold_ms','approximate']);
    const {recording_second:s,frames,x_active:active,max_hold_ms:held,approximate:a} = row;
    check(count(s,Math.floor(duration/1000)) && s>previous && (previous>=0 || s===Math.floor(first/1000)));
    previous = s;
    check(count(frames,60) && frames>0 && count(active,frames) &&
      count(held,active ? Math.min(duration,(s+1)*1000) : 0));
    exact(a,['no_pose','multiple_poses','elbow_low','wrist_low','geometry_inactive','unvalidated']);
    check(Object.values(a).every(n=>count(n,frames)));
    // Both joints can be below the minimum in the same inactive frame.
    const low = frames-active-a.no_pose-a.multiple_poses-a.geometry_inactive-a.unvalidated;
    check(Math.max(a.elbow_low,a.wrist_low)<=low && low<=a.elbow_low+a.wrist_low);
  }
}

function validate(report) {
  check(report && ['camera','video','demo'].includes(report.source));
  check(['complete','interrupted'].includes(report.status) && Number.isSafeInteger(report.duration_ms) &&
    report.duration_ms >= 0 && Array.isArray(report.events) && Array.isArray(report.errors) &&
    Array.isArray(report.settings) && report.settings.length > 0);
  if (Object.hasOwn(report,'diagnostics')) validateDiagnostics(report);
}

async function append(session, offset, data) {
  const {dir, name, bytes, expected} = session;
  check(name && !session.final && offset === String(bytes),409,'offset');
  check(!expected || bytes+data.length <= expected,413,'size');
  await space(dir, bytes ? data.length : expected || data.length);
  const path = join(dir,name+'.part');
  if (bytes) check((await lstat(path)).isFile(),409,'file');
  const file = await open(path,bytes ? 'r+' : 'wx',0o600);
  try {
    check((await file.stat()).size === bytes,409,'offset');
    let written = 0;
    while (written<data.length) {
      const {bytesWritten} = await file.write(data,written,data.length-written,bytes+written);
      check(bytesWritten > 0,500,'io');
      written += bytesWritten;
    }
    await file.sync();
    check((await file.stat()).size === bytes+written,409,'file');
    session.bytes += written;
  } finally { await file.close(); }
  // The selected original is already complete at this point, even when
  // playback is paused or the browser is later closed unexpectedly.
  if (expected && session.bytes===expected) {
    await rename(path,join(dir,name));
    session.sealed = true;
  }
}

async function save(session, report, finish = false, clientBytes) {
  validate(report);
  const {dir,id,name,source,bytes,expected} = session;
  check(report.source === source && (!session.final || finish),409,'session');
  const ready = !name || (bytes > 0 && clientBytes === bytes && (!expected || bytes === expected));
  let complete = finish && ready && !report.archive_error;
  if (finish && name && !session.sealed && complete) {
    const path = join(dir,name+'.part');
    const stats = await lstat(path);
    check(stats.isFile() && stats.size===bytes,409,'file');
    await rename(path,join(dir,name));
    session.sealed = true;
  }
  if (complete && name) {
    const stats = await lstat(join(dir,name)).catch(()=>null);
    complete = Boolean(stats?.isFile() && stats.size===bytes);
  }
  const state = finish ? (complete ? 'saved':'failed') : 'pending';
  const media = name ? {file:bytes ? (session.sealed ? name : name+'.part') : null,bytes,expected_bytes:expected} : null;
  const status = finish && complete ? report.status : 'interrupted';
  const error = report.archive_error || (state==='failed' ? 'Fișier media neconfirmat' : null);
  await atomicJson(dir, {...report,id,status,media,archive:state,archive_error:error,updated_at:new Date().toISOString()});
  if (finish) session.final = true;
  return {id,bytes,archive:state,status};
}

// Only direct, same-origin browser requests on this process's loopback port.
// Phone HTTPS and static assets never receive access to the archive.
export function localRequest(req, port) {
  const h = req.headers;
  return req.socket.remoteAddress === '127.0.0.1' && req.socket.localPort === port &&
    [`localhost:${port}`,`127.0.0.1:${port}`].includes(h.host) && h.origin === 'http://'+h.host &&
    h['sec-fetch-site'] === 'same-origin' && h['x-voost-archive'] === '1' &&
    !Object.keys(h).some(k => /^(forwarded$|x-forwarded-|x-real-ip$|cf-|via$)/i.test(k));
}

export function createArchive(root = defaultDirectory, port = 8796) {
  const sessions = new Map();
  let active = 0;
  return async function archive(req,res) {
    function send(status,value) {
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(value));
    }
    if (req.method !== 'POST' || !localRequest(req,port)) return send(403,{error:'local'});
    if (active >= 8) return send(503,{error:'busy'});
    active++;
    try {
      const now = Date.now();
      for (const [id,s] of sessions) if (!s.busy && now-s.used>6*3600000) sessions.delete(id);
      if (req.url === '/api/tests') {
        const {report,extension,size} = (await readBody(req,false)) ?? {};
        validate(report);
        const {source} = report;
        if (source==='video') check(extensions.has(extension) && Number.isSafeInteger(size) && size>0);
        if (source==='camera') check(['webm','mp4'].includes(extension));
        if (sessions.size >= 128) {
          const previous = [...sessions.values()].find(s=>s.final && !s.busy);
          check(previous,503,'busy');
          sessions.delete(previous.id);
        }
        const base = await prepare(root);
        await space(base,1024*1024);
        const id = new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID();
        const dir = join(base,id);
        await mkdir(dir,{mode:0o700});
        const name = source==='demo' ? null : (source==='camera'?'camera.':'original.')+extension;
        const session = {id,dir,source,name,expected:source==='video'?size:null,bytes:0,used:now,origin:req.headers.origin};
        const result = await save(session,report);
        sessions.set(id,session);
        return send(201,result);
      }
      const match = /^\/api\/tests\/([0-9a-fTZ-]{61})\/(media|report|finish)$/.exec(req.url);
      const session = match && sessions.get(match[1]);
      check(session && session.origin===req.headers.origin,404,'session');
      check(!session.busy,409,'busy');
      session.busy = true;
      try {
        session.used = now;
        check((await realpath(session.dir)) === session.dir,409,'directory');
        const body = await readBody(req,match[2]==='media');
        if (match[2]==='media') {
          await append(session,req.headers['x-offset'],body);
          return send(200,{id:session.id,bytes:session.bytes});
        }
        const result = await save(session,body?.report,match[2]==='finish',body?.bytes);
        return send(200,result);
      } finally { session.busy = false; }
    } catch (error) {
      const full = error.code === 'ENOSPC' || error.code === 'EDQUOT';
      send(full?507:error.status||500,{error:full?'space':error.status?error.message:'io'});
    } finally { active--; }
  };
}
