import { drawScene } from './scene.js';
import * as detection from './detector.js';
import { PoseControl } from './vision.js';
import { HandOverlay } from './hands.js';
import { liveGuidance, RecentAnalysis } from './guidance.js';
import { Cadence } from './cadence.js';
import { CrossReview, ReviewEpisodes } from './cross-review.js';
import { SleeveReview } from './sleeve-review.js';
import { Framing, AnalysisResolution, analysisFrame, pointInImage, drawVideoFrame, drawOverview, cameraZoom } from './zoom.js';
import { captureDetail, signalRegion, DetailPanel } from './detail.js';
import { LiveClarity } from './clarity.js';
import { ArchiveRun, isLaptop } from './archive.js';

export { drawVideoFrame };

const { Detector, holdSeconds } = detection;
const zone = 'Scena Nord';
const demoDuration = 60000;
const publicDemoOrigins = new Set(['https://voost-x-demo.voostvision.ro', 'https://x.voostvision.ro']);

function isPublicDemo() {
  if (publicDemoOrigins.has(location.origin)) return true;
  return location.origin === 'https://voostvision.ro' &&
    (location.pathname === '/voost-x/' || location.pathname === '/voost-x/index.html') &&
    import.meta.url === 'https://voostvision.ro/voost-x/app.js';
}

export class Session {
  constructor(source, now = () => performance.now()) {
    this.source = source;
    this.now = now;
    this.events = [];
    this.started = null;
    this.duration = 0;
    this.complete = false;
  }
  start() {
    this.started ??= this.now();
  }
  elapsed() {
    return Math.round(this.duration + (this.started === null ? 0 : this.now() - this.started));
  }
  pause() {
    this.duration = this.elapsed();
    this.started = null;
  }
  shown(frame, sampledAt) {
    const frame_ms = Math.round(frame), elapsed = this.elapsed();
    // Playback can advance before play() resolves. Keep the processing
    // delay even when the media clock is ahead of the session clock.
    const processing = sampledAt === undefined ? 0 : Math.max(0, elapsed - sampledAt);
    this.events.push({zone, frame_ms, shown_ms: Math.max(elapsed, frame_ms + processing)});
  }
  finish(duration) {
    this.pause();
    this.duration = duration;
    this.complete = true;
  }
  export() {
    return {
      source: this.source,
      status: this.complete ? 'complete' : 'interrupted',
      duration_ms: this.elapsed(),
      events: this.events.map(event => ({...event})),
    };
  }
}

export function cameraConstraints(id) {
  const choice = ['user','environment'].includes(id)
    ? {facingMode: {ideal: id}} : {deviceId: {exact: id}};
  // Prefer a tall native mode. Leave the other axis to the camera.
  return {audio: false, video: {...choice, resizeMode: {exact: 'none'}, height: {ideal: 2160}}};
}

export async function openCamera(media, id, current = () => true) {
  const request = cameraConstraints(id);
  try {
    return await media.getUserMedia(request);
  } catch (error) {
    if (!current() || error.name !== 'OverconstrainedError' ||
        (error.constraint && error.constraint !== 'resizeMode')) throw error;
    // Keep the selected device and preference for a high native resolution.
    return media.getUserMedia({...request, video: {...request.video, resizeMode: {ideal: 'none'}}});
  }
}

const clock = ms => {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
};
const holdLabel = String(holdSeconds).replace('.', ',') + ' s';
const waitingForArm = 'Se așteaptă brațul';

// A paused track carries progress for the operator only. Its last points
// are not measurements of this frame, even when another person is visible.
function observations(result) {
  const measured = item => item.paused !== true;
  if (result.active.every(measured) && result.events.every(measured)) return result;
  const events = result.events.filter(measured);
  return {...result,active:result.active.filter(measured),events,event:events.length > 0};
}

const tips = {
  demo: ['Simulare de un minut', 'Urmărește coatele verzi și încheieturile galbene. Spre final, participantul își acoperă fața cu X-ul pentru mai mult de ' + holdLabel + '.'],
  camera: ['Încadrare pe laptop sau telefon', 'Cuprinde umerii, coatele și încheieturile în cadru. Lasă loc deasupra mâinilor. Menține X-ul deasupra capului sau în fața lui cel puțin ' + holdLabel + '.'],
  video: ['Fișier de pe dispozitiv', 'Apasă „Pornește” pentru redare la viteză normală. Verifică dacă se văd ambele brațe de la umeri până la încheieturi.'],
};

// Optional image-only review. It has no reference to the session, archive or Pose.
function pixelMonitor(byId) {
  const bar = byId('pixelBar'), enabled = byId('pixelEnabled'), status = byId('pixelStatus');
  const cards = byId('pixelCards'), dialog = byId('pixelDialog'), photo = byId('pixelPhoto');
  const zoomPhoto = byId('pixelZoomPhoto'), zoomDetail = byId('pixelZoomDetail');
  const windowMs = 600;
  let verifier;
  const retained = new Map(), limit = 4, lifetime = 60_000;
  let analyzer, revision = 0, lastTime, showing;
  enabled.checked = false;

  function clearPhoto() {
    showing = null;
    photo.width = 0;
    zoomPhoto.width = 0;
    zoomPhoto.hidden = true;
    zoomDetail.textContent = '';
    byId('pixelDetail').textContent = '';
  }
  dialog.onclose = () => { if (!dialog.open) clearPhoto(); };
  function forget(event) {
    const item = retained.get(event);
    if (!item) return;
    clearTimeout(item.expiry);
    clearTimeout(item.deadline);
    retained.delete(event);
    if (showing === item) {
      if (dialog.open) dialog.close();
      clearPhoto();
    }
    item.thumb.width = item.crop.width = 0;
    item.card.onclick = null;
    item.card.remove();
  }
  function clearCards() {
    for (const event of retained.keys()) forget(event);
  }
  window.addEventListener('pagehide', () => { clearCards(); reset(); });

  function stamp(ms) {
    const time = Math.round(ms);
    return clock(time) + ',' + String(time % 1000).padStart(3,'0');
  }
  function showZoom({crop,verdict,detail}) {
    zoomDetail.textContent = verdict.textContent + ' · ' + detail.textContent;
    zoomPhoto.hidden = crop.hidden;
    zoomPhoto.width = crop.hidden ? 0 : crop.width;
    if (!crop.hidden) {
      zoomPhoto.height = crop.height;
      zoomPhoto.getContext('2d').drawImage(crop, 0, 0);
    }
  }
  function finishZoom(item, result, reason = 'Fără cadru nou') {
    if (!item.pending) return;
    const {crop,card,verdict,detail} = item;
    let confirmed = false;
    if (result?.image) {
      const {image,score,ms} = result;
      const pixels = typeof ImageData === 'undefined' || image instanceof ImageData
        ? image : new ImageData(image.data, image.width, image.height);
      crop.width = pixels.width;
      crop.height = pixels.height;
      crop.getContext('2d').putImageData(pixels, 0, 0);
      crop.hidden = false;
      const valid = Number.isInteger(score) && score >= 0 && score <= 100;
      confirmed = valid && score > 65 && result.confirmed === true;
      detail.textContent = 'Zoom ' + (valid ? score + '/100' : 'fără scor') + ' · ' + stamp(ms);
    } else detail.textContent = reason;
    clearTimeout(item.deadline);
    item.pending = false;
    card.dataset.confirmed = String(confirmed);
    verdict.textContent = confirmed ? 'Confirmat vizual' : 'Neconfirmat';
    if (showing === item) showZoom(item);
  }
  function stopZoom(reason) {
    for (const item of retained.values()) finishZoom(item, null, reason);
    try { verifier?.reset(); } catch { verifier = null; }
  }
  async function loadZoom() {
    const {PixelZoom} = await import('./pixel-zoom.js');
    const zoom = new PixelZoom();
    return {
      reset: () => zoom.reset(),
      sample(frame, ms, events) {
        for (const result of zoom.observe(frame, ms, events)) {
          const item = retained.get(result.event);
          if (!item?.pending) continue;
          // A crop may come from an earlier sample, but never from the trigger itself.
          if (result.image && !(result.ms > item.ms && result.ms <= ms && result.ms - item.ms <= windowMs)) continue;
          finishZoom(item,result);
        }
        for (const item of retained.values()) {
          if (ms - item.ms > windowMs) finishZoom(item);
        }
      },
    };
  }
  function showCard(source, frame, ms, event) {
    if (retained.has(event)) return;
    const {points,score} = event;
    if (!Number.isInteger(score) || score <= 65 || score > 100) return;
    if (!Array.isArray(points) || points.length !== 4 ||
        !points.every(p => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]))) return;
    const card = document.createElement('button'), thumb = document.createElement('canvas');
    const title = document.createElement('span'), info = document.createElement('small');
    const scale = Math.min(1, 256 / Math.max(frame.width, frame.height));
    thumb.width = Math.max(1, Math.round(frame.width * scale));
    thumb.height = Math.max(1, Math.round(frame.height * scale));
    const ctx = thumb.getContext('2d');
    ctx.drawImage(source, 0, 0, thumb.width, thumb.height);
    const xs = points.map(p => p[0] * scale), ys = points.map(p => p[1] * scale);
    const x = Math.max(2, Math.min(...xs) - 5), y = Math.max(2, Math.min(...ys) - 5);
    const w = Math.min(thumb.width - 2, Math.max(...xs) + 5) - x;
    const h = Math.min(thumb.height - 2, Math.max(...ys) + 5) - y;
    if (w <= 0 || h <= 0) return;
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffdb69';
    ctx.shadowColor = '#101412';
    ctx.shadowBlur = 3;
    ctx.strokeRect(x, y, w, h);
    info.textContent = 'Inițial ' + score + '/100 · ' + stamp(ms);
    title.textContent = 'Alertă vizuală de verificat';
    title.append(info, 'Vezi originalul →');
    const crop = document.createElement('canvas'), label = document.createElement('span');
    const verdict = document.createElement('span'), detail = document.createElement('small');
    crop.hidden = true;
    thumb.setAttribute('aria-label','Cadru larg cu zona marcată');
    crop.setAttribute('aria-label','Zoom digital pe un cadru nou');
    verdict.textContent = 'Se verifică…';
    detail.textContent = 'Zoom digital · 600 ms';
    label.setAttribute('aria-live','polite');
    label.append(verdict,detail);
    card.type = 'button';
    card.setAttribute('aria-haspopup','dialog');
    card.append(thumb, title, crop, label);
    const item = {card,thumb,crop,verdict,detail,ms,pending:true};
    const expires = performance.now() + lifetime;
    card.onclick = () => {
      if (performance.now() >= expires) return forget(event);
      showing = item;
      byId('pixelDetail').textContent = info.textContent;
      photo.width = frame.width;
      photo.height = frame.height;
      photo.getContext('2d').putImageData(frame, 0, 0);
      showZoom(item);
      dialog.showModal();
    };
    if (retained.size === limit) forget(retained.keys().next().value);
    retained.set(event,item);
    item.expiry = setTimeout(() => forget(event), lifetime);
    if (verifier) item.deadline = setTimeout(() => finishZoom(item), windowMs);
    else finishZoom(item, null, 'Zoom indisponibil');
    cards.prepend(card);
  }

  function unavailable() {
    clearCards();
    stopZoom();
    verifier = null;
    analyzer = null;
    enabled.checked = false;
    status.textContent = 'Mod indisponibil · analiza X continuă';
  }
  function reset() {
    lastTime = undefined;
    stopZoom('Verificare întreruptă');
    try { analyzer?.reset(); } catch { unavailable(); }
  }
  function disable() {
    revision++;
    clearCards();
    reset();
    verifier = null;
    analyzer = null;
    enabled.checked = false;
    status.textContent = 'Oprit';
  }
  enabled.onchange = async () => {
    if (!enabled.checked || bar.hidden) return disable();
    const request = ++revision;
    status.textContent = 'Se încarcă…';
    try {
      const app = new URL(import.meta.url);
      const local = app.protocol === 'file:' ? !app.hostname
        : ['http:','https:'].includes(app.protocol) && ['localhost','127.0.0.1','[::1]'].includes(app.hostname);
      if (app.origin !== location.origin || (!local && !isPublicDemo())) return unavailable();
      const [{PixelAlert},optionalZoom] = await Promise.all([
        import('./pixel-alert.js'), loadZoom().catch(() => null),
      ]);
      if (request !== revision) return;
      verifier = optionalZoom;
      analyzer = new PixelAlert();
      status.textContent = verifier ? 'Activ' : 'Activ · zoom indisponibil';
    } catch { if (request === revision) unavailable(); }
  };
  function source(visible, changed) {
    bar.hidden = !visible;
    if (!visible || changed) disable();
    else {
      clearCards();
      reset();
    }
  }
  function sample(raw, ms, afterGap) {
    if (!analyzer || !enabled.checked || bar.hidden) return;
    if (!afterGap && ms === lastTime) return;
    if (afterGap || (lastTime !== undefined && (ms <= lastTime || ms - lastTime > 900))) reset();
    if (!analyzer) return;
    lastTime = ms;
    try {
      const frame = raw.getImageData(0, 0, raw.canvas.width, raw.canvas.height);
      const {events} = analyzer.observe(frame, ms);
      for (const event of events) showCard(raw.canvas, frame, ms, event);
      try { verifier?.sample(frame, ms, events); } catch {
        stopZoom('Zoom indisponibil');
        verifier = null;
        status.textContent = 'Activ · zoom indisponibil';
      }
    } catch { unavailable(); }
  }
  return {source, reset, sample};
}

function monitor() {
  const drone = location.origin === 'http://127.0.0.1:8797' &&
    (document.documentElement?.dataset?.drone === '1' || document.body?.dataset?.drone === '1');
  const rapid = !drone && (isPublicDemo() ||
    (isLaptop(location.origin) && new URLSearchParams(location.search).get('rapid') === '1'));
  const labels = {demo:'Simulare', camera:drone ? 'DJI MINI 2' : 'Cameră', video:'Video local'};
  const byId = id => document.getElementById(id);
  const canvas = byId('screen'), context = canvas.getContext('2d');
  const sourceFrame = document.createElement('canvas');
  const raw = sourceFrame.getContext('2d', {willReadFrequently:true});
  const analysis = new AnalysisResolution(), analysisMode = byId('analysisMode');
  const pose = rapid ? null : new PoseControl(byId('poseMode'), byId('poseStatus'));
  const input = document.createElement('canvas').getContext('2d');
  analysisMode.value = 'auto';
  const clarity = byId('clarity'), original = byId('liveOriginal'), live = new LiveClarity();
  const trackHands = byId('trackHands'), hands = rapid ? null : new HandOverlay(byId('handLayer'), byId('handStatus'));
  const trackBody = byId('trackBody'), bodyLayer = byId('bodyLayer'), bodyBar = byId('bodyBar');
  trackHands.checked = !rapid;
  clarity.value = '100';
  let compareOriginal = false;
  const video = byId('video'), progress = document.querySelector('progress');
  const pixelsX = pixelMonitor(byId);
  for (const event of ['pause','waiting','stalled','seeking','emptied','resize']) {
    video.addEventListener?.(event, resetPixels);
  }
  const play = byId('play'), stop = byId('stop'), device = byId('device');
  const transport = byId('transport'), recording = byId('recording'), markX = byId('markX');
  const recordTime = byId('recordTime'), markFeedback = byId('markFeedback');
  const review = byId('review'), items = byId('items');
  const framingBar = byId('framing'), overview = byId('overview'), zoom = byId('zoom');
  const deviceZoom = byId('cameraZoom'), detail = new DetailPanel(byId);
  const buttons = {demo: byId('demo'), camera: byId('camera'), video: byId('load')};
  const archive = byId('archive'), saveTests = byId('saveTests');
  const local = isLaptop(location.origin,archive.dataset.archivePort);
  const pendingRuns = new Set();
  const cadence = new Cadence(), secondary = new CrossReview(), sleeves = new SleeveReview();
  const episodes=new ReviewEpisodes(), recent=new RecentAnalysis();
  const guideBar = byId('guideBar'), rate = byId('cadence');
  const suggestions = byId('suggestions'), possible = byId('possible');
  const reviewLink = byId('reviewLink');
  reviewLink.onclick = () => {
    const latest = suggestions.firstElementChild;
    if (!latest) return;
    latest.focus({preventScroll:true});
    latest.scrollIntoView({block:'center', inline:'nearest'});
  };
  const motionEnabled = byId('motionEnabled'), motionHost = byId('motionMap');
  let motionFocus, motionMap;
  motionEnabled.checked = !rapid;

  // The optional display can fail to load or draw without stopping the monitor.
  function motionUnavailable() {
    motionFocus = motionMap = null;
    motionEnabled.checked = false;
    motionEnabled.disabled = true;
    motionHost.replaceChildren();
    byId('motionError').textContent = 'Hartă indisponibilă. Analiza X rămâne disponibilă.';
  }
  if (!rapid) Promise.all([import('./motion.js'), import('./motion-map.js')]).then(([{MotionFocus}, {MotionMap}]) => {
    motionFocus = new MotionFocus();
    motionMap = new MotionMap(motionHost);
  }).catch(motionUnavailable);

  function clearMotion() {
    try {
      motionFocus?.reset();
      motionMap?.clear();
    } catch { motionUnavailable(); }
  }
  motionEnabled.onchange = () => {
    motionHost.hidden = !motionEnabled.checked;
    clearMotion();
  };
  function displayMotion(landmarks, result, frameInMs) {
    if (!motionEnabled.checked || !motionMap) return;
    try {
      const data = motionFocus.observe(landmarks, result.active, canvas.width, canvas.height, frameInMs);
      if (!data.people.length) return clearMotion();
      motionMap.draw(data, sourceFrame);
    } catch { motionUnavailable(); }
  }

  function clearFeedback() {
    resetPixels();
    clearMotion();
    cadence.reset();
    episodes.reset();
    secondary.reset();
    sleeves.reset();
    guideBar.hidden = true;
    rate.textContent = '';
  }
  function feedback(landmarks, result, time, waiting) {
    const {hz,slow} = cadence.push(time);
    rate.textContent = hz ? hz.toFixed(1).replace('.',',') + ' analize/s' + (slow ? ' · lent' : '') : '';
    rate.dataset.slow = String(slow);
    const total = result.active.length + waiting.length;
    guideBar.dataset.active = String(total > 0);
    const messages = result.active.length || !waiting.length ? [liveGuidance(landmarks,result)] : [];
    for (const {held,points} of waiting) {
      const x = (points?.[0]?.[0] + points?.[1]?.[0]) / 2;
      const side = total > 1 && Number.isFinite(x) ? (x < canvas.width/2 ? 'Stânga · ' : 'Dreapta · ') : '';
      messages.push(side + liveGuidance(landmarks,{active:[{held}]}) + ' ' + waitingForArm + '.');
    }
    byId('guidance').textContent = messages.join(' ');
    guideBar.hidden = false;
  }
  archive.hidden = !local;
  saveTests.checked = local;
  let session, detector, mode, reviewing, url, selectedFile, run;
  let phase, raf, generation = 0, lastSample, lastFresh, recordTimer;
  let frameWatch, lastVideoFrame, lastFileSample;
  let adjusting = false;
  let body;

  // The optional analyzer unchecks itself on failure. In this mode there
  // is no second detector, so its usual fallback message would be wrong.
  const pixelEnabled = byId('pixelEnabled'), pixelStatus = byId('pixelStatus');
  let pixelRequest, requestedPixels = false;
  function rapidStatus(sampled = false) {
    if (!rapid || !isLocalSource()) return;
    const off = !pixelEnabled.checked;
    const status = off ? (requestedPixels ? 'Indisponibil' : 'Oprit')
      : pixelRequest ? 'Se încarcă…' : phase !== 'playing' ? 'Pregătit'
      : sampled ? 'Activ' : 'Se așteaptă imaginea';
    if (pixelStatus.textContent !== status) pixelStatus.textContent = status;
    const info = byId('poseStatus');
    const message = off ? 'Mod rapid · analiza X este oprită. Bifează „X rapid din imagine” pentru a reîncerca.'
      : 'Mod rapid · X doar din imagine, fără schelet sau urmărirea mâinilor.';
    if (info.textContent !== message) info.textContent = message;
    info.dataset.warn = String(off);
    if (phase === 'playing') {
      if (off) indicate('Analiză oprită', 'Doar imagine · X rapid ' + status.toLowerCase(), true);
      else indicate('X rapid', pixelRequest || !sampled ? status : 'Verifică manual potrivirile');
    }
  }
  function resetPixels() {
    pixelsX.reset();
    rapidStatus();
  }

  // An optional renderer must never block Pose or the hand worker.
  function bodyUnavailable() {
    body = null;
    if (bodyLayer) {
      bodyLayer.hidden = true;
      bodyLayer.width = 0; // Discard even a partially painted frame if clear() failed.
    }
    trackBody.checked = false;
    trackBody.disabled = true;
    const legend = byId('bodyLegend');
    if (legend) legend.textContent = 'Schelet indisponibil. Analiza X rămâne disponibilă.';
  }
  function clearBody() {
    if (!bodyLayer || bodyLayer.hidden) return;
    bodyLayer.hidden = true;
    try { body?.clear(); } catch { bodyUnavailable(); }
  }
  if (rapid) {
    byId('poseMode').disabled = true;
    for (const box of [trackBody, trackHands, motionEnabled, byId('torsoFrame'), byId('duoFrame')]) {
      if (box) {
        box.checked = false;
        box.disabled = true;
      }
    }
    const change = pixelEnabled.onchange;
    pixelEnabled.onchange = async () => {
      requestedPixels = pixelEnabled.checked;
      const request = pixelRequest = change();
      rapidStatus();
      await request;
      if (request !== pixelRequest) return;
      pixelRequest = null;
      rapidStatus();
    };
  } else if (trackBody && bodyLayer) {
    trackBody.checked = true;
    trackBody.onchange = clearBody;
    video.onresize = video.onwaiting = video.onpause = video.onemptied = clearBody;
    video.onstalled = video.onseeking = clearBody;
    window.addEventListener('resize', clearBody);
    import('./skeleton.js').then(({SkeletonOverlay}) => {
      body = new SkeletonOverlay(bodyLayer);
    }).catch(bodyUnavailable);
  } else if (trackBody) bodyUnavailable();

  function showBody(landmarks) {
    if (!body || !trackBody.checked || compareOriginal || document.hidden || !landmarks.length) {
      clearBody();
      return false;
    }
    try {
      if (bodyLayer.width !== canvas.width) bodyLayer.width = canvas.width;
      if (bodyLayer.height !== canvas.height) bodyLayer.height = canvas.height;
      bodyLayer.hidden = false;
      body.draw(landmarks, canvas);
      return !bodyLayer.hidden;
    } catch {
      bodyUnavailable();
      return false;
    }
  }

  function isLocalSource() {
    return !drone && (mode === 'camera' || mode === 'video');
  }

  function resetDetector(previous) {
    if (rapid && isLocalSource()) return;
    // A held gesture must start over even when its new position looks identical.
    detector = previous ? detector.reframed(previous,framing.crop,canvas.width,canvas.height,framing.monitor) : new Detector();
    detector.sticky = isLocalSource();
  }

  const framing = new Framing(previous => {
    resetDetector(previous);
    detail.clear();
    clearBody();
    hands?.clear();
    if (phase==='playing' && previous) {
      pixelsX.reset();
      clearMotion();
      secondary.reset();
      sleeves.reset();
      episodes.reset();
      byId('guidance').textContent='Încadrare nouă · verifică brațele în zona analizată.';
      guideBar.dataset.active='false';
    } else clearFeedback();
    resetAnalysis();
    if (!framing.width) return;
    byId('individualRow').hidden = framing.width <= Math.round(framing.height*.75);
    byId('individual').checked = framing.individual;
    const cropped = framing.individual || framing.zoom > 1;
    zoom.value = framing.zoom;
    byId('factor').textContent = factorLabel(framing.zoom);
    byId('scope').dataset.crop = String(cropped);
    byId('scope').textContent = cropped ? 'Se analizează doar zona verde' : 'Se analizează cadrul întreg';
    byId('zoomHint').textContent = cropped
      ? 'Exteriorul nu este monitorizat. Atinge imaginea sau miniatura pentru a muta zona.'
      : 'Atinge imaginea pentru 3×. Mută zona din miniatură.';
    byId('resetZoom').disabled = !cropped;
    if (phase === 'playing') indicate('Încadrare nouă', 'Cronometrarea gestului reîncepe');
  });
  video.muted = true;
  video.playsInline = true;

  function trackingControls() {
    byId('handBar').hidden = rapid || mode === 'demo';
    if (bodyBar) bodyBar.hidden = rapid || mode === 'demo';
    if (rapid) return;
    if (phase !== 'playing' || compareOriginal || adjusting) clearBody();
    if (!trackHands.checked || compareOriginal || adjusting) {
      secondary.reset();
      sleeves.reset();
    }
    hands.setState(mode === 'demo' || !trackHands.checked ? 'off'
      : !['playing','loading','paused'].includes(phase) ? phase
      : compareOriginal ? 'original' : adjusting ? 'zoom'
      : phase === 'playing' ? 'live' : phase);
  }
  trackHands.onchange = trackingControls;

  function showAnalysis() {
    const {width, height} = analysis.size;
    byId('analysisResolution').textContent = 'Analiză X · ' + width + ' × ' + height + ' px';
    run?.setting(configuration());
  }

  function resetAnalysis() {
    const crop = framing.width ? framing.crop : null;
    analysis.reset(crop, analysisMode.value);
    if (!crop) {
      byId('resolution').textContent = byId('analysisResolution').textContent = '';
      return;
    }
    byId('resolution').textContent = (framing.individual || framing.zoom > 1 ? 'Decupaj' : 'Sursă') + ' · ' + crop.w + ' × ' + crop.h + ' px';
    showAnalysis();
  }
  // Changing only the input size preserves the current hold and its latch.
  analysisMode.onchange = resetAnalysis;

  function configuration() {
    return {at_ms:session.elapsed(),hold_ms:holdSeconds*1000,zoom:framing.zoom,
      camera_zoom:drone ? null : cameraZoom(video.srcObject?.getVideoTracks()[0])?.value ?? null,
      ...(mode === 'demo' ? {} : analysis.settings),
      crop:framing.width ? framing.crop : null,source_width:framing.width || (mode==='demo'?960:null),
      source_height:framing.height || (mode==='demo'?540:null),clarity:clarity.valueAsNumber,original:compareOriginal};
  }

  function beginArchive() {
    if (!local || !saveTests.checked) return;
    byId('archiveLabel').textContent = 'Arhivare locală pornită';
    const current = session, notice = ArchiveRun.notice(byId('archiveStatus'),labels[mode]);
    run = new ArchiveRun({source:mode,file:selectedFile,settings:configuration(),elapsed:()=>current.elapsed(),
      notify(state,text,id,bytes) {
        notice(state,text,id,bytes);
        if (state==='failed' && current===session) recordingControls();
      }});
  }

  function finishArchive(reason, complete = false) {
    const previous = run;
    if (!previous || previous.closing) return;
    pendingRuns.add(previous);
    previous.finish(reason,complete).finally(()=>pendingRuns.delete(previous));
  }

  saveTests.onchange = () => {
    const enabled = saveTests.checked;
    if (!enabled) {
      for (const previous of pendingRuns) previous.finish('disabled');
      finishArchive('disabled');
      run = null;
    }
    byId('archiveLabel').textContent = enabled ? 'Arhivare de la următoarea probă' : 'Arhivare oprită';
    if (mode==='camera') {
      controls(phase);
      if (phase==='ready') cameraNotice();
    }
  };

  function cameraNotice() {
    if (drone) {
      notice('Când receptorul primește imaginea de la DJI MINI 2, apasă „'+play.textContent+'”.');
      return;
    }
    notice(local && saveTests.checked
      ? 'Alege camera și apasă „Înregistrează proba”. Filmăm fără microfon, chiar și fără semnalări.'
      : 'Camera este oprită. Alege sursa și apasă „'+play.textContent+'”.');
  }

  function recordingControls() {
    const hidden = !run?.recording;
    if (recording.hidden === hidden) return;
    recording.hidden = markX.hidden = hidden;
    markX.disabled = false;
    byId('clock').hidden = !hidden;
    stop.textContent = hidden ? 'Oprește' : 'Oprește și salvează';
    markFeedback.textContent = '';
    recent.reset();
    clearInterval(recordTimer);
    if (hidden) return;
    // Recording starts before analysis and continues between video frames.
    const refresh = () => {
      const value = clock(run.recordingMs);
      if (recordTime.textContent!==value) recordTime.textContent = value;
    };
    refresh();
    recordTimer = setInterval(refresh,250);
  }

  markX.onclick = () => {
    const mark = run?.markX();
    if (mark) markFeedback.textContent = 'Marcaj manual nr. '+run.report.manual_marks.length+
      ' · X la '+clock(mark.recording_ms)+' · '+recent.summary(mark.recording_ms);
  };

  function factorLabel(value) {
    return value.toLocaleString('ro-RO', {maximumFractionDigits: 2}) + '×';
  }

  function clearFraming() {
    framing.resize(0, 0);
    input.canvas.width = 0;
    framingBar.hidden = true;
    overview.getContext('2d').clearRect(0, 0, overview.width, overview.height);
    canvas.removeAttribute('role');
    canvas.removeAttribute('tabindex');
    canvas.removeAttribute('aria-describedby');
    byId('acceleration').textContent = 'Filtru live · în așteptarea imaginii';
  }

  function displayFrame() {
    if (canvas.width !== sourceFrame.width || canvas.height !== sourceFrame.height) {
      canvas.width = sourceFrame.width;
      canvas.height = sourceFrame.height;
      canvas.parentElement.classList.toggle('portrait', canvas.height > canvas.width);
    }
    const status = live.draw(sourceFrame, context, compareOriginal ? 0 : clarity.valueAsNumber);
    const message = status + ' · Doar afișare';
    if (byId('acceleration').textContent !== message) byId('acceleration').textContent = message;
  }

  function changeClarity(showOriginal) {
    compareOriginal = showOriginal;
    trackingControls();
    original.setAttribute('aria-pressed', String(showOriginal));
    byId('strength').textContent = clarity.value;
    if (mode === 'demo' || framing.width) displayFrame();
    run?.setting(configuration());
  }
  clarity.oninput = () => changeClarity(false);
  original.onclick = () => changeClarity(!compareOriginal);

  function renderVideo() {
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    framing.resize(video.videoWidth, video.videoHeight);
    const crop = framing.crop;
    drawVideoFrame(sourceFrame, raw, video, crop, framing.individual);
    displayFrame();
    if (rapid) return; // Stay at 1× and keep the whole image in view.
    drawOverview(overview, video, crop);
    if (framingBar.hidden) {
      framingBar.hidden = false;
      canvas.setAttribute('role', 'button');
      canvas.tabIndex = 0;
      canvas.setAttribute('aria-describedby', 'zoomHint scope');
    }
  }

  for (const surface of [canvas, overview]) {
    surface.onclick = event => {
      if (framingBar.hidden) return;
      const point = pointInImage(surface.getBoundingClientRect(), surface, event.clientX, event.clientY);
      if (!point) return;
      if (framing.focus(point, surface === overview)) renderVideo();
    };
    surface.onkeydown = event => {
      if (framingBar.hidden) return;
      const point = {ArrowLeft:[.25,.5], ArrowRight:[.75,.5], ArrowUp:[.5,.25],
        ArrowDown:[.5,.75], Enter:[.5,.5], ' ':[.5,.5]}[event.key];
      if (!point) return;
      event.preventDefault();
      if (framing.focus({x: point[0], y: point[1]})) renderVideo();
    };
  }
  zoom.oninput = () => {
    if (framing.set(zoom.valueAsNumber)) renderVideo();
  };
  byId('individual').onchange = event => {
    if (framing.setIndividual(event.target.checked)) renderVideo();
  };
  byId('resetZoom').onclick = () => {
    if (framing.setIndividual(false) || framing.set(1)) renderVideo();
  };
  byId('enhance').onclick = () => {
    if (framingBar.hidden || video.readyState < 2) return;
    framing.resize(video.videoWidth, video.videoHeight);
    const ms = mode === 'video' ? video.currentTime * 1000 : session.elapsed();
    try {
      detail.open(captureDetail(video, framing.crop), labels[mode] + ' · ' + clock(ms) + ' · ' + factorLabel(framing.zoom), clarity.valueAsNumber);
    } catch {
      byId('zoomHint').textContent = 'Cadrul nu a putut fi extras. Încearcă din nou.';
    }
  };

  function showCameraZoom(track) {
    const settings = drone ? null : cameraZoom(track);
    byId('cameraZoomRow').hidden = !settings;
    if (!settings) return;
    Object.assign(deviceZoom, settings);
    deviceZoom.disabled = false;
    byId('cameraFactor').textContent = factorLabel(settings.value);
  }

  deviceZoom.onchange = async () => {
    if (drone) return;
    const track = video.srcObject?.getVideoTracks()[0];
    if (adjusting || !cameraZoom(track)) return;
    const token = generation, requested = deviceZoom.valueAsNumber;
    adjusting = deviceZoom.disabled = true;
    pixelsX.reset();
    clearMotion();
    trackingControls();
    byId('cameraFactor').textContent = '…';
    indicate('Ajustare cameră', 'Analiză suspendată');
    try {
      await track.applyConstraints({...track.getConstraints?.(), advanced: [{zoom: requested}]});
    } catch { /* The actual value is read back below even if the driver declines. */ }
    if (token !== generation) return;
    adjusting = false;
    trackingControls();
    resetDetector();
    detail.clear();
    showCameraZoom(track);
    resetAnalysis();
    const confirmed = cameraZoom(track)?.value;
    if (confirmed === undefined || Math.abs(confirmed - requested) > .001) {
      run?.error('Zoom cameră neconfirmat');
      byId('cameraFactor').textContent += ' · cerere neconfirmată';
    }
  };

  window.voostExport = () => session.export();
  byId('export').onclick = () => {
    const file = new Blob([JSON.stringify(session.export(), null, 2)], {type:'application/json'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'voost-x-' + mode + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  };

  function indicate(state, quality = '', warning = false) {
    const node = byId('state');
    if (node.textContent !== state) node.textContent = state;
    if (byId('quality').textContent !== quality) byId('quality').textContent = quality;
    node.parentElement.dataset.warn = String(warning);
  }

  function notice(message = '') {
    byId('notice').hidden = !message;
    byId('notice').textContent = message;
  }

  function updateTime(ms) {
    const value = clock(ms);
    if (byId('clock').textContent !== value) byId('clock').textContent = value;
    if (mode === 'camera') return;
    const length = mode === 'demo' ? demoDuration : video.duration * 1000;
    const known = Number.isFinite(length) && length > 0;
    byId('duration').textContent = known ? clock(Math.round(length)) : '––:––';
    progress.max = known ? length / 1000 : 1;
    progress.value = known ? ms / 1000 : 0;
  }

  function controls(next) {
    phase = next;
    pose?.setState(phase);
    if (phase!=='playing') clearFeedback();
    else rapidStatus();
    trackingControls();
    const camera = mode === 'camera', running = phase === 'playing', busy = phase === 'loading';
    play.hidden = camera && (running || busy);
    play.disabled = busy;
    const cameraAction = !local ? 'Pornește camera' : saveTests.checked ? 'Înregistrează proba' : 'Pornește fără salvare';
    play.textContent = busy ? 'Se încarcă…' : running ? 'Pauză' : phase === 'paused' ? 'Continuă'
      : phase === 'finished' ? 'Reia' : camera ? cameraAction : 'Pornește';
    byId('restart').hidden = progress.hidden = byId('duration').hidden = camera;
    byId('restart').disabled = busy;
    byId('devices').hidden = byId('flip').hidden = drone || !camera;
    byId('flip').disabled = device.disabled = drone || busy;
    stop.hidden = !camera || !(running || busy);
    recordingControls();
  }

  function counts() {
    const pending = items.childElementCount;
    const total = session.events.length;
    const hints = suggestions.childElementCount;
    const count = byId('count');
    if (count.textContent !== String(pending)) count.textContent = String(pending);
    byId('total').textContent = total;
    byId('closed').textContent = total - pending;
    let label = '';
    if (hints) {
      const handsOnly = [...suggestions.children].every(card => card.dataset.handsOnly === 'true');
      label = handsOnly
        ? (hints === 1 ? '1 posibil X' : hints + ' X-uri posibile') + ' · verifică'
        : hints === 1 ? 'Vezi 1 indiciu' : 'Vezi ' + hints + ' indicii';
    }
    if (reviewLink.textContent !== label) reviewLink.textContent = label;
    if (!hints && document.activeElement === reviewLink) canvas.focus({preventScroll:true});
    reviewLink.hidden = possible.hidden = !hints;
    byId('empty').hidden = pending > 0 || hints > 0;
    byId('emptyTitle').textContent = total ? 'Toate semnalele au fost închise' : 'Niciun semnal';
  }

  function capture(source) {
    const copy = document.createElement('canvas');
    copy.width = source.width;
    copy.height = source.height;
    copy.getContext('2d').drawImage(source, 0, 0);
    return copy;
  }

  function mark(ctx, points) {
    ctx.save();
    ctx.strokeStyle = '#bdfa6a';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.shadowColor = '#111';
    ctx.shadowBlur = 4;
    ctx.beginPath();
    for (const i of [0,1]) {
      ctx.moveTo(...points[i]);
      ctx.lineTo(...points[i+2]);
    }
    ctx.stroke();
    ctx.restore();
  }

  function checkHands(sample, data) {
    if (!sample.landmarks || phase!=='playing' || mode==='demo' || adjusting || compareOriginal) return;
    const {width,pixels,handedness,landmarks} = data;
    const pairs = landmarks.map((points,i) => ({
      landmarks:points, handedness:handedness?.[i]?.[0]?.categoryName, score:handedness?.[i]?.[0]?.score,
    }));
    const hit = secondary.observe(sample.landmarks,pairs,width,pixels?.length/(4*width),sample.frame/1000,false,sample.foreground);
    const episode=sample.primary.review(secondary.activePoints,!!hit);
    if (!episode || !pixels) return;
    // Keep the clean, exact frame the worker actually saw, not a later video
    // frame. This card has no automatic event index and no archive verdict.
    const snapshot = document.createElement('canvas');
    snapshot.width=width;
    snapshot.height=pixels.length/(4*width);
    snapshot.getContext('2d').putImageData(new ImageData(pixels,width),0,0);
    episode.card=suggest(sample.frame,hit,snapshot);
  }

  function suggest(frame,hit,snapshot,sleeve=false) {
    const card=document.createElement('button'), title=document.createElement('span');
    const when=document.createElement('small'), action=document.createElement('em');
    const handsOnly=!sleeve && hit.fromHandsOnly===true && hit.ambiguous===true;
    card.className='event';
    if (handsOnly) card.dataset.handsOnly='true';
    card.setAttribute('aria-describedby','reviewInfo');
    title.textContent=sleeve ? 'Posibil X · verifică mânecile'
      : handsOnly ? 'Posibil X · verifică mâinile'
      : hit.ambiguous ? 'Brațe suprapuse · asociere incertă' : 'Posibil X · verifică brațele';
    when.textContent=clock(frame)+' · '+hit.held.toFixed(1).replace('.',',')+' s';
    action.textContent='Vezi originalul →';
    title.append(when,action);
    card.append(snapshot,title);
    card.onclick=()=>{
      reviewing=card;
      byId('reviewTitle').textContent='Verifică indiciul';
      byId('frame').replaceChildren(capture(snapshot));
      byId('enhanceSignal').hidden=true;
      byId('detail').textContent=handsOnly
        ? 'Modelele nu confirmă complet poziția coatelor. Verifică brațele în imaginea originală. Urmărește dacă antebrațele aceleiași persoane formează un X la nivelul capului sau deasupra. Indiciul nu generează o semnalare automată.'
        : 'Indiciu pentru verificare manuală. Urmărește fiecare braț de la umăr la mână. Imaginea trebuie să arate un singur corp cu antebrațele în X în dreptul capului sau deasupra. Închiderea nu generează o alertă.';
      review.returnValue='back';
      review.showModal();
    };
    suggestions.prepend(card);
    counts();
    // ReviewEpisodes removes this hint just before the signal is added.
    // Wait for that card and move focus only if its predecessor had focus.
    return {remove() {
      const focused = document.activeElement === card;
      card.remove();
      if (focused) queueMicrotask(() => (suggestions.firstElementChild || items.firstElementChild)?.focus());
    }};
  }

  function flag(frame, {points, partial, inferredHead, level, held}, sampledAt) {
    const card = document.createElement('button');
    card.className = 'event';
    const snapshot = capture(sourceFrame);
    let region = null;
    if (mode !== 'demo') {
      try {
        region = captureDetail(video, signalRegion(framing.crop, canvas, points));
      } catch { /* Optional detail capture must never suppress an alert. */ }
    }
    mark(snapshot.getContext('2d'), points);
    const label = document.createElement('span');
    label.textContent = level === 'head' ? 'Posibil X la nivelul capului' : 'Posibil X deasupra capului';
    const location = document.createElement('small'), action = document.createElement('em');
    location.textContent = zone + ' · ' + clock(frame);
    action.textContent = labels[mode] + ' · Verifică →';
    label.append(location, action);
    card.append(snapshot, label);
    card.onclick = () => {
      reviewing = card;
      byId('reviewTitle').textContent='Verifică semnalul';
      byId('frame').replaceChildren(capture(snapshot));
      byId('enhanceSignal').hidden = !region;
      byId('enhanceSignal').onclick = region ? () => detail.open(region, 'Semnal · ' + location.textContent, clarity.valueAsNumber) : null;
      byId('detail').textContent = labels[mode] + ' · ' + location.textContent +
        (partial ? ' · Umeri ascunși în simulare. ' : ' · ') +
        (inferredHead ? 'Poziția capului a fost estimată din umeri. ' : '') +
        'Verifică dacă antebrațele aceleiași persoane se intersectează la nivelul capului sau deasupra lui.';
      review.returnValue = 'back';
      review.showModal();
    };
    items.prepend(card);
    session.shown(frame, sampledAt);
    card.dataset.event = String(session.events.length-1);
    run?.event({...session.events.at(-1),level,inferredHead,partial,held_ms:Math.round(held*1000),
      settings:configuration(),verdict:null});
    counts();
  }

  review.onclose = () => {
    if (reviewing && ['verified','dismiss'].includes(review.returnValue)) {
      if (reviewing.dataset.event!==undefined) run?.verdict(Number(reviewing.dataset.event),review.returnValue);
      reviewing.remove();
      counts();
    }
    // A signal may have replaced the hint even while its dialog was open.
    if (reviewing && !reviewing.isConnected) {
      const nextHint = reviewing.dataset.event === undefined && suggestions.firstElementChild;
      (nextHint || items.firstElementChild || suggestions.firstElementChild || (play.hidden ? stop : play)).focus();
    }
    reviewing = null;
    byId('enhanceSignal').onclick = null;
    byId('frame').replaceChildren();
  };

  function observe(result, frame, sampledAt = frame, incomplete = false, waiting = false) {
    for (const event of result.events) flag(frame, event, sampledAt);
    if (!compareOriginal) for (const {points} of result.active) mark(context, points);
    if (waiting && !result.active.length) {
      indicate('X în observare', waitingForArm, true);
      return;
    }
    if (!result.visible) {
      indicate('Vizibilitate insuficientă', 'Verifică umerii, coatele și ambele încheieturi', true);
      return;
    }
    const warning = result.partial ? 'Umeri ascunși în simulare'
      : result.active.some(item => item.inferredHead) ? 'Poziția capului estimată din umeri'
      : incomplete ? 'Unele persoane nu se văd clar' : '';
    if (result.active.length) {
      indicate(result.active.some(item => item.sustained) ? 'X menținut' : 'X în observare',
        warning || 'Verificare manuală', Boolean(warning));
    } else {
      indicate('Monitorizare', warning || 'Brațe vizibile', Boolean(warning));
    }
  }

  const minVideoInterval = 1000 / 15;

  // First boundary at the earliest permitted analysis, then 80 ms of media
  // per slot (two frames at 25 fps, four at 50). Leave room for display jitter.
  // The microsecond allowance only resolves boundaries on rounded media clocks.
  function videoSlot(seconds) {
    return Math.floor((seconds * 1000 - minVideoInterval + .001) / 80);
  }

  video.addEventListener?.('seeking', () => {
    if (mode === 'video' && frameWatch) frameWatch.latest = null;
  });

  // Keep the animation loop alive for gap reporting even when video stalls.
  // Only the most recently presented frame can still be sampled from video.
  function watchVideoFrames() {
    if (typeof video.requestVideoFrameCallback !== 'function') return;
    const watch = {};
    frameWatch = watch;
    function presented(_, metadata) {
      if (frameWatch !== watch) return; // A late callback from before pause or reset.
      watch.latest = mode === 'video' && video.seeking ? null : metadata;
      watch.id = video.requestVideoFrameCallback(presented);
    }
    watch.id = video.requestVideoFrameCallback(presented);
  }

  function takeVideoFrame(afterGap) {
    const frame = frameWatch ? frameWatch.latest : {mediaTime:video.currentTime};
    if (frameWatch) frameWatch.latest = null;
    if (!Number.isFinite(frame?.mediaTime) || frame.mediaTime === lastVideoFrame?.mediaTime) return;
    if (frame.presentedFrames != null && frame.presentedFrames === lastVideoFrame?.presentedFrames) return;
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    // Never replay skipped slots. A rewind or gap can resume in the same slot.
    if (mode === 'video') {
      if (video.seeking) return;
      if (!afterGap && lastVideoFrame && frame.mediaTime > lastVideoFrame.mediaTime &&
          videoSlot(frame.mediaTime) === videoSlot(lastVideoFrame.mediaTime)) return;
    }
    lastVideoFrame = frame;
    return frame;
  }

  function stopPlayback() {
    cancelAnimationFrame(raf);
    const watch = frameWatch;
    frameWatch = null;
    if (watch) video.cancelVideoFrameCallback?.(watch.id);
    video.pause();
  }

  function tick() {
    if (phase !== 'playing') return;
    const time = session.elapsed();
    if (mode === 'demo' && time >= demoDuration) {
      finish(demoDuration);
      return;
    }
    // Keep the file's wall-clock cap independent of whole-ms session time
    // and gap notices. A notice must not delay the next presented frame.
    const now = mode === 'video' ? performance.now() : time;
    const due = mode === 'video' ? now - lastFileSample >= minVideoInterval - 1e-7
      : time - lastSample >= (mode === 'demo' ? 1000 / 30 : minVideoInterval);
    if (due) {
      try {
        const afterGap = time - lastFresh > 900;
        const current = mode !== 'demo' && takeVideoFrame(afterGap);
        if (mode === 'demo') {
          lastSample = time;
          drawScene(raw, time / 1000);
          const result = detector.step(raw.getImageData(0, 0, sourceFrame.width, sourceFrame.height), time / 1000);
          displayFrame();
          observe(result, time);
          updateTime(time);
        } else if (current) {
          if (mode === 'video') lastFileSample = now;
          lastSample = lastFresh = time;
          if (mode==='camera' && markX.disabled) {
            markX.disabled = false;
            markFeedback.textContent = 'Imagine reluată · proba a avut o întrerupere';
          }
          // Keep the full presentation time for decisions, whole ms for the UI and journal.
          const seconds = mode === 'video' ? current.mediaTime : time / 1000;
          const frame = mode === 'video' ? Math.round(seconds * 1000) : time;
          renderVideo();
          if (rapid) {
            pixelsX.sample(raw, current.mediaTime * 1000, afterGap);
            rapidStatus(true);
          } else if (!adjusting) {
            const localSource = isLocalSource();
            if (localSource) pixelsX.sample(raw, current.mediaTime * 1000, afterGap);
            const foreground = localSource && pose.model.focus === true;
            const duo = localSource && pose.model.duo === true;
            const sample = {frame,foreground};
            hands.sample(raw, data => checkHands(sample, data));
            if (run?.recording) run.poseModel(pose.model.variant,Boolean(pose.warning),pose.select.value);
            const started = performance.now();
            const pixels = analysisFrame(video, analysis.crop, analysis.size, input);
            let currentPoses, people, landmarks;
            const restore = detection.enableSensitiveCamera();
            try {
              ({poses: currentPoses, people, landmarks} = pose.run(pixels, seconds, canvas));
              if (duo) {
                currentPoses = detection.pairPoses(currentPoses, landmarks, canvas.width, canvas.height);
              } else if (sample.foreground === true && landmarks.length === 1) {
                currentPoses = detection.foregroundPoses(currentPoses, landmarks, canvas.width, canvas.height);
              }
            } finally {
              restore();
            }
            const detected = detector.observe(currentPoses, seconds);
            const waiting = detected.active.filter(item => item.paused === true && item.held > 0);
            const result = observations(detected);
            if (mode==='camera' && run?.recording) recent.observe(run.recordingMs,landmarks,result);
            sample.landmarks = landmarks;
            sample.primary = episodes.frame(frame,landmarks,raw.canvas,result);
            if (trackHands.checked && !compareOriginal) {
              const hint=sleeves.observe(landmarks,raw,frame / 1000,false);
              const episode=sample.primary.review(sleeves.activePoints,!!hint);
              if (episode) episode.card=suggest(frame,hint,capture(sourceFrame),true);
            }
            feedback(landmarks, result, frame / 1000, waiting);
            const elapsed = performance.now() - started;
            if (run?.recording) run.analyzed(started,landmarks,result);
            observe({...result,events:sample.primary.events}, frame, time, result.visible < people, waiting.length > 0);
            const bodyVisible = showBody(landmarks);
            hands.showPose(landmarks, canvas, bodyVisible);
            if (analysis.record(elapsed)) showAnalysis();
            displayMotion(landmarks, result, frame);
          }
          updateTime(frame);
        } else if (afterGap && time - lastSample >= minVideoInterval) {
          lastSample = time;
          clearFeedback();
          if (mode==='camera' && !markX.disabled) {
            session.frameGap = true;
            markX.disabled = true;
            markFeedback.textContent = 'Imagine întreruptă · marcajele sunt suspendate';
            if (run && !run.closing) {
              run.report.interruptions.push({reason:'frame-gap',at_ms:time,recording_ms:run.recordingMs});
              run.checkpoint();
            }
          }
          if (framing.width) {
            run?.error('Imagine întreruptă');
            clearFraming();
          }
          indicate('Imagine întreruptă', 'Nu sunt disponibile cadre noi', true);
          context.clearRect(0, 0, canvas.width, canvas.height);
        }
      } catch {
        fail('Analiza cadrului a eșuat. Reîncearcă sau schimbă sursa.');
        return;
      }
    }
    raf = requestAnimationFrame(tick);
  }

  function release() {
    generation++;
    droneController?.abort();
    droneController = null;
    adjusting = false;
    showCameraZoom(null);
    stopPlayback();
    if (video.srcObject) {
      for (const track of video.srcObject.getTracks()) track.stop();
      video.srcObject = null;
    }
    pose?.close();
  }

  function reset(source, file, reason='source-change') {
    suggestions.replaceChildren();
    episodes.reset();
    session?.pause();
    finishArchive(reason);
    run = null;
    release();
    detail.clear();
    clearFraming();
    if (url && (file || source !== 'video')) {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      url = null;
    }
    const changed = mode !== source;
    mode = source;
    pixelsX.source(isLocalSource(), changed);
    if (rapid && changed && isLocalSource()) {
      pixelEnabled.checked = true;
      pixelEnabled.onchange();
    }
    byId('poseBar').hidden = mode === 'demo';
    byId('motionPanel').hidden = byId('analysisBar').hidden = rapid || mode === 'demo';
    // Keep recording actions above the preview and in keyboard order on laptop.
    if (local) {
      transport.classList.toggle('camera-tools',mode==='camera');
      if (mode==='camera') byId('poseBar').after(transport);
      else byId('framing').after(transport);
    }
    selectedFile = mode==='video' ? file ?? selectedFile : undefined;
    session = new Session(mode);
    resetDetector();
    lastSample = lastFileSample = -Infinity;
    lastVideoFrame = null;
    lastFresh = 0;
    reviewing = null;
    byId('enhanceSignal').onclick = null;
    if (review.open) review.close('back');
    byId('frame').replaceChildren();
    items.replaceChildren();
    counts();
    for (const [key, button] of Object.entries(buttons)) {
      button.setAttribute('aria-pressed', String(mode === key));
    }
    byId('source').textContent = (zone + ' · ' + labels[mode]).toUpperCase();
    byId('source').dataset.source = mode;
    byId('mode').textContent = drone && mode === 'camera' ? 'Încadrare · DJI MINI 2' : tips[mode][0];
    byId('hint').textContent = tips[mode][1];
    canvas.width = sourceFrame.width = 960;
    canvas.height = sourceFrame.height = 540;
    canvas.parentElement.classList.remove('portrait');
    controls('ready');
    indicate('Pregătit', mode === 'demo' ? 'Imagini simulate' : '');
    if (mode === 'demo') {
      drawScene(raw, 0);
      displayFrame();
      notice();
    } else if (mode === 'camera') {
      cameraNotice();
      listCameras(generation);
    } else {
      if (file) {
        url = URL.createObjectURL(file);
        video.src = url;
      } else {
        video.currentTime = 0;
      }
      notice('Video local selectat. Apasă „Pornește”.');
    }
    updateTime(0);
  }

  function finish(ms) {
    session.finish(ms);
    finishArchive('ended',true);
    release();
    updateTime(ms);
    controls('finished');
    indicate('Redare încheiată', 'Verifică lista de semnale');
  }

  function pause(reason='pause') {
    session.pause();
    if (run) {
      run.report.interruptions.push({reason,at_ms:session.elapsed()});
      run.checkpoint();
    }
    stopPlayback();
    controls('paused');
    indicate('Pauză', 'Analiză suspendată');
  }

  function halt(message, isError = false, reason = 'stop') {
    if (reason==='stop' && session.frameGap) reason='frame-gap';
    const completed = !isError && reason==='stop' && phase==='playing';
    if (completed) session.finish(session.elapsed());
    else session.pause();
    if (isError) run?.error(message);
    finishArchive(isError?'error':reason,completed);
    release();
    clearFraming();
    context.clearRect(0, 0, canvas.width, canvas.height);
    controls('stopped');
    if (drone && mode === 'camera') message += ' Pentru reconectare, apasă „'+play.textContent+'”.';
    notice(message);
    indicate(isError ? 'Analiză întreruptă' : 'Cameră oprită', '', isError);
  }

  function fail(message) {
    halt(message, true);
  }

  async function listCameras(token) {
    if (drone || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const inputs = (await navigator.mediaDevices.enumerateDevices())
        .filter(input => input.kind === 'videoinput' && input.deviceId);
      if (token !== generation) return;
      const selected = device.value;
      device.length = 2;
      inputs.forEach((input, index) => {
        device.add(new Option(input.label || 'Camera ' + (index + 1), input.deviceId));
      });
      device.value = selected;
      if (!device.value) device.value = 'user';
    } catch { /* The front/back choices also work without a device list. */ }
  }

  function recordCamera(save, requestedPose) {
    if (save) beginArchive();
    run?.camera(video.srcObject);
    // Full can reset the selector to Lite before REC. Keep the original choice for diagnostics.
    if (requestedPose === 'full' && pose.model && run?.recording) {
      run.poseModel(pose.model.variant,Boolean(pose.warning),requestedPose);
    }
    recordingControls();
  }

  let droneController;
  async function startDrone(current, preparePose) {
    const controller = new AbortController();
    droneController = controller;
    const {signal} = controller;
    const requestedPose = pose.select.value;
    let save = local && saveTests.checked;
    if (save) saveTests.addEventListener('change',() => { save = false; },{once:true,signal});
    let pendingStream;
    try {
      await preparePose('Se pregătește analiza X pentru DJI MINI 2…');
      if (!current()) return;
      if (!pose.model) return fail('Analiza X nu a putut porni. Verifică modelul de postură.');
      notice('Se așteaptă transmisia DJI MINI 2…');
      const {openDrone} = await import('./drone-reader.js');
      if (!current()) return;
      pendingStream = await openDrone({signal,onStatus:message => {
        if (current() && phase === 'loading') notice(message);
      }});
      if (!current()) return;
      const [track] = pendingStream.getVideoTracks();
      if (!track || track.readyState === 'ended' || pendingStream.active === false ||
          pendingStream.getTracks().length !== 1) {
        fail('Imaginea de la DJI MINI 2 nu este disponibilă. Verifică receptorul.');
        return;
      }
      video.srcObject = pendingStream;
      pendingStream = null; // From here on release() owns the stream.

      const disconnected = () => {
        if (current()) fail('Transmisia DJI MINI 2 s-a întrerupt. Verifică receptorul.');
      };
      const {onended,onerror} = video;
      const timeout = setTimeout(disconnected,10000);
      video.onended = video.onerror = disconnected;
      track.onended = disconnected;
      video.srcObject.addEventListener?.('inactive',disconnected,{signal});
      signal.addEventListener('abort',() => {
        clearTimeout(timeout);
        track.onended = null;
        video.onended = onended;
        video.onerror = onerror;
      },{once:true});

      // A receiver can return a live track before any frames are available.
      watchVideoFrames();
      await video.play();
      if (!current()) return;
      clearTimeout(timeout);
      if (track.readyState === 'ended' || track.muted || video.readyState < 2 ||
          !video.videoWidth || !video.videoHeight) return disconnected();
      recordCamera(save,requestedPose);
    } catch {
      if (current()) fail('Nu am primit imagine de la DJI MINI 2. Verifică transmisia și receptorul.');
      return;
    } finally {
      pendingStream?.getTracks?.().forEach(track => track.stop());
    }
    beginAnalysis();
  }

  async function start() {
    if (phase === 'loading' || phase === 'playing') return;
    if (phase === 'finished' || phase === 'stopped') reset(mode);
    // Discard device lists requested before the click. Refresh again after access.
    if (mode === 'camera') generation++;
    else if (phase !== 'paused') beginArchive();
    const token = generation;
    if (mode !== 'demo') {
      controls('loading');
      indicate('Pregătire', 'Procesare pe dispozitiv');
      const current = () => token === generation;
      async function preparePose(message) {
        notice(message);
        try {
          await pose.load(current);
        } catch {
          if (current()) fail('Modelul local nu poate fi încărcat. Verifică instalarea sau folosește simularea.');
        }
      }
      if (drone && mode === 'camera') return startDrone(current,preparePose);
      if (mode === 'camera') {
        if (!navigator.mediaDevices?.getUserMedia) {
          fail('Camera necesită acces prin HTTPS sau localhost și un browser cu permisiune pentru cameră.');
          return;
        }
        const selected = device.value;
        const requestedPose = pose?.select.value;
        const specific = !['user','environment'].includes(selected);
        const unavailable = specific
          ? 'Camera selectată nu este disponibilă. Reconecteaz-o sau alege altă cameră.'
          : 'Camera nu este disponibilă. Alege alt dispozitiv sau verifică dacă este folosită.';
        // Re-enabling saving applies only to the next start, even during the permission prompt.
        let save = local && saveTests.checked;
        const cancelSave = () => { save = false; };
        if (save) saveTests.addEventListener('change',cancelSave,{once:true});
        let pendingStream;
        try {
          // Finish GPU warm-up or the Lite fallback before REC. Phones still request access on click.
          if (pose?.automatic && (requestedPose === 'auto' || requestedPose === 'full') && !pose.model) {
            await preparePose('Se pregătește analiza X înainte de pornirea camerei…');
            if (!current() || !pose.model) return;
          }
          notice('Se solicită acces la cameră…');
          pendingStream = await openCamera(navigator.mediaDevices, selected, current);
          if (!current()) return;
          const track = pendingStream.getVideoTracks()[0];
          const actual = specific && track?.getSettings?.()?.deviceId;
          if (!track || track.readyState === 'ended' || (actual && actual !== selected)) {
            fail(unavailable);
            return;
          }
          device.value = selected;
          video.srcObject = pendingStream;
          pendingStream = null;
          recordCamera(save,requestedPose);
          showCameraZoom(track);
          track.onended = () => {
            if (token === generation) fail('Camera s-a deconectat. Verifică dispozitivul și repornește camera.');
          };
          listCameras(token);
        } catch (error) {
          if (token === generation) fail(error.name === 'NotAllowedError'
            ? 'Acces refuzat. Permite accesul la cameră în setările browserului și reîncearcă.'
            : unavailable);
          return;
        } finally {
          if (save) saveTests.removeEventListener('change',cancelSave);
          pendingStream?.getTracks().forEach(track => track.stop());
        }
      }
      if (pose && !pose.model) {
        await preparePose('Se încarcă modelul local…');
        if (!current() || !pose.model) return;
      }
      try {
        watchVideoFrames();
        await video.play();
      } catch {
        if (token === generation) fail('Redare indisponibilă. Verifică sursa și formatul video.');
        return;
      }
      if (token !== generation) return;
    }
    beginAnalysis();
  }

  function beginAnalysis() {
    notice();
    controls('playing');
    session.start();
    if (run) {
      run.report.analysis_started_at ??= new Date().toISOString();
      run.setting(configuration());
      run.checkpoint();
    }
    tick();
  }

  play.onclick = () => {
    if (drone && mode === 'camera' && (document.hidden || phase === 'playing')) return;
    return phase === 'playing' ? pause() : start();
  };
  byId('restart').onclick = () => {
    reset(mode,undefined,'restart');
    if (!drone || mode !== 'camera') start();
  };
  buttons.demo.onclick = () => { if (mode !== 'demo') reset('demo'); };
  buttons.camera.onclick = () => { if (mode !== 'camera') reset('camera'); };
  buttons.video.onclick = () => byId('file').click();
  byId('file').onchange = event => {
    const file = event.target.files[0];
    if (file) reset('video', file);
    event.target.value = '';
  };
  stop.onclick = () => halt('Camera este oprită. Poți verifica semnalele rămase.');
  device.onchange = () => {
    if (drone) return;
    if (mode === 'camera' && phase === 'playing') { reset('camera'); start(); }
  };
  byId('flip').onclick = () => {
    if (drone) return;
    const facing = video.srcObject?.getVideoTracks()[0]?.getSettings?.().facingMode || device.value;
    device.value = facing === 'environment' ? 'user' : 'environment';
    device.onchange();
  };
  video.onloadedmetadata = () => {
    if (mode === 'video') updateTime(video.currentTime * 1000);
  };
  video.onended = () => {
    if (mode === 'video' && phase === 'playing') finish(Math.round(video.currentTime * 1000));
  };
  video.onerror = () => {
    if (mode === 'video' && video.error) fail('Fișierul nu poate fi redat. Alege alt video local.');
  };
  function suspend() {
    if (!['playing','loading'].includes(phase)) return;
    if (mode === 'camera') halt('Camera a fost oprită când ai părăsit pagina.',false,'hidden');
    else if (phase === 'playing') pause('hidden');
    else fail('Încărcare întreruptă. Apasă „Pornește” pentru a relua.');
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); });
  window.addEventListener('pagehide', () => { suspend(); finishArchive('pagehide'); });
  reset(drone || rapid ? 'camera' : 'demo');
  if (drone) {
    buttons.camera.append(' · DJI MINI 2');
    import('./drone-panel.js').then(({mountDronePanel}) => mountDronePanel()).catch(() => {
      if (mode === 'camera' && phase === 'ready') notice('Panoul DJI MINI 2 nu s-a încărcat. Reîncarcă pagina.');
    });
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',monitor,{once:true});
  else monitor();
}
