import test from 'node:test';
import assert from 'node:assert/strict';
import {openCamera} from '../app.js';
import {Detector} from '../detector.js';
import {Framing, cropFor, drawVideoFrame, pointInImage, cameraZoom} from '../zoom.js';
import {signalRegion} from '../detail.js';

test('zoom crops the decoded video before scaling and never reads outside it', () => {
  for (const [width, height] of [[3840,2160], [1080,1920], [641,481], [8,6]]) {
    for (const zoom of [1,1.25,4,8,12,100]) for (const x of [-1,.5,1.5]) for (const y of [0,.5,1]) {
      const crop = cropFor(width, height, zoom, x, y);
      assert.ok(crop.w > 0 && crop.h > 0);
      assert.ok(crop.x >= 0 && crop.x + crop.w <= width);
      assert.ok(crop.y >= 0 && crop.y + crop.h <= height);
    }
  }
  const video = {videoWidth:3840, videoHeight:2160};
  const crop = cropFor(3840,2160,15,1,1);
  assert.deepEqual(crop, {x:3520,y:1980,w:320,h:180});
  assert.deepEqual(cropFor(3840,2160,-1), {x:0,y:0,w:3840,h:2160});
  const canvas = {width:960,height:540};
  let draw;
  drawVideoFrame(canvas, {drawImage:(...args) => { draw = args; }}, video, crop);
  assert.deepEqual(draw, [video,3520,1980,320,180,0,0,960,540]);
});

test('portrait and landscape letterboxing, overview and relative tap coordinates', () => {
  for (const width of [393,412]) {
    const box = {left:20,top:60,width,height:width};
    const tall = {width:540,height:960}, wide = {width:960,height:540};
    assert.equal(pointInImage(box,tall,21,60+width/2),null);
    assert.equal(pointInImage(box,wide,20+width/2,61),null);
    assert.deepEqual(pointInImage(box,tall,20+width/2,60+width/4), {x:.5,y:.25});
    assert.deepEqual(pointInImage(box,wide,20+width/4,60+width/2), {x:.25,y:.5});
  }
  const f = new Framing(() => {});
  f.resize(1200,900);
  f.focus({x:1,y:0});
  assert.equal(f.zoom,3);
  assert.deepEqual(f.crop,{x:800,y:0,w:400,h:300});
  f.focus({x:0,y:1});
  assert.deepEqual(f.crop,{x:600,y:150,w:400,h:300});
  f.focus({x:0,y:1},true);
  assert.deepEqual(f.crop,{x:0,y:600,w:400,h:300});
  f.set(1);
  f.set(12);
  assert.deepEqual(f.crop,{x:550,y:413,w:100,h:75});
  f.resize(900,1200);
  assert.deepEqual(f.crop,{x:0,y:0,w:900,h:1200});
});

test('reframing cannot finish the previous hold even for identical arm coordinates', () => {
  const pose = {crown:[200,150],span:100,shoulders:[[150,230],[250,230]],
    arms:[[164,140],[236,140],[224,85],[176,85]]};
  let detector;
  const f = new Framing(() => { detector = new Detector(); });
  f.resize(1920,1080);
  for (let i=0;i<48;i++) {
    if (i===11) f.set(3);
    if (i===22) f.focus({x:0,y:0},true);
    if (i===33) f.resize(1080,1920);
    f.resize(f.width,f.height);
    assert.equal(detector.observe([pose],i/10).event,i===45);
  }
});

test('zoom does not repeat an already signalled X or carry partial progress', () => {
  const base={crown:[480,250],span:90,shoulders:[[435,322],[525,322]],
    arms:[[445,240],[515,240],[502,190],[458,190]]};
  const scale=([x,y])=>[480+2*(x-480),270+2*(y-270)];
  const closer={crown:scale(base.crown),span:180,shoulders:base.shoulders.map(scale),arms:base.arms.map(scale)};
  for (const last of [9,15]) {
    let detector=new Detector(), count=0;
    const f=new Framing(prev=>{detector=detector.reframed(prev,f.crop,960,540)});
    f.resize(1920,1080);
    for(let i=0;i<=last;i++) count+=detector.observe([base],i/10).events.length;
    assert.equal(count,last===15 ? 1 : 0);
    f.set(2);
    assert.equal(f.focus({x:.5,y:.5}),false);
    for(let i=1;i<=26;i++) {
      count+=detector.observe([closer],(last+i)/10).events.length;
      assert.equal(count,last===15 || i>=13 ? 1 : 0);
    }
  }
});

test('taps against the same physical crop boundary never restart the hold',()=>{
  let changes=0;
  const f=new Framing(()=>changes++);
  f.resize(1920,1080);
  f.setIndividual(true);
  f.focus({x:.05,y:.5},true);
  const old=f.crop, count=changes;
  assert.equal(f.focus({x:.10,y:.5},true),false);
  assert.deepEqual(f.crop,old);
  assert.equal(changes,count);
});

test('a new resolution in the same stream reprojects an individual latch, a new source clears it',()=>{
  let d=new Detector(), monitor;
  const f=new Framing(prev=>{
    d=prev ? d.reframed(prev,f.crop,monitor.width,monitor.height,f.monitor) : new Detector();
    monitor=f.monitor;
  });
  f.resize(1920,1080);
  f.setIndividual(true);
  const p={crown:[360,350],span:160,shoulders:[[280,478],[440,478]],
    arms:[[304,334],[416,334],[399,245],[321,245]]};
  for(let i=0;i<15;i++) d.observe([p],i/10);
  assert.equal(d.tracks[0].latched,true);
  f.resize(1280,720);
  assert.equal(d.tracks.length,1);
  assert.equal(d.tracks[0].latched,true);
  assert.equal(d.tracks[0].x,f.monitor.width/2);
  assert.ok(Math.abs(d.tracks[0].y-350*f.monitor.height/960)<1e-8);
  f.resize(0,0);
  f.resize(1280,720);
  assert.equal(d.tracks.length,0);
});

test('individual framing preserves vertical reach and maps only the analysed strip', () => {
  const f=new Framing(()=>{});
  f.resize(3840,2160);
  assert.equal(f.setIndividual(true),true);
  assert.deepEqual(f.crop,{x:1110,y:0,w:1620,h:2160});
  assert.deepEqual(f.monitor,{width:720,height:960});
  f.focus({x:1,y:.3},true);
  assert.deepEqual(f.crop,{x:2220,y:0,w:1620,h:2160});
  let drawn;
  const canvas={};
  drawVideoFrame(canvas,{drawImage(...a){drawn=a.slice(1)}},{videoWidth:3840,videoHeight:2160},f.crop,true);
  assert.deepEqual(drawn,[2220,0,1620,2160,0,0,720,960]);
  f.set(2,.5,.5);
  assert.deepEqual(f.crop,{x:1515,y:540,w:810,h:1080});
  assert.equal(f.setIndividual(false),true);
  assert.deepEqual(f.crop,{x:0,y:0,w:3840,h:2160});
  f.resize(1080,1920);
  assert.equal(f.setIndividual(true),false);
  assert.deepEqual(f.crop,{x:0,y:0,w:1080,h:1920});
});

test('changing the display aspect cannot duplicate the same X',()=>{
  const base={crown:[480,250],span:90,shoulders:[[435,322],[525,322]],
    arms:[[445,240],[515,240],[502,190],[458,190]]};
  const move=([x,y])=>[(x-480)*960/540+360,y*960/540];
  const portrait={crown:move(base.crown),span:160,shoulders:base.shoulders.map(move),arms:base.arms.map(move)};
  let d=new Detector(), count=0;
  for(let i=0;i<15;i++) count+=d.observe([base],i/10).events.length;
  assert.equal(count,1);
  d=d.reframed(cropFor(1920,1080),{x:555,y:0,w:810,h:1080},960,540,{width:720,height:960});
  for(let i=15;i<35;i++) count+=d.observe([portrait],i/10).events.length;
  assert.equal(count,1);
});

test('signal region maps back to native coordinates and clips to the chosen area', () => {
  const crop = {x:300,y:150,w:320,h:180};
  const roi = signalRegion(crop,{width:960,height:540},[[0,530],[240,540],[230,300],[0,300]]);
  assert.equal(roi.x,300);
  assert.equal(roi.y + roi.h,330);
  assert.ok(roi.y >= 150 && roi.y <= 250 && roi.w >= 80 && roi.w < 320);
});

test('only unsupported resizeMode gets a softer request with the same device', async () => {
  const calls = [];
  const media = {async getUserMedia(request) {
    calls.push(request);
    if (calls.length === 1) throw {name:'OverconstrainedError',constraint:'resizeMode'};
    return 'stream';
  }};
  assert.equal(await openCamera(media,'chosen'),'stream');
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].video,{deviceId:{exact:'chosen'},height:{ideal:2160},resizeMode:{ideal:'none'}});
  for (const error of [{name:'NotAllowedError'},{name:'OverconstrainedError',constraint:'deviceId'},
    {name:'OverconstrainedError',constraint:'resizeMode'}]) {
    let attempts = 0;
    await assert.rejects(openCamera({async getUserMedia() { attempts++; throw error; }},'user',
      () => error.constraint !== 'resizeMode'), error);
    assert.equal(attempts,1);
  }
});

test('camera zoom needs a usable range and readback from the device', () => {
  const range = {min:1,max:4,step:.5};
  const track = {applyConstraints(){},getCapabilities:() => ({zoom:range})};
  assert.equal(cameraZoom(track),null);
  track.getSettings = () => ({zoom:8});
  assert.equal(cameraZoom(track),null);
  track.getSettings = () => ({zoom:2});
  assert.deepEqual(cameraZoom(track),{...range,value:2});
  track.getCapabilities = () => { throw Error('unavailable'); };
  assert.equal(cameraZoom(track),null);
});
