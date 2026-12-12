import test from 'node:test';
import assert from 'node:assert/strict';
import {Cadence} from '../cadence.js';

const pending = {hz:null, slow:false};

test('waits for two intervals and measures elapsed frame time despite jitter', () => {
  const cadence = new Cadence();
  assert.deepEqual(cadence.push(0), pending);
  assert.deepEqual(cadence.push(.08), pending);
  assert.deepEqual(cadence.push(.2), {hz:10, slow:false});
});

test('six observations span five intervals in a 1.2 second hold', () => {
  for (const [interval, slow] of [[.24,false], [.25,true], [.5,true]]) {
    const cadence = new Cadence();
    for (let i=0; i<5; i++) cadence.push(30 + i*interval);
    const result = cadence.push(30 + 5*interval);
    assert.ok(Math.abs(result.hz - 1/interval) < 1e-9);
    assert.equal(result.slow, slow);
  }
});

test('an earlier burst stops masking a slow stream after two seconds', () => {
  const cadence = new Cadence();
  for (let i=0; i<=20; i++) cadence.push(i/20);
  for (let i=1; i<=7; i++) cadence.push(1 + i/4);
  assert.deepEqual(cadence.push(3), {hz:4, slow:true});
  for (let i=1; i<16; i++) cadence.push(3 + i/8);
  assert.deepEqual(cadence.push(5), {hz:8, slow:false});
});

test('a pause, seek or explicit reset starts a fresh measurement', () => {
  const cadence = new Cadence();
  for (const time of [0, .1, .2, .3]) cadence.push(time);
  for (const start of [1.6, 0]) {
    assert.deepEqual(cadence.push(start), pending);
    assert.deepEqual(cadence.push(start + .25), pending);
    assert.deepEqual(cadence.push(start + .5), {hz:4, slow:true});
  }
  cadence.reset();
  assert.deepEqual(cadence.push(.75), pending);
});

test('duplicate or invalid frame times do not add intervals or change the estimate', () => {
  const cadence = new Cadence();
  cadence.push(0);
  cadence.push(.125);
  for (const time of [.125, NaN, Infinity, -1, null]) assert.deepEqual(cadence.push(time), pending);
  const measured = {hz:8, slow:false};
  assert.deepEqual(cadence.push(.25), measured);
  for (const time of [.25, NaN, -Infinity, -1]) assert.deepEqual(cadence.push(time), measured);
  assert.deepEqual(cadence.push(.375), measured);
});
