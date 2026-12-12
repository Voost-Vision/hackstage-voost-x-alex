const chunkSize = 2 * 1024 * 1024;
const pendingLimit = 32 * 1024 * 1024;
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
  const headers = {'X-Voost-Archive':'1','Content-Type':binary?'application/octet-stream':'application/json'};
  if (binary) headers['X-Offset'] = String(offset);
  const response = await fetch('/api/tests'+path, {
    method:'POST',headers,body:binary?value:JSON.stringify(value),mode:'same-origin',redirect:'error',
    // Keep Origin on local POSTs in WebKit. No referrer is sent off-origin.
    referrerPolicy:'same-origin',
    signal:AbortSignal.timeout(30000),
  });
  const result = await response.json();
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
