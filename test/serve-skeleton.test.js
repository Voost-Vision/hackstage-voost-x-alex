import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {Server} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import {buffer} from 'node:stream/consumers';
import {pathToFileURL} from 'node:url';

async function request(server,method,url) {
  const res = new PassThrough();
  const headers = {};
  res.setHeader = (key,value) => { headers[key] = value; };
  res.writeHead = (status,fields) => {
    res.statusCode = status;
    Object.assign(headers,fields);
  };
  server.emit('request',{method,url},res);
  const body = await buffer(res);
  return {status:res.statusCode,headers,body};
}

test('GET and HEAD serve skeleton.js as a local JavaScript module', async t => {
  const root = await mkdtemp(join(tmpdir(),'voost-x-skeleton-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const app = join(root,'app');
  await mkdir(app);
  for (const file of ['package.json','server.js','archive-store.js','archive.js']) {
    await copyFile(new URL('../'+file,import.meta.url),join(app,file));
  }
  const bytes = Buffer.from('export const synthetic = true;\n');
  await writeFile(join(app,'skeleton.js'),bytes);
  t.mock.property(process,'env',{...process.env,PORT:'0',VOOST_X_TESTS_DIR:join(root,'tests')});
  const listen = t.mock.method(Server.prototype,'listen',() => {});
  await import(pathToFileURL(join(app,'server.js')));
  const server = listen.mock.calls[0].this;
  assert.equal(server.listening,false);

  for (const method of ['GET','HEAD']) {
    const {status,headers,body} = await request(server,method,'/skeleton.js');
    assert.equal(status,200);
    assert.equal(headers['Content-Type'],'text/javascript');
    assert.equal(Number(headers['Content-Length']),bytes.length);
    assert.equal(headers['Cache-Control'],'no-store');
    assert.deepEqual(body,method==='GET' ? bytes : Buffer.alloc(0));
    assert.equal((await request(server,method,'/archive-store.js')).status,404);
  }
  assert.equal((await request(server,'POST','/skeleton.js')).status,404);
});
