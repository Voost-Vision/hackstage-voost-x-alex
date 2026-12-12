import test from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../app.js';

test('video display follows its media frame and includes processing time when playback is ahead', () => {
  let now = 5000;
  const session = new Session('video', () => now);
  session.start();
  now += 1000;
  const sample = session.elapsed();
  now += 37;
  session.shown(1112.6, sample);
  now += 100;
  session.shown(1220);
  now += 400;
  session.shown(1400, 1500);
  const {events} = session.export();
  assert.deepEqual(events.map(e => [e.frame_ms,e.shown_ms]), [[1113,1150],[1220,1220],[1400,1537]]);
  assert.ok(events.every(e => e.shown_ms>=e.frame_ms));
});

test('export times are relative to start, exclude pause and contain only public fields', () => {
  let now = 800;
  const session = new Session('demo', () => now);
  session.start();
  now += 1000;
  session.pause();
  now += 4500;
  assert.equal(session.export().duration_ms, 1000);
  assert.equal(session.export().status, 'interrupted');
  session.start();
  now += 1234;
  const frame = session.elapsed();
  now += 14;
  session.shown(frame);
  now += 57752;
  session.finish(60000);
  const report = session.export();
  assert.deepEqual(JSON.parse(JSON.stringify(report)), {
    source: 'demo', status: 'complete', duration_ms: 60000,
    events: [{zone: 'Scena Nord', frame_ms: 2234, shown_ms: 2248}],
  });
  report.events[0].zone = 'modified';
  assert.equal(session.export().events[0].zone, 'Scena Nord');
});
