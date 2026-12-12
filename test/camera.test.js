import test from 'node:test';
import assert from 'node:assert/strict';
import {cameraConstraints,drawVideoFrame} from '../app.js';

test('camera requests a high native resolution without imposing a landscape shape', () => {
  for (const id of ['user','environment','selected-camera']) {
    const {audio,video} = cameraConstraints(id);
    assert.equal(audio,false);
    assert.deepEqual(video.resizeMode,{exact:'none'});
    assert.ok(video.height.ideal>=1080);
    assert.equal(video.height.exact,undefined);
    assert.equal(video.width,undefined);
    assert.equal(video.aspectRatio,undefined);
    if (id==='selected-camera') assert.deepEqual(video.deviceId,{exact:id});
    else assert.deepEqual(video.facingMode,{ideal:id});
  }
});

test('all source pixels fit the canvas in 4:3, portrait and landscape after rotation', () => {
  const classes = new Map();
  const canvas = {parentElement:{classList:{toggle:(name,on) => classes.set(name,on)}}};
  for (const [videoWidth,videoHeight,width,height] of [
    [1440,1080,960,720],[1080,1440,720,960],[1080,1920,540,960],[1920,1080,960,540],[640,480,640,480],
  ]) {
    const video = {videoWidth,videoHeight};
    let drawn;
    drawVideoFrame(canvas,{drawImage:(...args) => { drawn=args; }},video);
    assert.deepEqual([canvas.width,canvas.height],[width,height]);
    assert.equal(classes.get('portrait'),height>width);
    assert.deepEqual(drawn,[video,0,0,width,height]);
  }
});
