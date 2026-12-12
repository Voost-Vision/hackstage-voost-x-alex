import test from 'node:test';
import assert from 'node:assert/strict';
import {AnalysisResolution, analysisFrame, cropFor, drawVideoFrame, Framing, pointInImage} from '../zoom.js';
import {poseResult} from '../vision.js';
import {Detector} from '../detector.js';
import {signalRegion} from '../detail.js';
import {armChains} from '../hands.js';

test('transparent pixels cannot inherit a previously analysed sector',()=>{
  const video={videoWidth:1920,videoHeight:1080};
  const context={canvas:{width:960,height:540},globalCompositeOperation:'source-over',
    drawImage(){assert.equal(this.globalCompositeOperation,'copy');}};
  analysisFrame(video,cropFor(1920,1080,2,.75,.5),{width:960,height:540},context);
});

test('Pose gets the decoded frame up to UHD in either orientation, separately from the monitor', () => {
  const analysis = new AnalysisResolution();
  for (const [w,h] of [[3840,2160],[2160,3840],[1280,720],[720,1280],[640,480],[481,641]]) {
    const video = {videoWidth:w, videoHeight:h}, monitor = {};
    analysis.reset(cropFor(w,h));
    assert.deepEqual(analysis.size,{width:w,height:h});
    assert.equal(analysisFrame(video,analysis.crop,analysis.size),video);
    drawVideoFrame(monitor,{drawImage() {}},video);
    assert.equal(Math.max(monitor.width,monitor.height),Math.min(960,Math.max(w,h)));
    assert.equal(analysis.size.width,w);
    assert.equal(analysis.size.height,h);
  }
});

test('oversized sources fit both UHD edges and tiny zoom crops never upscale for analysis', () => {
  const analysis = new AnalysisResolution();
  let drawn;
  const ctx = {canvas:{},drawImage(...args) { drawn = args; }};
  for (const [w,h,zoom,width,height] of [
    [7680,4320,1,3840,2160], [4320,7680,1,2160,3840], [4096,2160,1,3840,2025],
    [4000,3000,1,2880,2160], [3000,4000,1,2160,2880], [3840,2160,12,320,180], [641,481,12,53,40],
  ]) {
    const video = {videoWidth:w,videoHeight:h}, crop = cropFor(w,h,zoom,.9,.8);
    for (const mode of ['auto','native']) {
      analysis.reset(crop,mode);
      assert.deepEqual(analysis.size,{width,height});
      assert.equal(analysisFrame(video,crop,analysis.size,ctx),ctx.canvas);
      assert.deepEqual(ctx.canvas,{width,height});
      assert.deepEqual(drawn,[video,crop.x,crop.y,crop.w,crop.h,0,0,width,height]);
    }
  }
});

test('auto requires a full sliding window with six times strictly over 125 ms at each step', () => {
  const analysis = new AnalysisResolution();
  analysis.reset(cropFor(2160,3840));
  for (const ms of [125,125,125,126,126,126,126,126]) assert.equal(analysis.record(ms),false);
  assert.deepEqual(analysis.size,{width:2160,height:3840});
  assert.equal(analysis.record(126),true);
  assert.deepEqual(analysis.size,{width:1080,height:1920});
  for (let i=0;i<7;i++) assert.equal(analysis.record(200),false);
  assert.equal(analysis.record(200),true);
  assert.deepEqual(analysis.size,{width:720,height:1280});
  for (let i=0;i<32;i++) assert.equal(analysis.record(200),false);
  assert.deepEqual(analysis.size,{width:720,height:1280});
  analysis.reset(cropFor(1600,1200));
  for (let i=0;i<8;i++) analysis.record(126);
  assert.deepEqual(analysis.size,{width:1280,height:960});
});

test('native stays fixed and new modes, source sizes and crops discard all slow samples', () => {
  const analysis = new AnalysisResolution();
  const framing = new Framing(() => analysis.reset(framing.crop));
  const slow = n => { for (let i=0;i<n;i++) analysis.record(180); };
  framing.resize(3840,2160);
  slow(8);
  assert.equal(analysis.size.width,1920);
  analysis.reset(framing.crop,'native');
  slow(32);
  assert.equal(analysis.size.width,3840);
  analysis.reset(framing.crop,'auto');
  slow(7);
  framing.set(1.5);
  slow(7);
  assert.equal(analysis.size.width,2560);
  framing.focus({x:.25,y:.6});
  slow(7);
  assert.equal(analysis.size.width,2560);
  framing.resize(2160,3840);
  slow(7);
  assert.equal(analysis.size.height,3840);
  analysis.reset(null);
  assert.equal(analysis.size,null);
  framing.resize(1280,720);
  slow(20);
  assert.deepEqual(analysis.size,{width:1280,height:720});
});

test('one continuous X survives scale changes, shared joints stay excluded and the detail follows the tap', () => {
  for (const [w,h] of [[3840,2160],[2160,3840]]) {
    const video = {videoWidth:w,videoHeight:h}, monitor = {}, detector = new Detector();
    const ctx = {canvas:{},drawImage() {}}, analysis = new AnalysisResolution();
    const framing = new Framing(() => analysis.reset(framing.crop));
    framing.resize(w,h);
    drawVideoFrame(monitor,ctx,video);
    const box = {left:20,top:40,width:monitor.width/2,height:monitor.height/2};
    framing.focus(pointInImage(box,monitor,20+box.width*.625,40+box.height*.625));
    framing.set(1.5);
    drawVideoFrame(monitor,ctx,video,framing.crop);
    const {width,height} = monitor;
    const pose = [], joints = [[-50,60],[50,60],[-36,-30],[36,-30],[24,-85],[-24,-85]];
    for (const [i,[x,y]] of joints.entries()) {
      pose[11+i] = {x:.5+x/width,y:.5+y/height,visibility:.99,presence:.99};
    }
    const events = [], sizes = new Set();
    for (let i=0;i<=40;i++) {
      if (i===26) analysis.reset(framing.crop,'native');
      const input = analysisFrame(video,analysis.crop,analysis.size,ctx);
      sizes.add(Math.max(input.width,input.height));
      const conflict = {16:pose[15]};
      assert.deepEqual(poseResult([pose,conflict],monitor).poses,[]);
      assert.equal(armChains([pose,conflict],monitor).length,1);
      const {poses} = poseResult([pose],monitor);
      events.push(...detector.observe(poses,i/10).events);
      analysis.record(130);
    }
    assert.deepEqual([...sizes],[2560,1920,1280]);
    assert.deepEqual(events.map(event=>event.time),[1.2]);
    const points = events[0].points;
    for (const [i,[x,y]] of points.entries()) {
      assert.ok(Math.abs(x-width/2-joints[i+2][0])<1e-8);
      assert.ok(Math.abs(y-height/2-joints[i+2][1])<1e-8);
    }
    const region = signalRegion(framing.crop,monitor,points);
    assert.ok(Math.abs(region.x + region.w/2 - w*.625) <= 1);
    assert.ok(region.y <= h*.625 - 85*framing.crop.h/height);
    assert.ok(region.y+region.h >= h*.625 - 30*framing.crop.h/height);
  }
});
