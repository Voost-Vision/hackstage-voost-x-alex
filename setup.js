// Download the pinned public upstream models separately from the private source.
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
const sha=data=>createHash('sha256').update(data).digest('hex');

async function install(name,file,path,expected) {
  const target=new URL(file,import.meta.url);
  try {
    if(sha(await readFile(target))!==expected)throw Error(name+' · Model diferit. Păstrează-l separat înainte de instalare.');
    console.log(name+' · SHA-256 verificat');
  } catch(error) {
    if(error.code!=='ENOENT')throw error;
    const source='https://storage.googleapis.com/mediapipe-models/'+path;
    const response=await fetch(source,{redirect:'error',signal:AbortSignal.timeout(600000)});
    if(!response.ok)throw Error(name+' · Descărcare eșuată '+response.status);
    const bytes=new Uint8Array(await response.arrayBuffer());
    if(sha(bytes)!==expected)throw Error(name+' · Amprenta modelului diferă.');
    await writeFile(target,bytes,{flag:'wx'});
    console.log(name+' · descărcat și verificat');
  }
}

await install('Pose Landmarker Lite','pose.task','pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a');
await install('Gesture Recognizer','gesture_recognizer.task','gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
  '97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482');
