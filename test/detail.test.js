import test from 'node:test';
import assert from 'node:assert/strict';
import {trainDetail, patches} from '../train-detail.js';
import {filters} from '../detail-weights.js';
import {upscale, maxDetail} from '../detail-model.js';
import {DetailPanel} from '../detail.js';

test('procedural training reproduces every coefficient', () => {
  assert.deepEqual(trainDetail(),filters);
});

test('2× preserves flat colour at the borders, bounds input and leaves it untouched', () => {
  const rgba = [17,143,212,255];
  for (const [width,height] of [[1,1],[1,7],[9,1],[4,3],[3,4]]) {
    const data = Uint8ClampedArray.from(Array(width*height).fill(rgba).flat());
    const original = data.slice();
    const out = upscale({width,height,data},filters);
    assert.deepEqual(data,original);
    assert.deepEqual(out,Uint8ClampedArray.from(Array(width*height*4).fill(rgba).flat()));
  }
  assert.throws(() => upscale({width:maxDetail+1,height:1,data:[]},filters), RangeError);
  assert.throws(() => upscale({width:1,height:1,data:[]},filters), RangeError);
});

test('four learned subpixels beat bilinear interpolation on new procedural patches', () => {
  let modelError = 0, linearError = 0;
  for (const {coarse, target} of patches(3501, 2000)) {
    const data = Uint8ClampedArray.from(coarse.flatMap(x => [x,x,x,255]));
    const out = upscale({width:3,height:3,data},filters);
    for (let p=0;p<4;p++) {
      const x = p%2 ? 1 : -1, y = p<2 ? -3 : 3;
      const linear = (coarse[4]*9 + coarse[4+x]*3 + coarse[4+y]*3 + coarse[4+x+y])/16;
      const predicted = out[4 * (14 + p%2 + 6*(p>>1))];
      modelError += (predicted - target[p])**2;
      linearError += (linear - target[p])**2;
    }
  }
  assert.ok(modelError < linearError);
});

test('2× detail strength blends learned residuals with bilinear interpolation', () => {
  const data = Uint8ClampedArray.from([0,40,130,50,180,220,10,5,80].flatMap(n => [n,n,n,255]));
  const frame = {width:3,height:3,data};
  const plain = upscale({...frame, clarity:0},filters);
  const model = upscale({...frame, clarity:100},filters);
  const half = upscale({...frame, clarity:50},filters);
  assert.equal(plain[4*14],Math.round((180*9+50*3+40*3)/16));
  assert.notDeepEqual(plain,model);
  assert.deepEqual(model,upscale(frame,filters));
  assert.ok(half.every((value,i) => Math.abs(value-(plain[i]+model[i])/2)<=1));
});

test('closing or replacing a comparison discards late results and cancels work', t => {
  const nodes = {};
  const byId = id => nodes[id] ??= {setAttribute(){}, replaceChildren(child){ this.child = child; },
    showModal(){ this.open = true; }, close(){ this.open = false; }};
  const panel = new DetailPanel(byId);
  const makeFrame = () => ({width:1,height:1,getContext:() => ({
    getImageData:() => ({data:new Uint8ClampedArray(4)})})});
  const previous = globalThis.Worker;
  globalThis.Worker = class {
    postMessage() {}
    terminate() { this.stopped = true; }
  };
  t.after(() => { panel.clear(); globalThis.Worker = previous; });
  panel.open(makeFrame(),'first');
  const first = panel.worker;
  const next = makeFrame();
  panel.open(next,'second');
  assert.equal(first.stopped,true);
  first.onmessage({data:{}});
  assert.equal(panel.view.child,next);
  assert.equal(panel.after.disabled,true);
  const second = panel.worker;
  panel.clear();
  second.onmessage({data:{}});
  assert.equal(second.stopped,true);
  assert.equal(panel.view.child,undefined);
  assert.equal(panel.original,null);
});
