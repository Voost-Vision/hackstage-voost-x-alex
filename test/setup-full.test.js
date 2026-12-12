import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {copyFile,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {Server} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setup} from '../setup.js';

test('only setup:full selects Google Pose Landmarker Full float16 v1', async () => {
  const {scripts} = JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  assert.equal(scripts['setup:full'],'node setup.js --full');
  const calls = [];
  const record = (...args) => calls.push(args);
  await setup('full',record);
  assert.deepEqual(calls,[['Pose Landmarker Full','pose-full.task',
    'pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
    '4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad']]);
  calls.length = 0;
  await setup('lite',record);
  await setup('heavy',record);
  assert.deepEqual(calls.map(args => args[1]),['pose.task','gesture_recognizer.task','pose-heavy.task']);
});

test('GET and HEAD serve the optional Full model with the static model headers', async t => {
  const root = await mkdtemp(join(tmpdir(),'voost-x-full-'));
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(root,{recursive:true,force:true});
  });
  const app = join(root,'app');
  await mkdir(app);
  for (const file of ['package.json','server.js','archive-store.js','archive.js']) {
    await copyFile(new URL('../'+file,import.meta.url),join(app,file));
  }
  const bytes = Buffer.from('synthetic full');
  await writeFile(join(app,'pose-full.task'),bytes);
  await writeFile(join(app,'unknown.task'),bytes);
  t.mock.property(process,'env',{...process.env,PORT:'0',VOOST_X_TESTS_DIR:join(root,'tests')});
  const listen = t.mock.method(Server.prototype,'listen');
  await import(pathToFileURL(join(app,'server.js')));
  server = listen.mock.calls[0].this;
  if (!server.listening) await once(server,'listening');
  const origin = 'http://127.0.0.1:'+server.address().port;
  for (const method of ['GET','HEAD']) {
    const response = await fetch(origin+'/pose-full.task',{method});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('content-type'),'application/octet-stream');
    assert.equal(response.headers.get('content-length'),String(bytes.length));
    assert.equal(response.headers.get('cache-control'),'private, max-age=86400');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),method==='GET' ? bytes : Buffer.alloc(0));
  }
  assert.equal((await fetch(origin+'/pose-full.task',{method:'POST'})).status,404);
  assert.equal((await fetch(origin+'/unknown.task')).status,404);

  await rm(join(app,'pose-full.task'));
  for (const method of ['GET','HEAD']) {
    assert.equal((await fetch(origin+'/pose-full.task',{method})).status,404);
  }
});
