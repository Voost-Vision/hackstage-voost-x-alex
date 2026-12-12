// Download the pinned public upstream model separately from the private source.
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
const expected='59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a';
const source='https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const target=new URL('./pose.task',import.meta.url);
const sha=data=>createHash('sha256').update(data).digest('hex');
try {
  if(sha(await readFile(target))!==expected)throw Error('Model diferit. Păstrează-l separat înainte de instalare.');
  console.log('Pose Landmarker Lite · SHA-256 verificat');
} catch(error) {
  if(error.code!=='ENOENT')throw error;
  const response=await fetch(source,{redirect:'error',signal:AbortSignal.timeout(600000)});
  if(!response.ok)throw Error('Descărcare eșuată '+response.status);
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(sha(bytes)!==expected)throw Error('Amprenta modelului diferă.');
  await writeFile(target,bytes,{flag:'wx'});
  console.log('Pose Landmarker Lite · descărcat și verificat');
}
