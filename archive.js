const chunkSize = 2 * 1024 * 1024;
const pendingLimit = 32 * 1024 * 1024;
export const diagnosticLimit = 1800; // nonempty REC seconds, independent of clip length
const poseLabels = new Map([
  ['lite','lite-cpu'], ['heavy','heavy-gpu'], ['full','full-gpu'], ['dual','dual-gpu'],
]);
const stamp = () => new Date().toISOString();
const reasons = {
  space:'Spațiu insuficient pe disc', directory:'Director de arhivă indisponibil',
  local:'Origine locală neautorizată', size:'Dimensiune neacceptată', busy:'Arhivă ocupată',
  io:'Eroare de scriere pe disc', session:'Sesiune indisponibilă', offset:'Fragment neconfirmat',
};

export function isLaptop(origin, port = '8796') {
  return origin === 'http://127.0.0.1:'+port || origin === 'http://localhost:'+port;
}

async function post(path, value, offset) {
  const binary = offset !== undefined;
  const optional = !binary && value.report?.diagnostics;
  function legacy() {
    const {diagnostics,...report} = value.report;
    return post(path,{...value,report});
  }
  const body = binary ? value : JSON.stringify(value);
  if (optional && new Blob([body]).size>1024*1024) return legacy();
  const headers = {'X-Voost-Archive':'1','Content-Type':binary?'application/octet-stream':'application/json'};
  if (binary) headers['X-Offset'] = String(offset);
  const response = await fetch('/api/tests'+path, {
    method:'POST',headers,body,mode:'same-origin',redirect:'error',
    // Keep Origin on local POSTs in WebKit. No referrer is sent off-origin.
    referrerPolicy:'same-origin',
    signal:AbortSignal.timeout(30000),
  });
  const result = await response.json();
  // Only retry a definite schema rejection, before any write. Never replay
  // a media fragment or a request whose outcome is unknown.
  if (optional && response.status===400 && result.error==='invalid') return legacy();
  if (!response.ok) throw Error(reasons[result.error] || 'Cerere de arhivare refuzată');
  return result;
}

function extension(file) {
  const ext = file.name?.split('.').pop().toLowerCase();
  return /^(mp4|m4v|mov|webm|ogv|ogg|mkv|avi|mpeg|mpg|3gp)$/.test(ext) ? ext : 'bin';
}

function recordingType() {
  try {
    return ['video/webm','video/mp4'].find(type=>MediaRecorder.isTypeSupported(type));
  } catch { return undefined; }
}

// Only inactive, single-pose frames can suggest a joint problem. The two
// counts can overlap. Only check Pose's lower confidence bound here.
// Neither landmarks nor detector tracks are retained.
function approximateIssue(counts,landmarks,visible) {
  if (!landmarks.length) counts.no_pose++;
  else if (landmarks.length>1) counts.multiple_poses++;
  else if (visible) counts.geometry_inactive++;
  else {
    const low = point=>!(point?.visibility>=.62 && (point.presence??1)>=.62);
    const pose = landmarks[0] ?? [];
    const elbow = low(pose[13]) || low(pose[14]);
    const wrist = low(pose[15]) || low(pose[16]);
    if (elbow) counts.elbow_low++;
    if (wrist) counts.wrist_low++;
    if (!elbow && !wrist) counts.unvalidated++;
  }
}

function allowDismiss(row) {
  const button = row.ownerDocument.createElement('button');
  button.type = 'button';
  button.textContent = 'Închide avertismentul';
  button.ariaLabel = button.textContent+' · '+row.textContent;
  button.onclick = () => row.remove();
  row.append(button);
}

function updateSummary(list,state,delta) {
  let row = [...list.children].find(item=>item.dataset.summary===state);
  if (!row) {
    row = list.ownerDocument.createElement('div');
    row.dataset.summary = row.dataset.state = state;
    row.textContent = state==='failed'?'Salvări eșuate anterior':'Salvări anterioare în așteptare';
    row.append(list.ownerDocument.createElement('span'));
    if (state==='failed') allowDismiss(row);
    list.append(row);
  }
  const count = Number(row.dataset.count || 0)+delta;
  if (!count) return row.remove();
  row.dataset.count = String(count);
  row.children[0].textContent = ' · '+count;
}

function trimNotices(list) {
  let recent = 0, failures = 0;
  for (const row of [...list.children]) {
    const {state,summary} = row.dataset;
    if (summary) continue;
    const keep = state==='failed' ? ++failures<=4 : ++recent<=3;
    if (keep) continue;
    row.remove();
    if (state!=='saved') updateSummary(list,state,1);
  }
}

// Each run owns its queue, recorder and clock, even after the UI changes
// source. At most one media slice is sent at a time, interleaved with JSON.
export class ArchiveRun {
  static notice(list,source) {
    const row = list.ownerDocument.createElement('div');
    return (state,text,id,bytes) => {
      const previous = row.dataset.state;
      if (previous==='failed') return;
      row.dataset.state = state;
      if (previous==='pending' && !row.parentNode) {
        if (state==='pending') return;
        updateSummary(list,'pending',-1);
        // A late failure needs a visible row even after the run was grouped.
        if (state==='saved') return;
      }
      row.textContent = source+' · '+(state==='failed'?'Salvare eșuată · ':'')+text+
        (id?' · '+id.slice(-8):'')+(bytes?' · '+bytes.toLocaleString('ro-RO')+' octeți':'');
      if (state==='failed') allowDismiss(row);
      if (!row.parentNode || state==='failed') list.prepend(row);
      if (previous!==state) trimNotices(list);
    };
  }
  constructor({source, file, settings, elapsed, notify, request = post}) {
    this.request = request;
    this.elapsed = elapsed;
    this.notify = notify;
    this.bytes = this.pending = 0;
    this.queue = this.media = Promise.resolve();
    this.type = source==='camera' ? recordingType() : file?.type;
    this.report = {version:1,source,started_at:stamp(),status:'interrupted',duration_ms:0,
      settings:[settings],events:[],errors:[],interruptions:[],mime:this.type || null};
    if (source==='camera') this.report.manual_marks = [];
    this.notify('pending','Se deschide arhiva…');
    this.enqueue(async () => {
      const result = await this.request('',{report:this.report,size:file?.size,
        extension:file ? extension(file) : this.type==='video/mp4' ? 'mp4':'webm'});
      if (!result.id) throw Error('Sesiune neconfirmată');
      this.id = result.id;
      this.progress();
    });
    if (source==='video') this.media = this.copy(file).then(()=>{
      if (this.bytes===file.size) this.checkpoint();
    });
    this.timer = setInterval(()=>this.checkpoint(),5000);
  }
  progress() {
    if (this.report.archive_error) return;
    const text = this.closing ? 'Se finalizează · așteaptă confirmarea' : this.recorder ? 'Înregistrare fără microfon' :
      this.report.source==='video' && !this.originalSaved ? 'Copiere original' : 'Jurnal activ';
    this.notify('pending',text+(this.journalDelayed?' · Jurnal în așteptare':''),this.id,this.bytes);
  }
  error(message) {
    this.report.errors.push({at_ms:this.elapsed(),message});
  }
  failed(message) {
    if (!this.report.archive_error) {
      this.report.archive_error = message;
      this.error(message);
      this.stopRecorder();
    }
    this.notify('failed',this.report.archive_error,this.id,this.bytes);
  }
  enqueue(work) {
    this.queue = this.queue.then(work).catch(error=>{
      this.failed(error instanceof TypeError || error.name==='TimeoutError' ?
        'Conexiune cu arhiva întreruptă' : error.message);
    });
    return this.queue;
  }
  async copy(blob) {
    for (let start=0; start<blob.size; start+=chunkSize) {
      if (this.report.archive_error || this.cancelCopy) break;
      await this.enqueue(async () => {
        if (this.report.archive_error || this.cancelCopy) return;
        const part = blob.slice(start,start+chunkSize);
        const result = await this.request('/'+this.id+'/media',part,this.bytes);
        if (result.bytes !== this.bytes + part.size || result.id !== this.id) throw Error('Fragment neconfirmat');
        this.bytes = result.bytes;
        if (this.report.source==='video' && this.bytes===blob.size) this.originalSaved = true;
        this.progress();
      });
    }
  }
  camera(stream, page = globalThis.window) {
    if (this.report.source!=='camera' || this.recorder || this.closing || this.report.archive_error) return;
    try {
      if (!this.type) throw Error();
      const video = new MediaStream(stream.getVideoTracks());
      const recorder = new MediaRecorder(video,{mimeType:this.type});
      recorder.ondataavailable = ({data}) => {
        if (!data.size || this.report.archive_error) return;
        if (this.pending+data.size > pendingLimit) {
          this.failed('Discul nu ține pasul cu înregistrarea');
          return;
        }
        this.pending += data.size;
        this.media = this.media.then(()=>this.copy(data)).finally(()=>{ this.pending -= data.size; });
      };
      recorder.onerror = () => this.failed('Înregistrarea camerei a eșuat');
      this.stopped = new Promise(resolve=>{
        recorder.onstop = () => {
          if (!this.closing && !this.report.archive_error) this.failed('Înregistrarea s-a oprit neașteptat');
          resolve();
        };
      });
      recorder.start(1000);
      this.recorder = recorder;
      this.recordStart = performance.now();
      this.report.recording_started_at = stamp();
      this.report.diagnostics = {pose_model:null,fallback_from:null,first_frame_recording_ms:null,
        seconds:[],truncated:false};
      this.report.mime = recorder.mimeType;
      // Each recording protects its own final write, even across a source change.
      const warn = event => {
        event.preventDefault();
        event.returnValue = true;
      };
      page?.addEventListener('beforeunload',warn);
      this.removeWarning = () => page?.removeEventListener('beforeunload',warn);
      this.progress();
      this.checkpoint();
    } catch { this.failed('Înregistrarea video nu este disponibilă în acest browser'); }
  }
  get recording() {
    return this.recorder?.state==='recording' && !this.closing && !this.report.archive_error;
  }
  get recordingMs() {
    if (!this.recorder) return null;
    return this.report.recording_duration_ms ?? Math.round(performance.now()-this.recordStart);
  }
  poseModel(variant,fallback,selected) {
    const data = this.report.diagnostics;
    if (!this.recording || !data || data.pose_model) return;
    // The loaded variant identifies the model. Auto requests Heavy + Full on GPU.
    const model = poseLabels.get(variant);
    if (!model || (selected==='full' && variant==='heavy')) return;
    data.pose_model = model;
    if (!fallback || variant==='dual') return;
    if (selected==='auto') data.fallback_from = 'dual-gpu';
    // The original Heavy control resets the selector to Lite after a failed load.
    else if (variant==='lite') data.fallback_from = selected==='full' ? 'full-gpu' : 'heavy-gpu';
  }
  analyzed(started,landmarks,{active,visible}) {
    if (!this.recording) return;
    const data = this.report.diagnostics;
    if (!data?.pose_model) return; // Keep REC and the journal valid even for an unknown variant.
    // Use sample time. Missing seconds before truncation had no samples.
    // A hold may have begun in an earlier second.
    const ms = Math.round(started-this.recordStart);
    const second = Math.floor(ms/1000);
    let row = data.seconds.at(-1);
    if (row?.recording_second!==second) {
      if (data.seconds.length>=diagnosticLimit) {
        data.truncated = true;
        return;
      }
      data.first_frame_recording_ms ??= ms;
      row = {recording_second:second,frames:0,x_active:0,max_hold_ms:0,approximate:{
        no_pose:0,multiple_poses:0,elbow_low:0,wrist_low:0,geometry_inactive:0,unvalidated:0}};
      data.seconds.push(row);
    }
    row.frames++;
    if (!active.length) return approximateIssue(row.approximate,landmarks,visible);
    row.x_active++;
    for (const {held} of active) row.max_hold_ms = Math.max(row.max_hold_ms,Math.round(held*1000));
  }
  markX() {
    if (!this.recording) return null;
    const mark = {kind:'x',recording_ms:this.recordingMs};
    this.report.manual_marks.push(mark);
    this.checkpoint();
    return mark;
  }
  stopRecorder() {
    if (!this.recorder || this.report.recording_duration_ms !== undefined) return;
    this.report.recording_duration_ms = this.recordingMs;
    try {
      if (this.recorder.state !== 'inactive') this.recorder.stop();
    } catch { this.failed('Oprirea înregistrării a eșuat'); }
  }
  setting(config) {
    if (this.closing) return;
    const history = this.report.settings;
    // Keep the last slider position in each short burst. Each event also
    // carries the exact crop and settings in force at detection.
    if (history.length>1 && config.at_ms-history.at(-1).at_ms<100) history.pop();
    history.push(config);
  }
  event(event) {
    if (this.closing) return;
    if (this.recording) event.recording_ms = this.recordingMs;
    this.report.events.push(event);
    this.checkpoint();
  }
  verdict(index, decision) {
    const event = this.report.events[index];
    if (!event || this.disabled || this.report.archive_error) return;
    event.verdict = decision;
    event.reviewed_at = stamp();
    if (this.closing) {
      this.notify('pending','Se salvează verdictul…',this.id,this.bytes);
      this.verdictPending = true;
      if (this.finalSaved) {
        this.finalSaved = false;
        this.done = this.write(true);
      }
      return this.done;
    }
    return this.checkpoint();
  }
  checkpoint() {
    if (this.closing || this.scheduled) return;
    this.scheduled = true;
    return this.write(false);
  }
  write(final) {
    return this.enqueue(async () => {
      this.scheduled = false;
      if (!this.id || (!final && this.closing)) return;
      if (!final) this.report.duration_ms = this.elapsed();
      const body = {report:this.report,bytes:this.bytes};
      if (!final) {
        try {
          await this.request('/'+this.id+'/report',body);
        } catch (error) {
          if (this.report.source!=='camera' || this.report.archive_error) throw error;
          // A checkpoint is a replaceable snapshot. Keep the camera and its
          // byte queue alive. The next report and finish include all marks.
          if (!this.journalDelayed) this.error('Jurnal temporar neconfirmat');
          this.journalDelayed = true;
          this.progress();
          return;
        }
        this.journalDelayed = false;
        return;
      }
      // The request serializes the report before awaiting the response. A
      // verdict received meanwhile must be included in a new confirmed write.
      let result;
      do {
        this.verdictPending = false;
        result = await this.request('/'+this.id+'/finish',body);
        if (this.report.archive_error) return;
        if (result.archive!=='saved' || result.id!==this.id || result.bytes!==this.bytes ||
            result.status!==this.report.status) {
          this.failed('Arhivă incompletă');
          return;
        }
      } while (this.verdictPending);
      this.finalSaved = true;
      const saved = result.status==='complete' ? 'Salvat · complet' : 'Salvat · întrerupt';
      const count = this.report.manual_marks?.length;
      const marks = count ? ' · '+count+(count===1?' marcaj X manual':' marcaje X manuale') : '';
      this.notify('saved',saved+marks,this.id,this.bytes);
    });
  }
  finish(reason, complete = false) {
    if (reason==='disabled') {
      this.disabled = true;
      this.cancelCopy = this.report.source==='video';
    }
    if (this.closing) return this.done;
    this.closing = true;
    clearInterval(this.timer);
    Object.assign(this.report,{ended_at:stamp(),reason,status:complete?'complete':'interrupted',duration_ms:this.elapsed()});
    this.progress();
    this.stopRecorder();
    this.done = this.flush().finally(()=>this.removeWarning?.());
    return this.done;
  }
  async flush() {
    if (this.recorder) {
      let timeout;
      await Promise.race([this.stopped,new Promise(resolve=>{
        timeout = setTimeout(()=>{ this.failed('Ultimul fragment video nu a sosit'); resolve(); },10000);
      })]);
      clearTimeout(timeout);
    }
    await this.media;
    if (this.cancelCopy && !this.originalSaved) this.failed('Copiere oprită înainte de final');
    else if (this.report.source!=='demo' && !this.bytes) this.failed('Sursa video nu a fost salvată');
    await this.write(true);
  }
}
