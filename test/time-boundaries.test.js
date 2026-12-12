import test from 'node:test';
import assert from 'node:assert/strict';
import {Detector} from '../detector.js';

const raisedX = {
  crown: [315, 204],
  span: 120,
  shoulders: [[255, 300], [375, 300]],
  arms: [[275, 217], [355, 217], [348, 143], [282, 143]],
};

function sample(detector, ms) {
  const {active, events} = detector.observe([raisedX], ms / 1000);
  assert.equal(active.length, 1, `X absent la ${ms} ms`);
  return {
    heldMs: Math.round(active[0].held * 1000),
    signals: events.length,
  };
}

test('decalarea întregii probe cu 1 ms păstrează progresul și semnalarea la 1200 ms', () => {
  const elapsed = [0, 150, 300, 450, 600, 750, 900, 1050, 1200];
  function run(start) {
    const detector = new Detector();
    return elapsed.map(ms => sample(detector, start + ms));
  }
  const baseline = run(1000);
  assert.deepEqual(baseline, elapsed.map(heldMs => ({heldMs, signals: heldMs === 1200 ? 1 : 0})));
  assert.deepEqual(run(1001), baseline);
});

function hold(detector, start, duration, initialMs = 0) {
  const signals = [];
  for (let ms = 0; ms <= duration; ms += 100) {
    const frame = sample(detector, start + ms);
    assert.equal(frame.heldMs, initialMs + ms, `progres la ${start + ms} ms`);
    if (frame.signals) {
      assert.equal(frame.signals, 1);
      signals.push(ms);
    }
  }
  return signals;
}

for (const [gap, retained] of [[450, 600], [451, 0]]) {
  test(`după o pauză de ${gap} ms, X-ul reia de la ${retained} ms fără a aduna pauza`, () => {
    for (const start of [0, 1]) {
      const detector = new Detector();
      assert.deepEqual(hold(detector, start, 600), []);
      detector.observe([], (start + 700) / 1000);
      const resume = start + 600 + gap;
      assert.deepEqual(hold(detector, resume, 1200, retained), [1200 - retained]);
    }
  });
}

for (const [loss, expected] of [[1500, []], [1501, [1200]]]) {
  test(`X deja semnalat, pierdut ${loss} ms și menținut din nou timp de 1200 ms`, () => {
    for (const start of [0, 1]) {
      const detector = new Detector();
      assert.deepEqual(hold(detector, start, 1200), [1200]);
      detector.observe([], (start + 1300) / 1000);
      assert.deepEqual(hold(detector, start + 1200 + loss, 1200), expected);
    }
  });
}
