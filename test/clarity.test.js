import test from 'node:test';
import assert from 'node:assert/strict';
import {LiveClarity, sharpen} from '../clarity.js';

const frame = {width:3,height:1,data:Uint8ClampedArray.from([0,150,0].flatMap(n=>[n,n,n,255]))};

test('live intensity is bounded and independent of the source pixels', () => {
  const copy = frame.data.slice();
  assert.deepEqual(sharpen(frame,0),copy);
  assert.equal(sharpen(frame,50)[4],168);
  assert.equal(sharpen(frame,100)[4],186);
  assert.deepEqual(frame.data,copy);
  const single = {width:1,height:1,data:copy.slice(4,8)};
  assert.deepEqual(sharpen(single,100),single.data);
});

test('live display bypasses processing for original and recovers on GPU loss', () => {
  const source = {width:3,height:1,getContext:() => ({getImageData:()=>frame})};
  let drawn, attempts = 0;
  const ctx = {drawImage(value){ drawn = value; }, createImageData:() => ({data:new Uint8ClampedArray(12)}),
    putImageData(value){ drawn = value.data; }};
  const live = new LiveClarity(() => () => {
    if (++attempts===1) return 'GPU';
    throw Error('lost');
  });
  assert.match(live.draw(source,ctx,0),/Original/);
  assert.equal(drawn,source);
  assert.equal(live.draw(source,ctx,100),'GPU');
  assert.match(live.draw(source,ctx,50),/CPU/);
  assert.deepEqual(drawn,sharpen(frame,50));
  assert.match(live.draw(source,ctx,100),/CPU/);
  assert.equal(attempts,2);
  assert.match(new LiveClarity(()=>null).draw(source,ctx,100),/CPU/);
  assert.equal(frame.data[4],150);
});
