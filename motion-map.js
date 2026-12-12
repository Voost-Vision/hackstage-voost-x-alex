const LIME = '#bdfa6a';
const TEAL = '#54e0ce';

function element(parent, tag, part, text) {
  const node = parent.ownerDocument.createElement(tag);
  node.className = 'vxm-' + part;
  if (text) node.textContent = text;
  parent.appendChild(node);
  return node;
}

function update(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function metric(parent, label, symbol) {
  const row = element(parent, 'div', 'metric');
  element(row, 'i', symbol).setAttribute('aria-hidden', 'true');
  element(row, 'span', 'label', label);
  return element(row, 'strong', 'number');
}

function located(person) {
  return person && Number.isFinite(person.x) && person.x >= 0 && person.x <= 1 &&
    Number.isFinite(person.y) && person.y >= 0 && person.y <= 1;
}

// Scara fixă împiedică deplasarea celorlalte repere când apare o persoană nouă.
function depth(scale) {
  return Number.isFinite(scale) && scale > 0 ? scale / (scale + 0.13) : 0.5;
}

function halfWidth(width, t, perspective) {
  return width * 0.5 * (perspective ? 0.48 + 0.52 * t : 1);
}

function grid(ctx, width, height, perspective) {
  ctx.beginPath();
  const top = halfWidth(width, 0, perspective);
  for (let i = -4; i <= 4; i++) {
    ctx.moveTo(top * i / 4, 0);
    ctx.lineTo(width * i / 8, height);
  }
  for (let i = 0; i <= 5; i++) {
    const t = perspective ? (i / 5) ** 1.45 : i / 5;
    const edge = halfWidth(width, t, perspective);
    ctx.moveTo(-edge, height * t);
    ctx.lineTo(edge, height * t);
  }
  ctx.strokeStyle = 'rgba(161, 202, 198, .135)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.beginPath();
  for (const sign of [-1, 1]) {
    const bottom = sign * width / 2;
    ctx.moveTo(sign * (top - 9), 0);
    ctx.lineTo(sign * top, 0);
    ctx.lineTo(sign * halfWidth(width, 8 / height, perspective), 8);
    ctx.moveTo(bottom - sign * 9, height);
    ctx.lineTo(bottom, height);
    ctx.lineTo(sign * halfWidth(width, 1 - 8 / height, perspective), height - 8);
  }
  ctx.strokeStyle = 'rgba(119, 222, 209, .58)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function marker(ctx, person, width, height, perspective, focused) {
  const t = perspective ? depth(person.scale) : person.y;
  const x = (2 * person.x - 1) * halfWidth(width, t, perspective);
  const y = t * height;
  const active = person.xActive === true;
  const radius = focused ? 8 : active ? 6.5 : perspective ? 3 + 2 * t : 4;
  if (focused) {
    ctx.beginPath();
    ctx.arc(x, y, 15, 0, 2 * Math.PI);
    ctx.fillStyle = 'rgba(189, 250, 106, .14)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 12, 0, 2 * Math.PI);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = LIME;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.strokeStyle = '#0c1415';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = active ? LIME : TEAL;
  ctx.fill();
  if (active) {
    const d = focused ? 3.2 : 2.6;
    ctx.beginPath();
    ctx.moveTo(x - d, y - d);
    ctx.lineTo(x + d, y + d);
    ctx.moveTo(x + d, y - d);
    ctx.lineTo(x - d, y + d);
    ctx.strokeStyle = '#18230d';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
}

// Decupăm doar zona brațelor din cadrul curent. La margini, canvasul lasă
// transparenți pixelii lipsă și păstrează centrul lupei.
function magnify(canvas, source, focus, wristY) {
  const w = source?.width;
  const h = source?.height;
  if (!(w > 0 && h > 0 && Number.isFinite(focus.scale) && focus.scale > 0)) return false;
  const shoulder = focus.scale * w;
  // Păstrăm umerii jos și lăsăm loc degetelor deasupra încheieturii mai înalte.
  const lift = Number.isFinite(wristY) ? (focus.y - wristY) * h : 0;
  const above = Math.max(1.9 * shoulder, lift + 0.6 * shoulder);
  const cropH = above + 0.4 * shoulder;
  const cropW = cropH * 1.25;
  if (!canvas.width) {
    canvas.width = 320;
    canvas.height = 256;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  try {
    ctx.drawImage(source, focus.x * w - cropW / 2, focus.y * h - above,
      cropW, cropH, 0, 0, canvas.width, canvas.height);
    return true;
  } catch {
    // Sursa se poate închide între citirea dimensiunilor și desenare.
    return false;
  }
}

function erase(canvas) {
  if (canvas.width || canvas.height) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export class MotionMap {
  constructor(container) {
    const root = this.root = element(container, 'section', 'map');
    root.setAttribute('aria-label', 'Hartă locală a mișcării');
    const header = element(root, 'div', 'header');
    this.title = element(header, 'strong', 'title');
    const modes = element(header, 'div', 'modes');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', 'Proiecția hărții');
    this.buttons = ['2D', 'Perspectivă'].map((name, i) => {
      const button = element(modes, 'button', 'mode', name);
      button.type = 'button';
      button.addEventListener('click', () => this.setPerspective(i === 1));
      return button;
    });

    const body = element(root, 'div', 'body');
    const field = element(body, 'div', 'field');
    this.plot = element(field, 'canvas', 'plot');
    this.plot.setAttribute('role', 'img');
    this.plot.setAttribute('aria-label', 'Poziția reperelor și a gesturilor X');
    this.empty = element(field, 'span', 'empty');

    const side = element(body, 'div', 'side');
    const stats = element(side, 'div', 'stats');
    this.total = metric(stats, 'Repere', 'dot');
    this.crosses = metric(stats, 'Gesturi X', 'cross');
    this.moving = element(stats, 'span', 'moving', 'Grup în mișcare');
    this.detail = element(side, 'div', 'detail');
    this.lens = element(this.detail, 'canvas', 'lens');
    this.lens.setAttribute('role', 'img');
    this.lens.setAttribute('aria-label', 'Detaliu local al zonei brațelor');
    element(this.detail, 'span', 'caption', 'X în focus');

    this.note = element(root, 'p', 'note',
      'Adâncime relativă estimată din lățimea aparentă a umerilor. Reperele mai apropiate apar jos.');
    element(root, 'p', 'notice',
      'Gestul X este doar un indiciu vizual. Nu reprezintă o semnalare sau un diagnostic.');
    this.setPerspective(false);
    this.clear();
  }

  setPerspective(value) {
    if (this.perspective === value) return;
    this.perspective = value;
    this.buttons.forEach((button, i) => button.setAttribute('aria-pressed', String((i === 1) === value)));
    this.note.hidden = !value;
    // Următorul cadru redesenează proiecția fără a reține pozițiile anterioare.
    erase(this.plot);
  }

  draw(result, sourceCanvas) {
    const people = Array.isArray(result?.people) ? result.people : [];
    const focus = result?.focus;
    const plot = this.plot;
    const w = plot.clientWidth;
    const h = plot.clientHeight;
    const ratio = Math.min(2, plot.ownerDocument.defaultView?.devicePixelRatio || 1);
    const pw = Math.round(w * ratio);
    const ph = Math.round(h * ratio);
    if (plot.width !== pw) plot.width = pw;
    if (plot.height !== ph) plot.height = ph;
    const ctx = w > 32 && h > 32 ? plot.getContext('2d') : null;
    const width = w - 32;
    const height = h - 32;
    if (ctx) {
      ctx.setTransform(pw / w, 0, 0, ph / h, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.translate(w / 2, 16);
      grid(ctx, width, height, this.perspective);
    }

    let total = 0;
    let crosses = 0;
    let focused = false;
    // Desenăm întâi reperele, apoi gesturile X și la final gestul selectat.
    for (const person of people) {
      if (!located(person)) continue;
      total++;
      if (person.xActive === true) {
        crosses++;
        if (person === focus) focused = true;
      } else if (ctx) {
        marker(ctx, person, width, height, this.perspective, false);
      }
    }
    if (ctx && crosses) {
      for (const person of people) {
        if (person !== focus && person?.xActive === true && located(person)) {
          marker(ctx, person, width, height, this.perspective, false);
        }
      }
      if (focused) marker(ctx, focus, width, height, this.perspective, true);
    }

    const show = focused && magnify(this.lens, sourceCanvas, focus, result.wristY);
    if (!show) erase(this.lens);
    if (this.detail.hidden !== !show) this.detail.hidden = !show;
    const priority = focused && focus.priority === true;
    const moving = priority || (total > 0 && result?.crowdMoving === true);
    update(this.moving, priority ? 'X stabil între persoane în mișcare' : 'Grup în mișcare');
    this.moving.setAttribute('data-priority', String(priority));
    if (this.moving.hidden !== !moving) this.moving.hidden = !moving;
    if (this.empty.hidden !== (total > 0)) this.empty.hidden = total > 0;
    update(this.title, 'Hartă live');
    update(this.total, String(total));
    update(this.crosses, String(crosses));
    update(this.empty, 'Niciun reper');
  }

  clear() {
    erase(this.lens);
    erase(this.plot);
    this.detail.hidden = true;
    this.moving.hidden = true;
    this.moving.setAttribute('data-priority', 'false');
    update(this.moving, 'Grup în mișcare');
    this.empty.hidden = false;
    update(this.title, 'Hartă');
    update(this.total, '–');
    update(this.crosses, '–');
    update(this.empty, 'În așteptare');
  }
}
