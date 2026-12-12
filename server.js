import {createServer} from 'node:http';
import {createReadStream,readFileSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join,extname} from 'node:path';
import {createArchive} from './archive-store.js';
const base=fileURLToPath(new URL('.',import.meta.url));
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.task':'application/octet-stream','.wasm':'application/wasm'};
const files=new Set(['index.html','app.js','style.css','scene.js','detector.js','geometry.js','classifier.js','vision.js','pose.task',
  'pose-full.task','pose-heavy.task','hands.js','hands-worker.js','gesture_recognizer.task',
  'motion.js','motion-map.js','motion-map.css',
  'pixel-search.js','pixel-score.js','pixel-alert.js','pixel-zoom.js','pixel-lens.js','pixel-assist.js',
  'guidance.js','cadence.js','cross-review.js','hand-evidence.js','sleeve-review.js','visual-cross.js',
  'zoom.js','clarity.js','detail.js','detail-model.js','detail-worker.js','detail-weights.js','archive.js']);
files.add('skeleton.js');
const port=Number(process.env.PORT||8796);
if (port===8796) files.add('drone-copy.html').add('drone-copy.css').add('drone-copy.js');
const isolated = Boolean(process.env.VOOST_X_TESTS_DIR);
const drone = process.env.PORT==='8797' && process.env.VOOST_X_DRONE==='1'
  ? (await import('./drone-api.js')).createDrone(process.env) : null;
const droneFiles = new Set(['drone-reader.js','drone-panel.js','drone-panel.css']);
const archive = createArchive(process.env.VOOST_X_TESTS_DIR || undefined,isolated || drone ? port : 8796);
createServer((req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Permissions-Policy','camera=(self), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
  let name=req.url.split('?')[0].slice(1)||'index.html';
  const operator = drone?.local(req);
  if(name.startsWith('api/drone')){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    if(!drone){res.writeHead(404);res.end();return;}
    if(!operator || req.headers['sec-fetch-site']!=='same-origin' ||
        (req.method!=='GET' && !req.headers.origin)){
      res.writeHead(403);res.end();return;
    }
    return drone.handle(req,res);
  }
  if(name.startsWith('api/tests')){
    if(drone && !operator){
      res.writeHead(403,{'Cache-Control':'no-store'});res.end();return;
    }
    return archive(req,res);
  }
  if(droneFiles.has(name)){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    if(!operator){res.writeHead(404);res.end();return;}
  }
  const vendor=/^(vision_bundle\.mjs|wasm\/vision_wasm_(?:nosimd_)?internal\.(?:js|wasm))$/.test(name);
  if(!['GET','HEAD'].includes(req.method)||(!files.has(name)&&!vendor&&!droneFiles.has(name))){
    res.writeHead(404);res.end();return;
  }
  try{
    const path=join(base,vendor?'node_modules/@mediapipe/tasks-vision':'',name);
    if((operator || (isolated && !drone)) && name==='index.html'){
      let body=readFileSync(path,'utf8').replace('data-archive-port="8796"','data-archive-port="'+port+'"');
      if(operator) body=body.replace('<html ','<html data-drone="1" data-archive-port="8797" ');
      if(isolated) body=body.replace('Documents/VoostX-Tests','directorul local de test');
      res.writeHead(200,{'Content-Type':types['.html'],'Cache-Control':'no-store'});
      res.end(req.method==='HEAD'?undefined:body);return;
    }
    const stat=statSync(path);
    res.writeHead(200,{'Content-Type':types[extname(name)],'Content-Length':stat.size,
      'Cache-Control':vendor||name.endsWith('.task')?'private, max-age=86400':'no-store'});
    if(req.method==='HEAD')res.end();else createReadStream(path).on('error',()=>res.destroy()).pipe(res);
  }catch{res.writeHead(404);res.end()}
}).listen(port,'127.0.0.1',()=>{if(!drone) console.log('Voost X — http://127.0.0.1:'+port+'/')});
