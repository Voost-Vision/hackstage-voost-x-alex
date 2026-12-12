// Download the pinned public upstream models separately from the private source.
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const sha=data=>createHash('sha256').update(data).digest('hex');

export async function install(name,file,path,expected) {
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

export async function setup(model, add=install) {
  if(model==='full') return add('Pose Landmarker Full','pose-full.task','pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
    '4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad');
  if(model==='heavy'||model===true) return add('Pose Landmarker Heavy','pose-heavy.task','pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task',
    '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b');
  await add('Pose Landmarker Lite','pose.task','pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a');
  await add('Gesture Recognizer','gesture_recognizer.task','gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
    '97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482');
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const full=process.argv.includes('--full');
  const heavy=process.argv.includes('--heavy');
  if(full&&heavy)throw Error('Alege un singur model opțional, Full sau Heavy.');
  await setup(full?'full':heavy?'heavy':'lite');
}
