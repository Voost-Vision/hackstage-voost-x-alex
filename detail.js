import {maxDetail} from './detail-model.js';

// Map elbows and wrists back to the source. Include space below for the head.
export function signalRegion(crop, canvas, points) {
  const xs = points.map(([x]) => x * crop.w / canvas.width);
  const ys = points.map(([,y]) => y * crop.h / canvas.height);
  const left = Math.min(...xs), top = Math.min(...ys);
  const right = Math.max(...xs), bottom = Math.max(...ys);
  const pad = Math.max(2, Math.max(right - left, bottom - top) * .35);
  const x = Math.max(0, Math.floor(left - pad)), y = Math.max(0, Math.floor(top - pad));
  const w = Math.min(crop.w, Math.ceil(right + pad)) - x;
  const h = Math.min(crop.h, Math.ceil(bottom + pad * 3)) - y;
  return {x: crop.x + x, y: crop.y + y, w, h};
}

// A single clean snapshot supplies both views. Never copy the gesture overlay.
export function captureDetail(video, {x, y, w, h}) {
  const original = document.createElement('canvas');
  const scale = Math.min(1, maxDetail / Math.max(w, h));
  original.width = Math.max(1, Math.round(w * scale));
  original.height = Math.max(1, Math.round(h * scale));
  original.getContext('2d').drawImage(video, x, y, w, h, 0, 0, original.width, original.height);
  return original;
}

export class DetailPanel {
  constructor(byId) {
    this.dialog = byId('compare');
    this.view = byId('comparison');
    this.status = byId('processing');
    this.caption = byId('instant');
    this.before = byId('original');
    this.after = byId('estimate');
    this.dialog.onclose = () => { if (!this.dialog.open) this.clear(); };
    this.before.onclick = () => this.show(false);
    this.after.onclick = () => this.show(true);
  }
  show(estimated) {
    this.before.setAttribute('aria-pressed', String(!estimated));
    this.after.setAttribute('aria-pressed', String(estimated));
    this.view.replaceChildren(estimated ? this.estimate : this.original);
  }
  cancel() {
    this.worker?.terminate();
    this.worker = null;
    clearTimeout(this.timeout);
  }
  clear() {
    this.cancel();
    this.original = this.estimate = null;
    this.view.replaceChildren();
    if (this.dialog.open) this.dialog.close();
  }
  open(original, label, clarity = 100) {
    this.clear();
    this.original = original;
    const {width, height} = original;
    this.caption.textContent = label + ' · ' + width + ' × ' + height + ' px → ' + width * 2 + ' × ' + height * 2 + ' px · Claritate ' + clarity + '/100';
    this.status.textContent = 'Se calculează local…';
    this.after.disabled = true;
    this.show(false);
    this.dialog.showModal();
    const fail = () => {
      this.cancel();
      this.status.textContent = 'Estimare indisponibilă. Poți verifica originalul.';
    };
    try {
      const worker = new Worker(new URL('./detail-worker.js', import.meta.url), {type: 'module'});
      this.worker = worker;
      const current = () => this.worker === worker && this.dialog.open;
      worker.onerror = worker.onmessageerror = () => { if (current()) fail(); };
      this.timeout = setTimeout(() => { if (current()) fail(); }, 5000);
      worker.onmessage = ({data: {pixels, ms}}) => {
        if (!current()) return;
        this.cancel();
        const canvas = document.createElement('canvas');
        canvas.width = width * 2;
        canvas.height = height * 2;
        canvas.getContext('2d').putImageData(new ImageData(pixels, canvas.width, canvas.height), 0, 0);
        this.estimate = canvas;
        this.after.disabled = false;
        this.status.textContent = (clarity ? 'Model AI' : 'Interpolare biliniară') + ' · CPU · ' + ms.toLocaleString('ro-RO', {maximumFractionDigits: 1}) + ' ms';
        this.show(true);
      };
      const {data} = original.getContext('2d').getImageData(0, 0, width, height);
      worker.postMessage({width, height, data, clarity}, [data.buffer]);
    } catch { fail(); }
  }
}
