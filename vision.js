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

class HeavyUnavailable extends Error {}

// Same pinned Pose Landmarker Heavy v1 as setup:heavy. Verify the bytes actually served.
const heavySHA256 = '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b';

function localLaptop() {
  const {protocol,hostname} = new URL(location.href);
  const mobile = navigator.userAgentData?.mobile || /mobile|android|iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1') && !mobile;
}

async function heavyModel(automatic) {
  if (automatic && !globalThis.crypto?.subtle?.digest) {
    throw new HeavyUnavailable('Browserul nu poate verifica amprenta SHA-256 a modelului Heavy.');
  }
  const response = await fetch(new URL('./pose-heavy.task',location.href),
    {mode:'same-origin',redirect:'error',cache:'no-store'});
  if (!response.ok) throw new HeavyUnavailable(response.status === 404
    ? 'Lipsește pose-heavy.task. Rulează npm run setup:heavy.'
    : 'Fișierul Heavy nu este disponibil local.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (automatic) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    const hash = Array.from(digest,byte => byte.toString(16).padStart(2,'0')).join('');
    if (hash !== heavySHA256) throw new HeavyUnavailable('Amprenta SHA-256 a modelului Heavy diferă.');
  }
  return bytes;
}

const laptopFocus = {numPoses:1,minPoseDetectionConfidence:.32};

export async function makeCameraModel(maxPeople=4, variant='lite', create=createPose) {
  const automatic = variant === 'auto';
  const options = {
    runningMode:'VIDEO',
    ...(automatic ? laptopFocus : {numPoses:maxPeople,minPoseDetectionConfidence:.5}),
    minPosePresenceConfidence:.5,minTrackingConfidence:.5,
  };
  let gl;
  if (automatic || variant === 'heavy') {
    // Keep Pose textures separate from the display filter and the analysis pixels.
    options.canvas = document.createElement('canvas');
    gl = options.canvas.getContext('webgl2', {failIfMajorPerformanceCaveat:true});
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    const software = /swiftshader|llvmpipe|softpipe|software|basic render|warp|swrast|lavapipe/i.test(renderer);
    const hardware = /nvidia|radeon|amd|intel|apple|adreno|mali|powervr/i.test(renderer);
    if (!gl || gl.isContextLost() || software || (automatic && !hardware)) {
      throw new HeavyUnavailable('Heavy GPU necesită WebGL 2 cu accelerare hardware.');
    }
    const modelAssetBuffer = await heavyModel(automatic);
    options.baseOptions = {modelAssetBuffer,delegate:'GPU'};
  } else {
    options.baseOptions = {modelAssetPath:new URL('./pose.task',location.href).href,delegate:'CPU'};
  }
  const api = await create(options);
  function close() {
    try { api.close(); } catch { /* A lost context must not block stopping the source. */ }
  }
  let stamp=-1;
  if (gl) {
    // Compile the GPU pipeline before play(), without sampling or advancing the video.
    try {
      const blank = document.createElement('canvas').getContext('2d');
      if (blank && !gl.isContextLost()) {
        blank.canvas.width = blank.canvas.height = 256;
        api.detectForVideo(blank.canvas,++stamp);
      }
      if (gl.isContextLost()) throw new HeavyUnavailable('Heavy GPU a pierdut contextul WebGL la pornire.');
    } catch (error) {
      close();
      throw error;
    }
  }
  return {
    variant:gl ? 'heavy' : 'lite', focus:automatic, close,
    run(frame,time,monitor=frame){
      if (gl?.isContextLost()) throw Error('WebGL');
      stamp=Math.max(stamp+1,Math.round(time*1000));
      const {landmarks}=api.detectForVideo(frame,stamp);
      return poseResult(landmarks,monitor);
    },
  };
}

const labels = {auto:'Automat · laptop', lite:'Lite CPU', heavy:'Heavy GPU'};
const focusHint = 'Prim-plan · 1 persoană. Pentru grup, alege „Heavy GPU · grup”.';

export class PoseControl {
  constructor(select, status, create=createPose) {
    this.select = select;
    this.status = status;
    this.create = create;
    this.automatic = Array.from(select.options ?? []).some(option => option.value === 'auto') && localLaptop();
    select.value = this.automatic ? 'auto' : 'lite';
    select.onchange = () => this.setState('ready');
  }

  setState(phase) {
    if (phase === 'ready') this.warning = '';
    this.select.disabled = phase === 'loading' || Boolean(this.model);
    const label = labels[this.model?.variant ?? this.select.value];
    const scope = this.model ? ' · '+(this.model.focus ? focusHint : 'max. 4 persoane') : '';
    const message = phase === 'loading' ? 'Pregătire · '+label
      : phase === 'playing' && this.model ? 'Activ · '+label+(this.model.variant === 'heavy' ? ' prin MediaPipe' : '')+scope
      : phase === 'paused' ? 'Pauză · '+label+scope
      : phase === 'stopped' ? 'Oprit' : phase === 'finished' ? 'Redare încheiată'
      : this.select.value === 'heavy' ? 'Experimental · necesită WebGL 2'
      : this.select.value === 'auto' && this.automatic ? focusHint : 'În așteptare';
    this.status.dataset.warn = String(Boolean(this.warning));
    this.status.textContent = this.warning ? message+' · '+this.warning : message;
  }

  async load(current) {
    if (this.model) return;
    let loaded;
    const mode = this.select.value;
    if (mode === 'heavy' || (mode === 'auto' && this.automatic)) {
      try {
        loaded = await makeCameraModel(4,mode,this.create);
      } catch (error) {
        if (!current()) return;
        if (mode === 'heavy') this.select.value = 'lite';
        this.warning = error instanceof HeavyUnavailable ? error.message
          : 'Heavy GPU nu a pornit. Verifică modelul și compatibilitatea GPU.';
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
    if (current()) this.model = loaded;
    else loaded.close();
  }

  run(frame,time,monitor) {
    try {
      return this.model.run(frame,time,monitor);
    } catch (error) {
      // Do not mix two trackers in a hold already in progress.
      if (this.model.variant === 'heavy') {
        this.select.value = 'lite';
        this.warning = 'Heavy GPU s-a oprit. Repornește proba cu Lite CPU.';
      }
      throw error;
    }
  }

  close() {
    this.model?.close();
    this.model = null;
  }
}
