(() => {
  'use strict';

  // Rulează în <head>, înainte de CSS. Nu decodăm și nu normalizăm adresa.
  function takeAddress() {
    const fragment = location.hash;
    try {
      history.replaceState(null, '', '/drone-copy.html');
    } catch {
      return null;
    }
    const match = /^#rtmp:\/\/100\.([1-9]\d{1,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2}):19350\/live\/[0-9a-f]{32}$/.exec(fragment);
    if (!match || +match[1] < 64 || +match[1] > 127 || +match[2] > 255 || +match[3] > 255) return '';
    return fragment.slice(1);
  }

  let address = takeAddress();
  let refresh;
  window.addEventListener('hashchange', () => {
    address = takeAddress();
    refresh?.();
  });
  window.addEventListener('pagehide', () => {
    address = '';
    refresh?.();
  });

  document.addEventListener('DOMContentLoaded', () => {
    const actions = document.getElementById('actions');
    const status = document.getElementById('status');
    const copy = document.getElementById('copy');
    const reveal = document.getElementById('reveal');
    const manual = document.getElementById('manual');
    const field = document.getElementById('address');
    let attempt = 0;

    function report(state, message) {
      status.dataset.state = state;
      status.textContent = message;
    }

    function showManual(show) {
      manual.hidden = !show;
      reveal.setAttribute('aria-expanded', String(show));
      reveal.textContent = show ? 'Ascunde adresa' : 'Arată adresa pentru copiere manuală';
      field.value = show ? address : '';
      if (show) {
        field.focus();
        field.select();
      }
    }

    reveal.addEventListener('click', () => {
      if (address) showManual(manual.hidden);
    });
    field.addEventListener('click', () => field.select());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) showManual(false);
    });

    refresh = () => {
      attempt++;
      showManual(false);
      actions.hidden = !address;
      if (address === null) {
        report('warning', 'Cheia poate fi vizibilă în link. Închide fila și rescanează codul QR în browser.');
      } else if (!address) {
        report('warning', 'Cod QR lipsă sau nevalid. Scanează din nou codul de pe laptop.');
      } else {
        report('ready', 'Adresa RTMP este pregătită pentru DJI Fly.');
      }
    };
    refresh();

    copy.addEventListener('click', async () => {
      if (!address) return;
      showManual(false);
      const current = ++attempt;
      try {
        await navigator.clipboard.writeText(address);
        if (current === attempt) report('done', 'Adresă copiată. Deschide DJI Fly.');
      } catch {
        if (current === attempt) report('warning', 'Copiere blocată. Arată adresa și copiaz-o manual.');
      }
    });
  });
})();
