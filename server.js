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
  'guidance.js','cadence.js','cross-review.js','hand-evidence.js','sleeve-review.js','visual-cross.js',
  'zoom.js','clarity.js','detail.js','detail-model.js','detail-worker.js','detail-weights.js','archive.js']);
files.add('skeleton.js');
const port=Number(process.env.PORT||8796);
const isolated = Boolean(process.env.VOOST_X_TESTS_DIR);
const archive = createArchive(process.env.VOOST_X_TESTS_DIR || undefined,isolated ? port : 8796);
createServer((req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Permissions-Policy','camera=(self), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
  let name=req.url.split('?')[0].slice(1)||'index.html';
  if(name.startsWith('api/tests')) return archive(req,res);
  const vendor=/^(vision_bundle\.mjs|wasm\/vision_wasm_(?:nosimd_)?internal\.(?:js|wasm))$/.test(name);
  if(!['GET','HEAD'].includes(req.method)||(!files.has(name)&&!vendor)){
    res.writeHead(404);res.end();return;
  }
  try{
    const path=join(base,vendor?'node_modules/@mediapipe/tasks-vision':'',name);
    if(isolated && name==='index.html'){
      const body=readFileSync(path,'utf8').replace('data-archive-port="8796"','data-archive-port="'+port+'"')
        .replace('Documents/VoostX-Tests','directorul local de test');
      res.writeHead(200,{'Content-Type':types['.html'],'Cache-Control':'no-store'});
      res.end(req.method==='HEAD'?undefined:body);return;
    }
    const stat=statSync(path);
    res.writeHead(200,{'Content-Type':types[extname(name)],'Content-Length':stat.size,
      'Cache-Control':vendor||name.endsWith('.task')?'private, max-age=86400':'no-store'});
    if(req.method==='HEAD')res.end();else createReadStream(path).on('error',()=>res.destroy()).pipe(res);
  }catch{res.writeHead(404);res.end()}
}).listen(port,'127.0.0.1',()=>console.log('Voost X — http://127.0.0.1:'+port+'/'));
