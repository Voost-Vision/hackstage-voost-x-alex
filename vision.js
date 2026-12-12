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

export async function makeCameraModel(maxPeople=4, variant='lite', create=createPose) {
  const options = {
    runningMode:'VIDEO',numPoses:maxPeople,minPoseDetectionConfidence:.5,
    minPosePresenceConfidence:.5,minTrackingConfidence:.5,
  };
  let gl;
  if (variant === 'heavy') {
    const response = await fetch(new URL('./pose-heavy.task',location.href), {mode:'same-origin',redirect:'error'});
    if (!response.ok) throw new HeavyUnavailable(response.status === 404
      ? 'Lipsește pose-heavy.task. Rulează npm run setup:heavy.'
      : 'Fișierul Heavy nu este disponibil local.');
    const modelAssetBuffer = new Uint8Array(await response.arrayBuffer());
    // Keep Pose textures separate from the display filter and the analysis pixels.
    options.canvas = document.createElement('canvas');
    gl = options.canvas.getContext('webgl2', {failIfMajorPerformanceCaveat:true});
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    if (!gl || gl.isContextLost() || /swiftshader|llvmpipe|softpipe|software|basic render|warp/i.test(renderer)) {
      throw new HeavyUnavailable('Heavy GPU necesită WebGL 2 cu accelerare hardware.');
    }
    options.baseOptions = {modelAssetBuffer,delegate:'GPU'};
  } else {
    options.baseOptions = {modelAssetPath:new URL('./pose.task',location.href).href,delegate:'CPU'};
  }
  const api = await create(options);
  function close() {
    try { api.close(); } catch { /* A lost context must not block stopping the source. */ }
  }
  if (gl?.isContextLost()) {
    close();
    throw new HeavyUnavailable('Heavy GPU a pierdut contextul WebGL la pornire.');
  }
  let stamp=-1;
  return {
    variant, close,
    run(frame,time,monitor=frame){
      if (gl?.isContextLost()) throw Error('WebGL');
      stamp=Math.max(stamp+1,Math.round(time*1000));
      const {landmarks}=api.detectForVideo(frame,stamp);
      return poseResult(landmarks,monitor);
    },
  };
}

const labels = {lite:'Lite CPU', heavy:'Heavy GPU'};

export class PoseControl {
  constructor(select, status, create=createPose) {
    this.select = select;
    this.status = status;
    this.create = create;
    select.value = 'lite';
    select.onchange = () => this.setState('ready');
  }

  setState(phase) {
    if (phase === 'ready') this.warning = '';
    this.select.disabled = phase === 'loading' || Boolean(this.model);
    const label = labels[this.model?.variant ?? this.select.value];
    const message = phase === 'loading' ? 'Pregătire · '+label
      : phase === 'playing' && this.model ? 'Activ · '+label+(this.model.variant === 'heavy' ? ' prin MediaPipe' : '')
      : phase === 'paused' ? 'Pauză · '+label
      : phase === 'stopped' ? 'Oprit' : phase === 'finished' ? 'Redare încheiată'
      : this.select.value === 'heavy' ? 'Necesită WebGL 2' : 'În așteptare';
    this.status.dataset.warn = String(Boolean(this.warning));
    this.status.textContent = this.warning ? message+' · '+this.warning : message;
  }

  async load(current) {
    if (this.model) return;
    let loaded;
    if (this.select.value === 'heavy') {
      try {
        loaded = await makeCameraModel(4,'heavy',this.create);
      } catch (error) {
        if (!current()) return;
        this.select.value = 'lite';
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
