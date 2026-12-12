import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,readdir,rmdir,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {install,setup} from '../setup.js';

test('default setup excludes Heavy and the opt-in command pins only Google Heavy float16 v1', async () => {
  const calls = [];
  const record = (...args) => calls.push(args);
  await setup(false,record);
  assert.deepEqual(calls.map(args => args[1]),['pose.task','gesture_recognizer.task']);
  calls.length = 0;
  await setup(true,record);
  assert.deepEqual(calls,[['Pose Landmarker Heavy','pose-heavy.task',
    'pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task',
    '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b']]);
});

test('setup verifies both downloaded and existing bytes and never overwrites a different file', async t => {
  const dir = await mkdtemp(new URL('./synthetic-model-',import.meta.url));
  const target = pathToFileURL(join(dir,'synthetic.task'));
  t.after(async () => {
    await unlink(target).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(dir);
  });
  const bytes = Buffer.from('synthetic pose');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const urls = [];
  t.mock.method(globalThis,'fetch',async url => {
    urls.push(url);
    return new Response(bytes);
  });
  const load = hash => install('Synthetic',target,'synthetic.task',hash);
  await assert.rejects(load('wrong'),/Amprenta/);
  assert.deepEqual(await readdir(dir),[]);
  await load(digest);
  await load(digest);
  await assert.rejects(load('wrong'),/Model diferit/);
  assert.deepEqual(await readFile(target),bytes);
  assert.deepEqual(urls,Array(2).fill('https://storage.googleapis.com/mediapipe-models/synthetic.task'));
});
