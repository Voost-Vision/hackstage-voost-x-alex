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
  for (const flag of ['compat', 'sourceReady', 'phoneCopy']) {
    if (flag in data && typeof data[flag] !== 'boolean') return false;
  }
  const match = /^rtmp:\/\/((?:\d{1,3}\.){3}\d{1,3}):19350\/live\/[\da-fA-F]{32}$/.exec(data.address);
  return match && match[1].split('.').every(part => Number(part) <= 255 && String(Number(part)) === part);
}

function receiverMessage(data) {
  if (!data) return 'Receptor indisponibil. Reîncerc automat.';
  const codec = /^h\.?264$/i.test(data.codec) ? ' · H.264' :
    /^h\.?265$/i.test(data.codec) ? ' · H.265' : '';
  if (!data.compat) return data.ready ? 'Semnal primit pe receptor' + codec : 'Receptorul așteaptă fluxul';
  if (data.ready) return 'Compatibilitate · Imagine convertită, gata de analiză' + codec;
  return data.sourceReady ? 'Compatibilitate · Semnal RTMP primit. Se pregătește conversia.' :
    'Compatibilitate · Receptorul așteaptă fluxul RTMP';
}

function qrPreview(qr, onError) {
  const image = add(qr, 'img', 'drone-code');
  const enlarge = add(qr, 'button', 'drone-zoom', 'Mărește codul QR');
  const viewer = add(qr, 'dialog', 'drone-viewer');
  viewer.id = 'droneQrViewer';
  viewer.setAttribute('aria-label', 'Cod QR mărit');
  enlarge.setAttribute('aria-haspopup', 'dialog');
  enlarge.setAttribute('aria-controls', viewer.id);
  const dismiss = add(viewer, 'button', '', 'Închide');
  image.hidden = enlarge.hidden = true;
  image.addEventListener('error', onError);
  let objectUrl;

  // Move the one private image so both views share the same lifetime.
  enlarge.addEventListener('click', () => {
    if (!objectUrl || document.hidden || viewer.open) return;
    viewer.prepend(image);
    viewer.showModal();
  });
  function shrink() {
    if (!viewer.open) return;
    viewer.close();
    qr.prepend(image);
  }
  dismiss.addEventListener('click', shrink);
  viewer.addEventListener('cancel', shrink);
  return {
    get expanded() { return viewer.open; },
    show(png, phoneCopy) {
      image.alt = phoneCopy ? 'Cod QR pentru pagina de copiere pe telefon' : 'Cod QR cu adresa RTMP privată';
      objectUrl = URL.createObjectURL(png);
      image.src = objectUrl;
      image.hidden = enlarge.hidden = false;
    },
    clear() {
      shrink();
      image.hidden = enlarge.hidden = true;
      image.removeAttribute('src');
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
  };
}

function phoneDetails(panel, toggle) {
  const phoneLabel = 'Arată adresa și QR pentru telefon';
  const details = add(panel, 'div', 'drone-details');
  details.id = 'droneConnection';
  details.hidden = true;
  toggle.setAttribute('aria-controls', details.id);
  toggle.setAttribute('aria-expanded', 'false');
  const qr = add(details, 'div', 'drone-qr');
  const preview = qrPreview(qr, qrFailure);
  const note = add(qr, 'span', 'drone-note');
  note.setAttribute('role', 'status');
  const steps = add(details, 'ol', 'drone-steps');
  add(steps, 'li', '', 'Conectează telefonul prin cablu la telecomanda RC-N1. Verifică imaginea în DJI Fly.');
  const transfer = add(steps, 'li', '');
  const network = 'Conectează telefonul și laptopul la aceeași rețea Tailscale. ';
  add(steps, 'li', '', 'DJI Fly › GO FLY › … › Transmission › Live Streaming Platforms › RTMP');
  add(steps, 'li', '', 'Lipește adresa, alege 720p și apasă Start. Așteaptă semnalul de la DJI Fly.');
  add(steps, 'li', '', 'Când imaginea e gata, pornește manual analiza pe laptop cu „Înregistrează proba”. Verifică REC. Salvarea pe laptop nu necesită card microSD.');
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

  let address, test, phoneCopy, disclosure;
  function close() {
    disclosure?.abort();
    disclosure = null;
    details.hidden = true;
    field.value = '';
    feedback.textContent = '';
    note.textContent = '';
    preview.clear();
    toggle.textContent = test ? 'Arată adresa și QR de test' : phoneLabel;
    toggle.setAttribute('aria-expanded', 'false');
  }
  function qrFailure() {
    if (!disclosure) return;
    preview.clear();
    transfer.textContent = network + 'Introdu manual adresa RTMP în DJI Fly.';
    note.textContent = 'QR indisponibil. Copiază adresa manual.';
  }
  toggle.addEventListener('click', async () => {
    if (disclosure) return close();
    if (!address || document.hidden) return;
    disclosure = new AbortController();
    const {signal} = disclosure;
    steps.hidden = test;
    testInfo.hidden = !test;
    transfer.textContent = network + (phoneCopy ?
      'Scanează codul QR, deschide pagina pe telefon și copiază adresa RTMP.' :
      'Codul QR conține doar adresa RTMP. Folosește un scaner QR care poate copia textul.');
    field.value = address;
    details.hidden = false;
    toggle.textContent = 'Ascunde adresa și codul QR';
    toggle.setAttribute('aria-expanded', 'true');
    note.textContent = 'Încarc codul QR…';
    try {
      const png = await read('/api/drone/qr.png', 'blob', signal);
      if (signal.aborted) return;
      if (png.type !== 'image/png' || !png.size) return qrFailure();
      preview.show(png, phoneCopy);
      note.textContent = '';
    } catch {
      if (!signal.aborted) qrFailure();
    }
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && disclosure && !preview.expanded) {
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

  return (value = '', localTest = false, copyPage = false) => {
    if (address !== value || test !== localTest || phoneCopy !== copyPage) {
      address = value;
      test = localTest;
      phoneCopy = copyPage;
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
  const summary = add(bar, 'div', 'drone-summary');
  const state = add(summary, 'span', 'drone-state');
  state.setAttribute('role', 'status');
  state.setAttribute('aria-atomic', 'true');
  const badge = add(state, 'strong', 'drone-test', 'TEST LOCAL');
  const message = add(state, 'span', 'drone-message');
  const start = add(summary, 'p', 'drone-start',
    'Analiza pornește manual. Cu arhivarea bifată, apasă „Înregistrează proba” și verifică REC.');
  const toggle = add(bar, 'button', 'drone-toggle');
  const updateAddress = phoneDetails(panel, toggle);
  intro.after(panel);

  let next, pending;
  function show(data) {
    updateAddress(data?.address, data?.localTest, data?.phoneCopy);
    state.dataset.state = !data ? 'offline' : data.ready ? 'received' : 'waiting';
    const hideBadge = !data?.localTest;
    if (badge.hidden !== hideBadge) badge.hidden = hideBadge;
    start.hidden = !data?.ready;
    const text = receiverMessage(data);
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
    start.hidden = true;
    message.textContent = 'Verific receptorul…';
  }
  document.addEventListener('visibilitychange', () => document.hidden ? reset() : poll());
  reset();
  poll();
}
