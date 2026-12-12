import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {Server} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import {buffer} from 'node:stream/consumers';
import {pathToFileURL} from 'node:url';

async function request(server, method, name) {
  const res = new PassThrough();
  const headers = {};
  res.setHeader = (key, value) => { headers[key] = value; };
  res.writeHead = (status, fields) => {
    res.statusCode = status;
    Object.assign(headers, fields);
  };
  server.emit('request', {method, url: '/' + name}, res);
  return {status: res.statusCode, headers, body: await buffer(res)};
}

test('GET and HEAD serve only the six public pixel modules', async t => {
  const root = await mkdtemp(join(tmpdir(), 'voost-x-pixel-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const app = join(root, 'app');
  await mkdir(app);
  for (const name of ['package.json', 'server.js', 'archive-store.js', 'archive.js']) {
    await copyFile(new URL('../' + name, import.meta.url), join(app, name));
  }
  t.mock.property(process, 'env', {...process.env, PORT: '0', VOOST_X_TESTS_DIR: join(root, 'tests')});
  const listen = t.mock.method(Server.prototype, 'listen', () => {});
  await import(pathToFileURL(join(app, 'server.js')));
  const server = listen.mock.calls[0].this;
  assert.equal(server.listening, false);

  for (const name of ['pixel-search.js', 'pixel-score.js', 'pixel-alert.js', 'pixel-zoom.js', 'pixel-lens.js', 'pixel-assist.js']) {
    const bytes = Buffer.from('export default "' + name + '";\n');
    await writeFile(join(app, name), bytes);
    for (const method of ['GET', 'HEAD']) {
      const {status, headers, body} = await request(server, method, name);
      assert.equal(status, 200, method + ' /' + name);
      assert.equal(headers['Content-Type'], 'text/javascript');
      assert.equal(Number(headers['Content-Length']), bytes.length);
      assert.equal(headers['Cache-Control'], 'no-store');
      assert.deepEqual(body, method === 'GET' ? bytes : Buffer.alloc(0));
    }
    assert.equal((await request(server, 'POST', name)).status, 404, 'POST /' + name);
  }

  for (const name of ['train-pixel.mjs', 'pixel-other.js']) {
    await writeFile(join(app, name), 'export default false;');
    for (const method of ['GET', 'HEAD']) {
      assert.equal((await request(server, method, name)).status, 404, method + ' /' + name);
    }
  }
});
