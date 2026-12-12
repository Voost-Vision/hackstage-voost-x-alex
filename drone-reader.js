const endpoint = '/api/drone/whep';
const local = {mode:'same-origin', credentials:'omit', redirect:'error', cache:'no-store'};
const codecError = 'Drona și browserul trebuie să accepte video H.264.';
const accessError = 'Acces refuzat la imaginea dronei. Verifică permisiunile.';
const interruptedError = 'Imaginea dronei s-a întrerupt.';

async function completeOffer(pc, signal) {
  const offer = await pc.createOffer();
  if (signal.aborted) return;
  await pc.setLocalDescription(offer);
  if (!signal.aborted && pc.iceGatheringState !== 'complete') {
    await new Promise(done => {
      function check() {
        if (!signal.aborted && pc.iceGatheringState !== 'complete') return;
        pc.removeEventListener('icegatheringstatechange', check);
        signal.removeEventListener('abort', check);
        done();
      }
      signal.addEventListener('abort', check);
      pc.addEventListener('icegatheringstatechange', check);
    });
  }
  if (signal.aborted) return;
  // Only the outgoing copy changes. All candidates go in this one POST.
  return pc.localDescription.sdp.replace(/^a=ice-options:(.+)(?:\r?\n|$)/gm, (_, options) => {
    const keep = options.trim().split(/\s+/).filter(option => option !== 'trickle');
    return keep.length ? 'a=ice-options:' + keep.join(' ') + '\r\n' : '';
  });
}

function responseError(status) {
  if ([404,503].includes(status)) return 'Fluxul dronei este indisponibil. Verifică transmisia.';
  if ([401,403].includes(status)) return accessError;
  if ([400,406,415,422].includes(status)) return codecError;
  return 'Conectarea la dronă a eșuat.';
}

function answerError(sdp) {
  if (sdp.match(/^m=/gm)?.length !== 1 || !/^m=video [1-9]\d* /m.test(sdp) ||
      !/^a=rtpmap:\d+ H264\/90000\b/im.test(sdp) || /^a=(inactive|recvonly)\s*$/m.test(sdp)) {
    return codecError;
  }
  // The relay runs on this laptop. Do not start ICE checks against a different host.
  const candidates = sdp.match(/^a=candidate:.*$/gim);
  if (!candidates || candidates.some(line => !['127.0.0.1','::1'].includes(line.split(/\s+/)[4]))) {
    return 'Adresa ICE a dronei lipsește sau nu este locală.';
  }
}

async function removeSession(path) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    await fetch(path, {...local, method:'DELETE', keepalive:true, signal:controller.signal});
  } catch {
    // The local peer is already closed. Never retry a session request.
  } finally {
    clearTimeout(timer);
  }
}

// A frozen decoder can coexist with a connected peer. A brief loss is harmless
// if new frames arrive again. Never queue a second outstanding stats request.
function watchVideo(pc, track, connected, lost, signal) {
  let previous = 0, missed = 0, reading = false;
  const timer = setInterval(async () => {
    if (track.readyState === 'ended' || ++missed > 6) return lost();
    if (reading || !connected()) return;
    reading = true;
    try {
      const report = await pc.getStats();
      if (signal.aborted || !connected()) return;
      let total = 0;
      for (const stat of report.values()) {
        if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
          total += stat.framesDecoded ?? stat.framesReceived ?? 0;
        }
      }
      if (total && total !== previous) missed = 0;
      previous = total;
    } catch {
      // The next sample can still confirm recovery within the same time limit.
    } finally {
      reading = false;
    }
  }, 500);
  signal.addEventListener('abort', () => clearInterval(timer), {once:true});
}

/** Call once per click. Abort on source change, including while connecting.
 * A plain track.stop() is also observed on the next health check (500 ms).
 */
export async function openDrone({signal, onStatus} = {}) {
  return new Promise((resolve, reject) => {
    const lifetime = new AbortController();
    const request = new AbortController();
    const listeners = {signal:lifetime.signal};
    let pc, track, stream, probe, path, deadline;
    let playing = false, delivered = false, waitingHeaders = false;

    function limit(ms, message) {
      clearTimeout(deadline);
      deadline = setTimeout(() => {
        request.abort();
        close(new Error(message));
      }, ms);
    }

    function close(error, interrupted = false) {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      // If POST is in flight, keep its existing deadline just long enough to learn Location.
      if (!waitingHeaders) {
        clearTimeout(deadline);
        request.abort();
      }
      if (probe) probe.srcObject = null;
      const ended = track?.readyState === 'ended';
      if (!ended) track?.stop();
      pc?.close();
      if (path) void removeSession(path);
      if (!delivered) reject(error);
      // Native ended already notifies the app. stop() itself raises no event.
      else if (interrupted && !ended) track.dispatchEvent(new Event('ended'));
    }

    const lost = () => close(new Error(interruptedError), true);
    const connected = () => pc.connectionState === 'connected' &&
      pc.iceConnectionState !== 'disconnected' && !track.muted;

    function checkConnection() {
      if (track.readyState === 'ended' || [pc.connectionState,pc.iceConnectionState]
          .some(state => state === 'failed' || state === 'closed')) return lost();
      if (!delivered && playing && connected() && probe.readyState >= 2 && probe.videoWidth && probe.videoHeight) {
        clearTimeout(deadline);
        probe.srcObject = null;
        probe = null;
        watchVideo(pc, track, connected, lost, lifetime.signal);
        delivered = true;
        resolve(stream);
      }
    }

    async function connect() {
      onStatus?.('Se conectează drona…');
      if (lifetime.signal.aborted) return;
      limit(2000, 'A expirat timpul de conectare ICE la dronă.');
      const codecs = globalThis.RTCRtpReceiver?.getCapabilities?.('video')?.codecs
        .filter(codec => codec.mimeType.toLowerCase() === 'video/h264');
      if (!globalThis.RTCPeerConnection || !codecs?.length) return close(new Error(codecError));
      pc = new RTCPeerConnection({iceServers:[], bundlePolicy:'max-bundle'});
      const video = pc.addTransceiver('video', {direction:'recvonly'});
      track = video.receiver.track;
      if (!video.setCodecPreferences || track.kind !== 'video') return close(new Error(codecError));
      video.setCodecPreferences(codecs);
      pc.addEventListener('connectionstatechange', checkConnection, listeners);
      pc.addEventListener('iceconnectionstatechange', checkConnection, listeners);
      track.addEventListener('ended', () => close(new Error(interruptedError)), listeners);
      track.addEventListener('unmute', checkConnection, listeners);
      const body = await completeOffer(pc, lifetime.signal);
      if (lifetime.signal.aborted) return;
      if (!/^a=candidate:/m.test(body)) {
        return close(new Error('Lipsește conexiunea ICE locală. Verifică permisiunile browserului.'));
      }
      limit(3500, 'Serverul dronei nu a răspuns la timp.');
      let reply;
      waitingHeaders = true;
      try {
        reply = await fetch(endpoint, {...local, method:'POST', signal:request.signal,
          headers:{'Content-Type':'application/sdp'}, body});
      } finally {
        waitingHeaders = false;
        if (lifetime.signal.aborted) {
          clearTimeout(deadline);
          request.abort();
        }
      }
      if (reply.status !== 201) return close(new Error(responseError(reply.status)));
      const location = reply.headers.get('Location');
      if (!/^\/api\/drone\/whep\/[A-Za-z0-9_-]+$/.test(location)) {
        return close(new Error('Adresă invalidă pentru sesiunea dronei.'));
      }
      path = location;
      if (lifetime.signal.aborted) return removeSession(path);
      if (!/^application\/sdp(?:;|$)/i.test(reply.headers.get('Content-Type'))) {
        return close(new Error('Răspuns SDP invalid de la dronă.'));
      }
      const sdp = await reply.text();
      if (lifetime.signal.aborted) return;
      const problem = answerError(sdp);
      if (problem) return close(new Error(problem));
      await receive(sdp);
    }

    async function receive(sdp) {
      onStatus?.('Se așteaptă imaginea dronei…');
      if (lifetime.signal.aborted) return;
      limit(5000, 'Imaginea dronei nu a sosit la timp. Verifică transmisia H.264.');
      await pc.setRemoteDescription({type:'answer', sdp});
      if (lifetime.signal.aborted) return;
      stream = new MediaStream([track]);
      probe = document.createElement('video');
      probe.muted = probe.playsInline = true;
      probe.srcObject = stream;
      await probe.play();
      if (lifetime.signal.aborted) return;
      playing = true;
      probe.addEventListener('loadeddata', checkConnection, {...listeners,once:true});
      probe.addEventListener('resize', checkConnection, {...listeners,once:true});
      checkConnection();
    }

    const cancel = () => close(new DOMException('Conectare anulată.', 'AbortError'));
    if (signal?.aborted) return cancel();
    signal?.addEventListener('abort', cancel, listeners);
    connect().catch(error => {
      if (['NotAllowedError','SecurityError'].includes(error?.name)) close(new Error(accessError));
      else if (['InvalidModificationError','NotSupportedError','OperationError'].includes(error?.name)) {
        close(new Error(codecError));
      } else close(new Error('Conectarea la dronă a eșuat.'));
    });
  });
}
