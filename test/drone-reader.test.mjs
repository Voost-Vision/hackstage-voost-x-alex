import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as settle} from 'node:timers/promises';
import {openDrone} from '../drone-reader.js';

const endpoint = '/api/drone/whep';
const session = endpoint + '/abc-123';
const sdp = 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 H264/90000\r\n';
const offer = sdp + 'a=recvonly\r\n';
const complete = offer + 'a=candidate:1 1 UDP 42 127.0.0.1 5000 typ host\r\na=end-of-candidates\r\n';
const answer = sdp + 'a=sendonly\r\na=candidate:2 1 UDP 42 127.0.0.1 18189 typ host\r\n';

function created(body=answer, location=session, type='application/sdp') {
  return new Response(body, {status:201, headers:{Location:location, 'Content-Type':type}});
}

class VideoTrack extends EventTarget {
  kind = 'video';
  readyState = 'live';
  muted = false;
  stop() { this.readyState = 'ended'; }
}

// Only the browser boundary is simulated. No capture device, ICE service or HTTP server.
function browser(t) {
  const track = new VideoTrack();
  const firstFrame = Promise.withResolvers();
  const sim = {
    track, firstFrame, requests:[], peers:[], frames:1, connected:true, gathered:true,
    post:() => created(), remove:() => new Response(null, {status:204}),
    codecs:[{mimeType:'video/VP8'}, {mimeType:'video/H264'}, {mimeType:'video/h264'}],
    video:Object.assign(new EventTarget(),{
      videoWidth:1280, videoHeight:720, readyState:2,
      play:() => firstFrame.promise,
    }),
  };
  class Peer extends EventTarget {
    connectionState = 'new';
    iceConnectionState = 'new';
    iceGatheringState = 'new';
    closed = 0;
    transceivers = [];
    constructor(options) {
      super();
      this.options = options;
      sim.peers.push(this);
    }
    addTransceiver(kind, options) {
      this.transceivers.push({kind,...options});
      return {receiver:{track}, setCodecPreferences:codecs => { this.codecs = codecs; }};
    }
    async createOffer() { return {type:'offer',sdp:offer}; }
    async setLocalDescription(description) {
      this.localDescription = description;
      this.iceGatheringState = 'gathering';
      if (sim.gathered) this.gather();
    }
    gather() {
      this.localDescription = {type:'offer',sdp:complete};
      this.iceGatheringState = 'complete';
      this.dispatchEvent(new Event('icegatheringstatechange'));
    }
    async setRemoteDescription(description) {
      this.remote = description;
      if (sim.connected) this.connect('connected');
    }
    connect(state) {
      this.connectionState = state;
      this.iceConnectionState = state;
      this.dispatchEvent(new Event('connectionstatechange'));
    }
    async getStats() {
      return new Map([['video',{type:'inbound-rtp',kind:'video',framesDecoded:sim.frames}]]);
    }
    close() { this.closed++; this.connect('closed'); }
  }
  class Stream {
    constructor(tracks) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getVideoTracks() { return this.tracks.filter(t => t.kind === 'video'); }
  }
  const globals = {
    RTCPeerConnection:Peer, MediaStream:Stream,
    RTCRtpReceiver:{getCapabilities:() => ({codecs:sim.codecs})},
    document:{createElement:tag => { assert.equal(tag,'video'); return sim.video; }},
  };
  for (const [key,value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(() => before ? Object.defineProperty(globalThis,key,before) : delete globalThis[key]);
  }
  t.mock.method(globalThis,'fetch',async (path,options) => {
    sim.requests.push({path,...options});
    return options.method === 'POST' ? sim.post() : sim.remove();
  });
  t.mock.timers.enable({apis:['setTimeout','setInterval']});
  return sim;
}

test('o singură ofertă H.264 completă, apoi imagine și conexiune înainte de predarea pistei', async t => {
  const sim = browser(t);
  sim.connected = sim.gathered = false;
  const controller = new AbortController();
  const messages = [];
  let delivered = false;
  const result = openDrone({signal:controller.signal,onStatus:s => messages.push(s)})
    .then(stream => { delivered = true; return stream; });
  await settle();
  const [pc] = sim.peers;
  assert.deepEqual(pc.options.iceServers,[]);
  assert.deepEqual(pc.transceivers,[{kind:'video',direction:'recvonly'}]);
  assert.deepEqual(pc.codecs,sim.codecs.slice(1));
  assert.equal(sim.requests.length,0);
  pc.gather();
  await settle();
  const [post] = sim.requests;
  assert.equal(post.path,endpoint);
  assert.equal(post.method,'POST');
  assert.equal(new Headers(post.headers).get('Content-Type'),'application/sdp');
  assert.equal(post.body,complete);
  assert.deepEqual(pc.remote,{type:'answer',sdp:answer});
  assert.equal(sim.video.muted,true);
  assert.deepEqual(sim.video.srcObject.getTracks(),[sim.track]);
  sim.firstFrame.resolve();
  await settle();
  assert.equal(delivered,false);
  pc.connect('connected');
  const stream = await result;
  assert.deepEqual(stream.getTracks(),[sim.track]);
  assert.equal(sim.video.srcObject,null);
  assert.match(messages.join(' '),/dron/i);
  controller.abort();
  assert.equal(pc.closed,1);
  assert.equal(sim.track.readyState,'ended');
  assert.deepEqual(sim.requests.map(r => [r.method,r.path]),[['POST',endpoint],['DELETE',session]]);
  for (const r of sim.requests) {
    assert.equal(r.redirect,'error');
    assert.equal(r.mode,'same-origin');
    assert.equal(r.credentials,'omit');
  }
});

for (const [description, configure, message, methods] of [
  ['codec absent', s => s.codecs.length = 1, /H\.264/, []],
  ['permisiune refuzată', s => s.post = () => new Response(null,{status:403}), /acces/i, ['POST']],
  ...[404,503].map(code => ['flux lipsă ' + code, s => s.post = () => new Response(null,{status:code}),
    /indisponibil/, ['POST']]),
  ['eroare server', s => s.post = () => { throw Error('private data'); }, /conect/i, ['POST']],
  ['adresă externă', s => s.post = () => created(answer,'https://invalid.example/a'), /sesiun/i, ['POST']],
  ['cale invalidă', s => s.post = () => created(answer,session + '/..'), /sesiun/i, ['POST']],
  ['format greșit', s => s.post = () => created(answer,session,'text/plain'), /SDP/, ['POST','DELETE']],
  ['codec incompatibil', s => s.post = () => created(answer.replace('H264','VP8')), /H\.264/, ['POST','DELETE']],
  ['cale ICE externă', s => s.post = () => created(answer.replace('127.0.0.1','192.0.2.1')),
    /local/, ['POST','DELETE']],
  ['fără candidați ICE', s => s.post = () => created(sdp), /ICE/, ['POST','DELETE']],
  ['flux audio suplimentar', s => s.post = () => created(answer + 'm=audio 9 RTP/AVP 0\r\n'),
    /video/, ['POST','DELETE']],
  ['redare refuzată', s => s.video.play = () => { throw new DOMException('private data','NotAllowedError'); },
    /acces/i, ['POST','DELETE']],
]) {
  test('eșec fără reluare · ' + description, async t => {
    const sim = browser(t);
    sim.firstFrame.resolve();
    configure(sim);
    await assert.rejects(openDrone(), message);
    assert.deepEqual(sim.requests.map(r => r.method),methods);
    if (sim.peers.length) assert.equal(sim.peers[0].closed,1);
    if (methods.includes('DELETE')) assert.equal(sim.requests[1].path,session);
    if (description.includes('ICE')) assert.equal(sim.peers[0].remote,undefined);
  });
}

test('anularea înainte de click nu deschide nici măcar un peer', async t => {
  const sim = browser(t);
  sim.firstFrame.resolve();
  await assert.rejects(openDrone({signal:AbortSignal.abort()}), {name:'AbortError'});
  assert.equal(sim.peers.length,0);
  assert.equal(sim.requests.length,0);
});

test('anularea în timpul POST închide imediat peer-ul și recuperează o sesiune întârziată', async t => {
  const sim = browser(t);
  const delayed = Promise.withResolvers();
  sim.post = () => delayed.promise;
  const controller = new AbortController();
  const result = openDrone({signal:controller.signal});
  await settle();
  controller.abort();
  await assert.rejects(result, {name:'AbortError'});
  assert.equal(sim.peers[0].closed,1);
  assert.equal(sim.track.readyState,'ended');
  assert.equal(sim.requests[0].signal.aborted,false);
  delayed.resolve(created());
  await settle();
  assert.equal(sim.peers[0].remote,undefined);
  assert.deepEqual(sim.requests.map(r => [r.method,r.path]),[['POST',endpoint],['DELETE',session]]);
});

test('anularea după antete oprește citirea SDP și elimină o singură dată sesiunea', async t => {
  const sim = browser(t);
  const body = Promise.withResolvers();
  sim.post = () => Object.assign(created(),{text:() => body.promise});
  const controller = new AbortController();
  const result = openDrone({signal:controller.signal});
  await settle();
  controller.abort();
  await assert.rejects(result,{name:'AbortError'});
  assert.equal(sim.requests[0].signal.aborted,true);
  body.resolve(answer);
  await settle();
  assert.equal(sim.peers[0].remote,undefined);
  assert.deepEqual(sim.requests.map(r => r.method),['POST','DELETE']);
});

for (const stage of ['ICE','POST','imagine']) {
  test('timp limitat pentru ' + stage + ', fără reluare sau predare tardivă', async t => {
    const sim = browser(t);
    const delayed = Promise.withResolvers();
    if (stage === 'ICE') sim.gathered = false;
    if (stage === 'POST') sim.post = () => delayed.promise;
    const result = openDrone();
    await settle();
    t.mock.timers.tick(stage === 'ICE' ? 2500 : 6500);
    await assert.rejects(result,/timp/i);
    assert.equal(sim.peers[0].closed,1);
    if (stage === 'POST') assert.equal(sim.requests[0].signal.aborted,true);
    if (stage === 'ICE') sim.peers[0].gather();
    delayed.resolve(created());
    sim.firstFrame.resolve();
    await settle();
    assert.deepEqual(sim.requests.map(r => r.method), stage === 'ICE' ? [] : ['POST','DELETE']);
    assert.ok(!sim.video.srcObject);
  });
}

test('DELETE are o limită proprie de timp, chiar dacă serverul nu răspunde', async t => {
  const sim = browser(t);
  sim.remove = () => new Promise(() => {});
  sim.firstFrame.resolve();
  const controller = new AbortController();
  await openDrone({signal:controller.signal});
  controller.abort();
  assert.equal(sim.requests[1].signal.aborted,false);
  t.mock.timers.tick(2000);
  assert.equal(sim.requests[1].signal.aborted,true);
  assert.equal(sim.requests.length,2);
});

async function live(t) {
  const sim = browser(t);
  sim.controller = new AbortController();
  const result = openDrone({signal:sim.controller.signal});
  await settle();
  assert.equal(sim.track.readyState,'live');
  sim.firstFrame.resolve();
  const [track] = (await result).getVideoTracks();
  sim.ended = [];
  track.addEventListener('ended', () => sim.ended.push(track.readyState));
  sim.pc = sim.peers[0];
  sim.advance = async (ticks, moving=false) => {
    for (let i=0; i<ticks; i++) {
      if (moving) sim.frames++;
      t.mock.timers.tick(500);
      await settle();
    }
  };
  return sim;
}

for (const interruption of ['failed','closed','ICE','mute','disconnected','frozen','flapping','ended']) {
  test('o singură oprire și un singur ended la întrerupere · ' + interruption, async t => {
    const sim = await live(t);
    const {pc, track} = sim;
    await sim.advance(10,true);
    assert.deepEqual(sim.ended,[]);
    switch (interruption) {
      case 'ended':
        track.readyState = 'ended';
        track.dispatchEvent(new Event('ended'));
        break;
      case 'ICE':
        pc.iceConnectionState = 'failed';
        pc.dispatchEvent(new Event('iceconnectionstatechange'));
        break;
      case 'mute':
        track.muted = true;
        track.dispatchEvent(new Event('mute'));
        await sim.advance(10,true);
        break;
      case 'frozen':
        await sim.advance(10);
        break;
      case 'disconnected':
        pc.connect('disconnected');
        await sim.advance(10,true);
        break;
      case 'flapping':
        for (let i=0; i<10; i++) {
          pc.connect(i % 2 ? 'connected' : 'disconnected');
          await sim.advance(1);
        }
        break;
      default: pc.connect(interruption);
    }
    assert.deepEqual(sim.ended,['ended']);
    assert.equal(pc.closed,1);
    sim.controller.abort();
    pc.connect('failed');
    await sim.advance(10,true);
    assert.deepEqual(sim.ended,['ended']);
    assert.equal(pc.closed,1);
    assert.deepEqual(sim.requests.map(r => r.method),['POST','DELETE']);
  });
}

test('o fluctuație scurtă se recuperează, apoi stop() eliberează sesiunea fără a simula o avarie', async t => {
  const sim = await live(t);
  sim.pc.connect('disconnected');
  await sim.advance(3);
  sim.pc.connect('connected');
  await sim.advance(12,true);
  assert.equal(sim.pc.closed,0);
  sim.track.stop();
  await sim.advance(2);
  assert.equal(sim.pc.closed,1);
  assert.deepEqual(sim.ended,[]);
  assert.deepEqual(sim.requests.map(r => r.method),['POST','DELETE']);
});

test('pierderea conexiunii înainte de prima imagine respinge promisiunea și oprește redarea', async t => {
  const sim = browser(t);
  const result = openDrone();
  await settle();
  sim.peers[0].connect('failed');
  sim.firstFrame.resolve();
  await assert.rejects(result,/întrerupt/);
  assert.equal(sim.video.srcObject,null);
  assert.equal(sim.peers[0].closed,1);
  assert.deepEqual(sim.requests.map(r => r.method),['POST','DELETE']);
});

test('un browser fără candidat local eșuează înainte de POST', async t => {
  const sim = browser(t);
  sim.gathered = false;
  sim.firstFrame.resolve();
  const result = openDrone();
  await settle();
  const [pc] = sim.peers;
  pc.iceGatheringState = 'complete';
  pc.dispatchEvent(new Event('icegatheringstatechange'));
  await assert.rejects(result,/ICE.*permisiun/i);
  assert.equal(pc.closed,1);
  assert.equal(sim.requests.length,0);
});

test('nu predă o pistă conectată înainte de un cadru video utilizabil', async t => {
  const sim = browser(t);
  sim.video.videoWidth = 0;
  sim.firstFrame.resolve();
  let delivered = false;
  const controller = new AbortController();
  const result = openDrone({signal:controller.signal}).then(stream => { delivered = true; return stream; });
  await settle();
  assert.equal(delivered,false);
  sim.video.videoWidth = 1280;
  sim.video.dispatchEvent(new Event('loadeddata'));
  assert.equal((await result).getTracks()[0],sim.track);
  controller.abort();
});

test('anularea în timpul redării inițiale ignoră un cadru tardiv', async t => {
  const sim = browser(t);
  const controller = new AbortController();
  const result = openDrone({signal:controller.signal});
  await settle();
  assert.ok(sim.video.srcObject);
  controller.abort();
  await assert.rejects(result,{name:'AbortError'});
  sim.firstFrame.resolve();
  await settle();
  t.mock.timers.tick(10000);
  assert.equal(sim.video.srcObject,null);
  assert.equal(sim.peers[0].closed,1);
  assert.deepEqual(sim.requests.map(r => r.method),['POST','DELETE']);
});

test('oferta completă nu mai anunță trickle ICE și păstrează restul opțiunilor', async t => {
  const sim = browser(t);
  sim.gathered = false;
  sim.firstFrame.resolve();
  const controller = new AbortController();
  const result = openDrone({signal:controller.signal});
  await settle();
  const [pc] = sim.peers;
  pc.localDescription.sdp = complete + 'a=ice-options:trickle ice2\r\n';
  pc.iceGatheringState = 'complete';
  pc.dispatchEvent(new Event('icegatheringstatechange'));
  await result;
  assert.equal(sim.requests[0].body,complete + 'a=ice-options:ice2\r\n');
  controller.abort();
});

test('la anulare dispar verificările periodice chiar cu statistici încă în așteptare', async t => {
  const sim = await live(t);
  const stats = Promise.withResolvers();
  let calls = 0;
  sim.pc.getStats = () => { calls++; return stats.promise; };
  await sim.advance(3);
  assert.equal(calls,1);
  sim.controller.abort();
  stats.resolve(new Map());
  await sim.advance(12,true);
  assert.equal(calls,1);
  assert.equal(sim.pc.closed,1);
  assert.deepEqual(sim.ended,[]);
  assert.deepEqual(sim.requests.map(r => r.method),['POST','DELETE']);
});
