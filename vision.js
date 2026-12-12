import {fromLandmarks} from './detector.js';

// Evaluate every pose and every competing joint in the same monitor pixels.
// Input size changes must not change visibility thresholds or track positions.
export function poseResult(landmarks, monitor) {
  const poses = fromLandmarks(landmarks,monitor.videoWidth || monitor.width,monitor.videoHeight || monitor.height);
  return {landmarks,people:landmarks.length,poses};
}

async function createPose(options) {
  const {FilesetResolver,PoseLandmarker}=await import('./vision_bundle.mjs');
  const files=await FilesetResolver.forVisionTasks(new URL('./wasm',location.href).href);
  return PoseLandmarker.createFromOptions(files,options);
}

class GPUUnavailable extends Error {}

// Pose Landmarker float16 v1. The two close-up modes verify the bytes actually served.
const heavyModel = {
  name:'Heavy', path:'./pose-heavy.task', missing:'Lipsește pose-heavy.task. Rulează npm run setup:heavy.',
  sha256:'64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b',
};
const fullModel = {
  name:'Full', path:'/pose-full.task', missing:'Lipsește pose-full.task.',
  sha256:'4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad',
};

function localLaptop() {
  const {protocol,hostname} = new URL(location.href);
  const mobile = navigator.userAgentData?.mobile || /mobile|android|iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1') && !mobile;
}

async function gpuModel({name,path,missing,sha256},verify) {
  if (verify && !globalThis.crypto?.subtle?.digest) {
    throw new GPUUnavailable('Browserul nu poate verifica amprenta SHA-256 a modelului '+name+'.');
  }
  const response = await fetch(new URL(path,location.href),
    {mode:'same-origin',redirect:'error',cache:'no-store'});
  if (!response.ok) throw new GPUUnavailable(response.status === 404
    ? missing : 'Fișierul '+name+' nu este disponibil local.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (verify) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    const hash = Array.from(digest,byte => byte.toString(16).padStart(2,'0')).join('');
    if (hash !== sha256) throw new GPUUnavailable('Amprenta SHA-256 a modelului '+name+' diferă.');
  }
  return bytes;
}

// Only Full sees this surface. The source is already the chosen analysis crop and size.
function reflectedFrame(frame,context) {
  const width = frame.videoWidth ?? frame.width, height = frame.videoHeight ?? frame.height;
  if (!(width>0 && height>0) || context.isContextLost?.()) throw Error('Canvas 2D');
  const {canvas} = context;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  // Resizing resets the transform. Replace even transparent pixels on every frame.
  context.setTransform(-1,0,0,1,width,0);
  context.globalCompositeOperation = 'copy';
  context.drawImage(frame,0,0,width,height);
  return canvas;
}

// Pose indices in the original view. The nose stays central, each eye has three points.
const opposite = [
  0, 4,5,6, 1,2,3, 8,7, 10,9,
  12,11, 14,13, 16,15, 18,17, 20,19, 22,21,
  24,23, 26,25, 28,27, 30,29, 32,31,
];

function originalView(points) {
  const result = new Array(points.length);
  points.forEach((p,i) => {
    // Keep out-of-frame coordinates outside and confidence attached to the same joint.
    result[opposite[i] ?? i] = p && {...p,x:Number.isFinite(p.x) ? 1-p.x : NaN};
  });
  return result;
}

const laptopFocus = {numPoses:1,minPoseDetectionConfidence:.32};

// Detector.observe requires a shoulder span of at least 46 monitor pixels.
// Check the raw joints even when the arms are too incomplete for fromLandmarks.
function shoulderView(landmarks,monitor) {
  if (landmarks.length!==1) return;
  const a=landmarks[0][11], b=landmarks[0][12];
  if (![a,b].every(p=>Number.isFinite(p?.x) && Number.isFinite(p.y) &&
      p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1)) return;
  const w=monitor.videoWidth || monitor.width, h=monitor.videoHeight || monitor.height;
  const span=Math.hypot(a.x*w-b.x*w,a.y*h-b.y*h);
  const x=(a.x+b.x)/2, y=(a.y+b.y)/2;
  const edge=Math.min(x,1-x,y,1-y)<.2;
  if (edge && span>0 && span<46) return 'tiny';
  if (!edge && span>=46 && [a,b].every(p=>p.visibility>=.62 && (p.presence??1)>=.62)) return 'framed';
}

function checkGPU(gl,focus,name) {
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const renderer = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
  const software = /swiftshader|llvmpipe|softpipe|software|basic render|warp|swrast|lavapipe/i.test(renderer);
  const hardware = /nvidia|radeon|amd|intel|apple|adreno|mali|powervr/i.test(renderer);
  if (!gl || gl.isContextLost() || software || (focus && !hardware)) {
    throw new GPUUnavailable(name+' GPU necesită WebGL 2 cu accelerare hardware.');
  }
}

export async function makeCameraModel(maxPeople=4, variant='lite', create=createPose) {
  const {run,...model} = await makeTracker(maxPeople,variant,create);
  return {...model,run(frame,time,monitor=frame,torsoFrame=false) {
    return poseResult(run(frame,time,monitor,torsoFrame),monitor);
  }};
}

// Each VIDEO tracker owns its clock, GPU context and foreground reacquisition state.
async function makeTracker(maxPeople,variant,create,duo=false) {
  const full = variant === 'full', focus = variant === 'auto' || full;
  if (full && !localLaptop()) throw new GPUUnavailable('Full GPU este disponibil doar pe laptopul local.');
  const model = full ? fullModel : heavyModel;
  const options = {
    runningMode:'VIDEO',
    ...(focus ? laptopFocus : {numPoses:maxPeople,minPoseDetectionConfidence:.5}),
    minPosePresenceConfidence:.5,minTrackingConfidence:.5,
  };
  let gl, api, mirror, padding, stamp=-1;
  let black, sawFramedBody=false, tinyFrames=0, lastSample=-Infinity, retryAt=0;
  function torsoInput(frame,region) {
    const width = region?.width ?? frame.videoWidth ?? frame.width, height = frame.videoHeight ?? frame.height;
    if (!region && !(width > height && height > 0)) return;
    padding ??= document.createElement('canvas').getContext('2d');
    if (!padding?.canvas || !padding.drawImage || !padding.fillRect || padding.isContextLost?.()) return;
    // Duo adds headroom independently of the existing rounded lower margin.
    const top = region ? Math.round(height * .25) : 0;
    const {canvas} = padding, bottom = top + Math.round(height * 1.6);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== bottom) canvas.height = bottom;
    if (region) padding.globalAlpha = 1;
    padding.globalCompositeOperation = 'copy';
    if (region) padding.drawImage(frame,region.offset,0,width,height,0,top,width,height);
    else padding.drawImage(frame,0,0,width,height);
    padding.globalCompositeOperation = 'source-over';
    padding.fillStyle = '#353535';
    if (top) padding.fillRect(0,0,width,top);
    padding.fillRect(0,top+height,width,bottom-top-height);
    return {canvas,scaleY:bottom/height,y0:top/bottom,y1:(top+height)/bottom};
  }
  function close() {
    try { api?.close(); } catch { /* A lost context must not block stopping the source. */ }
    if (mirror) mirror.canvas.width = mirror.canvas.height = 0;
    if (padding?.canvas) padding.canvas.width = padding.canvas.height = 0;
    if (black) black.width = black.height = 0;
    if ((full || duo) && gl) {
      try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* Already lost. */ }
    }
  }
  try {
    if (focus || variant === 'heavy') {
      // Keep Pose textures separate from the display filter and the analysis pixels.
      options.canvas = document.createElement('canvas');
      gl = options.canvas.getContext('webgl2', {failIfMajorPerformanceCaveat:true});
      checkGPU(gl,focus,model.name);
      const modelAssetBuffer = await gpuModel(model,focus);
      options.baseOptions = {modelAssetBuffer,delegate:'GPU'};
    } else {
      options.baseOptions = {modelAssetPath:new URL('./pose.task',location.href).href,delegate:'CPU'};
    }
    api = await create(options);
    if (gl) {
      // Compile before play(). Full reuses the surface for mirroring, Auto keeps it black.
      const blank = document.createElement('canvas').getContext('2d');
      if (duo && (!blank?.canvas || !blank.fillRect || blank.isContextLost?.())) {
        throw new GPUUnavailable('Analiza pentru 2 persoane necesită Canvas 2D.');
      }
      if (full) {
        if (!blank?.canvas || !blank.setTransform || !blank.drawImage || blank.isContextLost?.()) {
          throw new GPUUnavailable('Full GPU necesită Canvas 2D.');
        }
        mirror = blank;
      }
      if (blank && !gl.isContextLost()) {
        blank.canvas.width = blank.canvas.height = 256;
        if (variant==='auto') {
          black = blank.canvas;
          blank.fillRect?.(0,0,black.width,black.height);
        }
        api.detectForVideo(blank.canvas,++stamp);
      }
      if (gl.isContextLost()) throw new GPUUnavailable(model.name+' GPU a pierdut contextul WebGL la pornire.');
    }
  } catch (error) {
    close();
    throw error;
  }
  return {
    variant:full ? 'full' : gl ? 'heavy' : 'lite', focus, close,
    run(frame,time,monitor,torsoFrame=false,region){
      if (gl?.isContextLost()) throw Error('WebGL');
      const next=Math.max(stamp+1,Math.round(time*1000));
      // Give VIDEO a miss before the next image, only in a free millisecond.
      // Never spend a real frame's timestamp or return the auxiliary prediction.
      if (black && tinyFrames>=3 && next>=retryAt && next>stamp+1) {
        stamp=next-1;
        api.detectForVideo(black,stamp);
        if (gl.isContextLost()) throw Error('WebGL');
        tinyFrames=0;
        retryAt=next+1000;
      }
      stamp=next;
      const padded = variant === 'auto' && torsoFrame ? torsoInput(frame,region) : null;
      if (duo && !padded) throw Error('Canvas 2D');
      const input = mirror ? reflectedFrame(frame,mirror) : padded?.canvas ?? frame;
      let {landmarks}=api.detectForVideo(input,stamp);
      if ((full || duo) && gl.isContextLost()) throw Error('WebGL');
      // Undo the padding in crop coordinates before checking the local track.
      if (padded) landmarks = landmarks.map(points=>points.map(p=>{
        if (!Number.isFinite(p?.y)) return p;
        if (!region) return {...p,y:p.y*padded.scaleY};
        // Normalized endpoints keep the two real image edges exactly at 0 and 1.
        const {y0,y1} = padded;
        if (p.y<y0 || p.y>y1) return null;
        return {...p,y:(p.y-y0)/(y1-y0)};
      }));
      if (black && time>lastSample) {
        lastSample=time;
        const view=shoulderView(landmarks,monitor);
        // A miss breaks the streak, but this Auto run has still seen a foreground body.
        if (view==='framed') sawFramedBody=true;
        tinyFrames=sawFramedBody && view==='tiny' ? tinyFrames+1 : 0;
      }
      return mirror ? landmarks.map(originalView) : landmarks;
    },
  };
}

function duoResult(trackers,snapshot,frame,time,monitor) {
  const width = frame.videoWidth ?? frame.width, height = frame.videoHeight ?? frame.height;
  if (!(width>0 && height>0) || snapshot.isContextLost?.()) throw Error('Canvas 2D');
  // Freeze the source once. The second GPU call may outlast a video frame.
  const {canvas} = snapshot;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  snapshot.globalCompositeOperation = 'copy';
  snapshot.drawImage(frame,0,0,width,height);
  const crop = Math.round(width*.59);
  const local = {width:(monitor.videoWidth || monitor.width)*crop/width,height:monitor.videoHeight || monitor.height};
  const landmarks = [];
  for (const [side,tracker] of trackers.entries()) {
    const offset = side ? width-crop : 0;
    const poses = tracker.run(canvas,time,local,true,{offset,width:crop});
    if (poses.length !== 1) continue;
    const points = poses[0].map(p=>{
      // Extrapolated joints must not become visible in the neighbouring crop.
      if (!Number.isFinite(p?.x) || !Number.isFinite(p.y) || p.x<0 || p.x>1 || p.y<0 || p.y>1) return null;
      const point = {...p,x:(offset+p.x*crop)/width};
      if (Number.isFinite(p.z)) point.z = p.z*crop/width;
      return point;
    });
    const a=points[11], b=points[12];
    if (!a || !b) continue;
    // At the seam count the centre once, on the right, even after rounding.
    const right = (a.x+b.x)/2 >= .5-Number.EPSILON;
    if (right !== Boolean(side)) continue;
    landmarks.push(points);
  }
  return poseResult(landmarks,monitor);
}

async function makeDuoModel(create,enabled) {
  const trackers = [];
  let snapshot;
  function close() {
    for (const tracker of trackers) tracker.close();
    if (snapshot?.canvas) snapshot.canvas.width = snapshot.canvas.height = 0;
  }
  try {
    snapshot = document.createElement('canvas').getContext('2d');
    if (!snapshot?.canvas || !snapshot.drawImage || snapshot.isContextLost?.()) {
      throw new GPUUnavailable('Analiza pentru 2 persoane necesită Canvas 2D.');
    }
    for (let i=0;i<2;i++) {
      trackers.push(await makeTracker(1,'auto',create,true));
      if (!enabled()) throw new GPUUnavailable('Analiza pentru 2 persoane a fost dezactivată.');
    }
  } catch (error) {
    close();
    throw error;
  }
  return {variant:'heavy',focus:false,duo:true,close,run(frame,time,monitor=frame) {
    return duoResult(trackers,snapshot,frame,time,monitor);
  }};
}

const labels = {auto:'Automat · laptop', lite:'Lite CPU', heavy:'Heavy GPU', full:'Full GPU'};
const closeUp = 'Prim-plan · 1 persoană';
const focusHint = closeUp+'. Pentru grup, alege „Heavy GPU · grup”.';
const duoHint = 'Prim-plan · 2 persoane · stânga și dreapta';

export class PoseControl {
  constructor(select, status, create=createPose) {
    this.select = select;
    this.status = status;
    this.create = create;
    const options = Array.from(select.options ?? []);
    const full = options.find(option => option.value === 'full');
    const hasAuto = options.some(option => option.value === 'auto');
    const laptop = (hasAuto || !!full) && localLaptop();
    if (full && !laptop) full.hidden = full.disabled = true;
    this.automatic = hasAuto && laptop;
    select.value = this.automatic ? 'auto' : 'lite';
    select.onchange = () => this.setState('ready');
    this.torso = globalThis.document?.getElementById?.('torsoFrame');
    this.duo = globalThis.document?.getElementById?.('duoFrame');
    this.frameOptions = [this.torso,this.duo].filter(Boolean);
    for (const box of this.frameOptions) {
      box.checked = false;
      box.onchange = () => {
        if (box.disabled) return;
        const other = box === this.duo ? this.torso : this.duo;
        if (box.checked && other) other.checked = false;
        this.setState('ready');
      };
    }
    if (this.frameOptions.length) {
      this.updateFrames();
      globalThis.window?.addEventListener?.('hashchange',()=>this.updateFrames());
      globalThis.window?.addEventListener?.('popstate',()=>this.updateFrames());
    }
  }

  framesAvailable() {
    if (!this.automatic || this.select.value !== 'auto') return false;
    if (this.model && !(this.model.variant === 'heavy' && (this.model.focus || this.model.duo))) return false;
    const source = document.getElementById?.('source')?.dataset?.source;
    if (source !== 'camera' && source !== 'video') return false;
    // The DJI receiver also calls its source "camera".
    const url = new URL(location.href);
    return document.documentElement?.dataset?.drone !== '1' && document.body?.dataset?.drone !== '1'
      && url.hash !== '#drone' && !url.searchParams.getAll('drone').includes('1');
  }

  updateFrames() {
    if (!this.frameOptions.length) return;
    const show = this.framesAvailable();
    for (const box of this.frameOptions) {
      if (box.parentElement) box.parentElement.hidden = !show;
      box.hidden = !show;
      box.disabled = !show || this.select.disabled || Boolean(this.model);
      if (!show) box.checked = false;
    }
    if (!show) this.useTorso = false;
  }

  setState(phase) {
    if (phase === 'ready') this.warning = '';
    this.select.disabled = phase === 'loading' || Boolean(this.model);
    this.updateFrames();
    const variant = this.model?.variant ?? this.select.value;
    const label = labels[variant];
    const hint = variant === 'full' ? closeUp : focusHint;
    const scope = this.model ? ' · '+(this.model.duo ? duoHint : this.model.focus ? hint : 'max. 4 persoane') : '';
    const message = phase === 'loading' ? 'Pregătire · '+label
      : phase === 'playing' && this.model ? 'Activ · '+label+(variant === 'lite' ? '' : ' prin MediaPipe')+scope
      : phase === 'paused' ? 'Pauză · '+label+scope
      : phase === 'stopped' ? 'Oprit' : phase === 'finished' ? 'Redare încheiată'
      : this.select.value === 'heavy' ? 'Experimental · necesită WebGL 2'
      : this.select.value === 'full' ? closeUp
      : this.select.value === 'auto' && this.automatic ? (this.duo?.checked ? duoHint : focusHint) : 'În așteptare';
    this.status.dataset.warn = String(Boolean(this.warning));
    this.status.textContent = this.warning ? message+' · '+this.warning : message;
  }

  async load(current) {
    if (this.model) return;
    let loaded;
    const mode = this.select.value;
    for (const box of this.frameOptions) box.disabled = true;
    const duoEnabled = () => this.duo?.checked === true && this.framesAvailable();
    const duo = duoEnabled();
    this.useTorso = !duo && this.torso?.checked === true && this.framesAvailable();
    if (mode === 'full' || mode === 'heavy' || (mode === 'auto' && this.automatic)) {
      try {
        loaded = duo ? await makeDuoModel(this.create,()=>current() && duoEnabled())
          : await makeCameraModel(4,mode,this.create);
      } catch (error) {
        if (!current()) return;
        if (mode !== 'auto') this.select.value = 'lite';
        this.warning = error instanceof GPUUnavailable ? error.message
          : labels[mode === 'auto' ? 'heavy' : mode]+' nu a pornit. Verifică modelul și compatibilitatea GPU.';
        this.setState('loading');
      }
    }
    if (!loaded) {
      try {
        loaded = await makeCameraModel(4,'lite',this.create);
      } catch (error) {
        if (current()) this.warning = 'Lite CPU nu a pornit. Rulează npm run setup.';
        throw error;
      }
    }
    if (current()) {
      this.model = loaded;
      this.updateFrames();
    } else loaded.close();
  }

  run(frame,time,monitor) {
    try {
      if (this.model.duo && (!this.duo.checked || !this.framesAvailable())) {
        throw Error('Analiza pentru 2 persoane a fost dezactivată.');
      }
      return this.model.run(frame,time,monitor,this.useTorso && this.framesAvailable());
    } catch (error) {
      // Do not mix two trackers in a hold already in progress.
      const {variant} = this.model;
      if (variant === 'heavy' || variant === 'full') {
        this.select.value = 'lite';
        this.warning = labels[variant]+' s-a oprit. Repornește proba cu Lite CPU.';
        if (variant === 'full' || this.model.duo) this.close();
      }
      throw error;
    }
  }

  close() {
    this.model?.close();
    this.model = null;
  }
}
