function add(parent, tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  if (tag === 'button') node.type = 'button';
  parent.append(node);
  return node;
}

async function read(path, type, signal) {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  const response = await fetch(path, {
    method:'GET', mode:'same-origin', cache:'no-store', redirect:'error',
    referrerPolicy:'no-referrer', signal:limit
  });
  if (!response.ok) throw Error('Receiver unavailable');
  const data = await response[type]();
  limit.throwIfAborted();
  return data;
}

function validStatus(data) {
  if (typeof data?.ready !== 'boolean' || typeof data.localTest !== 'boolean' ||
      typeof data.address !== 'string' || !(data.codec === null || typeof data.codec === 'string')) return false;
  const match = /^rtmp:\/\/((?:\d{1,3}\.){3}\d{1,3}):19350\/live\/[\da-fA-F]{32}$/.exec(data.address);
  return match && match[1].split('.').every(part => Number(part) <= 255 && String(Number(part)) === part);
}

function phoneDetails(panel, toggle) {
  const phoneLabel = 'Arată adresa și QR pentru telefon';
  const details = add(panel, 'div', 'drone-details');
  details.id = 'droneConnection';
  details.hidden = true;
  toggle.setAttribute('aria-controls', details.id);
  toggle.setAttribute('aria-expanded', 'false');
  const qr = add(details, 'div', 'drone-qr');
  const image = add(qr, 'img', 'drone-code');
  image.alt = 'Cod QR cu adresa RTMP privată';
  image.hidden = true;
  const note = add(qr, 'span', 'drone-note');
  note.setAttribute('role', 'status');
  const steps = add(details, 'ol', 'drone-steps');
  add(steps, 'li', '', 'Conectează telefonul la aceeași rețea privată Tailscale ca laptopul. Scanează codul și copiază adresa.');
  add(steps, 'li', '', 'DJI Fly › GO FLY › … › Transmission › Live Streaming Platforms › RTMP');
  add(steps, 'li', '', 'Lipește adresa, alege 720p și apasă Start în DJI Fly. După ce primești semnal, pornește analiza pe laptop.');
  const testInfo = add(details, 'p', 'drone-local', 'TEST LOCAL · Folosește adresa de test doar pe laptop.');
  const controls = add(details, 'div', 'drone-controls');
  add(controls, 'label', 'drone-label', 'Adresă RTMP privată').htmlFor = 'droneAddress';
  const field = add(controls, 'textarea', 'drone-address');
  field.id = 'droneAddress';
  field.rows = 3;
  field.readOnly = true;
  field.autocomplete = 'off';
  field.spellcheck = false;
  const actions = add(controls, 'div', 'drone-actions');
  const select = add(actions, 'button', '', 'Selectează');
  const copy = add(actions, 'button', 'drone-copy', 'Copiază');
  const feedback = add(controls, 'div', 'drone-feedback');
  feedback.setAttribute('role', 'status');

  let address, test, disclosure, objectUrl;
  function clearImage() {
    image.hidden = true;
    image.removeAttribute('src');
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
  function close() {
    disclosure?.abort();
    disclosure = null;
    details.hidden = true;
    field.value = '';
    feedback.textContent = '';
    note.textContent = '';
    clearImage();
    toggle.textContent = test ? 'Arată adresa și QR de test' : phoneLabel;
    toggle.setAttribute('aria-expanded', 'false');
  }
  function qrFailure() {
    if (!disclosure) return;
    clearImage();
    note.textContent = 'QR indisponibil. Copiază adresa manual.';
  }
  image.addEventListener('error', qrFailure);
  toggle.addEventListener('click', async () => {
    if (disclosure) return close();
    if (!address) return;
    disclosure = new AbortController();
    const {signal} = disclosure;
    steps.hidden = test;
    testInfo.hidden = !test;
    field.value = address;
    details.hidden = false;
    toggle.textContent = 'Ascunde adresa și codul QR';
    toggle.setAttribute('aria-expanded', 'true');
    note.textContent = 'Încarc codul QR…';
    try {
      const png = await read('/api/drone/qr.png', 'blob', signal);
      if (signal.aborted) return;
      if (png.type !== 'image/png' || !png.size) return qrFailure();
      objectUrl = URL.createObjectURL(png);
      image.src = objectUrl;
      image.hidden = false;
      note.textContent = '';
    } catch {
      if (!signal.aborted) qrFailure();
    }
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && disclosure) {
      close();
      toggle.focus();
    }
  });
  function selectAddress(manual = false) {
    if (!disclosure) return;
    field.focus();
    field.select();
    feedback.textContent = manual ? 'Copiere automată indisponibilă. Adresă selectată. Apasă Ctrl+C.' :
      'Adresă selectată. Apasă Ctrl+C pentru copiere.';
  }
  select.addEventListener('click', () => selectAddress());
  copy.addEventListener('click', async () => {
    if (!disclosure) return;
    const {signal} = disclosure;
    try {
      await navigator.clipboard.writeText(address);
      if (!signal.aborted) feedback.textContent = 'Adresă copiată.';
    } catch {
      if (!signal.aborted) selectAddress(true);
    }
  });

  return (value = '', localTest = false) => {
    if (address !== value || test !== localTest) {
      address = value;
      test = localTest;
      close();
    }
    toggle.disabled = !address;
  };
}

export function mountDronePanel() {
  if (globalThis.location?.origin !== 'http://127.0.0.1:8797' ||
      (document.documentElement.dataset.drone !== '1' && document.body?.dataset.drone !== '1')) return;
  const intro = document.querySelector('.intro');
  if (!intro || document.getElementById('dronePanel')) return;

  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = './drone-panel.css';
  document.head.append(css);

  const panel = document.createElement('section');
  panel.id = 'dronePanel';
  panel.setAttribute('aria-labelledby', 'droneTitle');
  const bar = add(panel, 'div', 'drone-bar');
  add(bar, 'h2', 'drone-title', 'DJI Mini 2 Fly More Combo').id = 'droneTitle';
  const state = add(bar, 'span', 'drone-state');
  state.setAttribute('role', 'status');
  state.setAttribute('aria-atomic', 'true');
  const badge = add(state, 'strong', 'drone-test', 'TEST LOCAL');
  const message = add(state, 'span', 'drone-message');
  const toggle = add(bar, 'button', 'drone-toggle');
  const updateAddress = phoneDetails(panel, toggle);
  intro.after(panel);

  let next, pending;
  function show(data) {
    updateAddress(data?.address, data?.localTest);
    state.dataset.state = !data ? 'offline' : data.ready ? 'received' : 'waiting';
    const hideBadge = !data?.localTest;
    if (badge.hidden !== hideBadge) badge.hidden = hideBadge;
    const codec = /^h\.?264$/i.test(data?.codec) ? ' · H.264' :
      /^h\.?265$/i.test(data?.codec) ? ' · H.265' : '';
    const text = !data ? 'Receptor indisponibil. Reîncerc automat.' :
      data.ready ? 'Semnal primit pe receptor' + codec : 'Receptorul așteaptă fluxul';
    if (message.textContent !== text) message.textContent = text;
  }

  async function poll() {
    if (pending || document.hidden) return;
    clearTimeout(next);
    pending = new AbortController();
    const {signal} = pending;
    try {
      const data = await read('/api/drone/status', 'json', signal);
      if (!signal.aborted) show(validStatus(data) ? data : null);
    } catch {
      if (!signal.aborted) show(null);
    } finally {
      pending = null;
      if (!document.hidden) next = setTimeout(poll, signal.aborted ? 0 : 3000);
    }
  }

  function reset() {
    clearTimeout(next);
    pending?.abort();
    updateAddress();
    state.dataset.state = 'checking';
    badge.hidden = true;
    message.textContent = 'Verific receptorul…';
  }
  document.addEventListener('visibilitychange', () => document.hidden ? reset() : poll());
  reset();
  poll();
}
