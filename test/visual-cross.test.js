import test from 'node:test';
import assert from 'node:assert/strict';
import {visualCross} from '../visual-cross.js';
import {sleevePose,SleeveReview} from '../sleeve-review.js';
import {upperArms} from '../hands.js';
import {distance, features} from '../geometry.js';

test('long sleeves need a matching wrist, one body and sustained visual support',()=>{
  for (const fabric of [[23,99,228],[12,15,20]]) {
    const s=scene(), {frame,pose,wrists}=s;
    sleeves(s,fabric,.22,13);
    const raw={canvas:frame,getImageData:()=>frame};
    assert.equal(sleevePose([pose],raw),null,'two edges alone cannot verify the pose');
    const joint=([x,y])=>({x:x/frame.width,y:y/frame.height,visibility:.88,presence:1});
    pose[15]=joint(wrists[1]);
    assert.equal(sleevePose([pose],raw),null,'wrong wrist');
    pose[15]=joint(wrists[0]);
    assert.equal(sleevePose([pose,pose],raw),null,'more than one body');
    assert.equal(upperArms([pose],frame).length,1);
    assert.ok(sleevePose([pose],raw));
    const review=new SleeveReview(), hits=[];
    for (let i=0;i<24;i++) if (review.observe([pose],raw,i/10,false)) hits.push(i);
    assert.deepEqual(hits,[12]);
    review.reset();
    for (let i=0;i<24;i++) assert.equal(review.observe([pose],raw,i/10,true),null);
  }
});

// Draw a round-ended stroke directly into an RGBA buffer.
function stroke({width, height, data}, [ax,ay], [bx,by], radius, rgb) {
  const dx=bx-ax, dy=by-ay;
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const t=Math.max(0, Math.min(1, ((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy)));
    const r=typeof radius==='function' ? radius(t) : radius;
    if ((x-ax-t*dx)**2 + (y-ay-t*dy)**2 <= r**2) {
      data.set(typeof rgb==='function' ? rgb(x,y,t) : rgb, 4*(y*width+x));
    }
  }
}

function scene({width=360, height=300, span=150, lift=0}={}) {
  const data=new Uint8ClampedArray(width*height*4);
  for (let i=0;i<data.length;i+=4) data.set([42,52,61,255],i);
  const frame={width,height,data}, pose=[];
  const point=(x,y)=>[width/2+x*span, height*.76-(y+lift)*span];
  const shoulders=[point(.5,-lift),point(-.5,-lift)];
  const elbows=[point(.37,.32),point(-.37,.32)];
  const wrists=[point(-.31,1.05),point(.31,1.05)];
  [...shoulders,...elbows].forEach(([x,y],i)=>{
    pose[11+i]={x:x/width,y:y/height,visibility:.92};
  });
  function draw(ends=wrists, thickness=.17) {
    ends.forEach((p,i)=>stroke(frame,elbows[i],p,span*thickness/2,[198,141,108]));
  }
  return {frame,pose,shoulders,elbows,wrists,span,point,draw};
}

// Opaque fabric from shoulder to cuff, with folds, fine knit and a taper.
// The paint function runs only inside the silhouette. No hands are drawn.
function sleeves({frame,shoulders,elbows,span,wrists},color,diameter,texture,ends=wrists) {
  ends.forEach((end,i)=>{
    const cloth=(x,y,t)=>{
      const shade=texture*(.55*Math.sin(1.2*x+.6*y)+.45*Math.cos(44*t+i));
      return color.map(channel=>channel+shade);
    };
    const radius=span*diameter/2;
    stroke(frame,shoulders[i],elbows[i],radius,cloth);
    stroke(frame,elbows[i],end,t=>radius*(1-.28*t),cloth);
  });
}

for (const [label,color,diameter,texture] of [
  ['blue',[23,99,228],.22,52],
  ['black',[12,15,20],.19,13],
  ['white',[236,237,239],.3,25],
  ['green',[17,185,108],.14,40],
]) test(`tracks the measured cuffs of opaque ${label} long sleeves`,()=>{
  const s=scene();
  sleeves(s,color,diameter,texture);
  const result=visualCross(s.frame,s.pose);
  assert.ok(result);
  for (const i of [0,1]) assert.ok(distance(result.arms[i+2],s.wrists[i])<.13*s.span);
});

test('knit texture at different scales does not truncate the observed forearm',()=>{
  for (const span of [72,105,150,185]) {
    const s=scene({span,width:480,height:410});
    sleeves(s,[23,99,228],.26,52);
    const result=visualCross(s.frame,s.pose);
    assert.ok(result,`span ${span}`);
    for (const i of [0,1]) assert.ok(distance(result.arms[i+2],s.wrists[i])<.1*span,`span ${span}`);
  }
});

test('one sleeve plus a background stripe and a diagonal lattice cannot supply an X',()=>{
  const s=scene(), {frame,pose,span,wrists,point}=s;
  sleeves(s,[239,232,248],.22,23,[wrists[0]]);
  stroke(frame,point(-.88,-.2275),wrists[1],span*.09,[80,125,179]);
  assert.equal(visualCross(frame,pose),null,'single stripe behind elbow');

  for (const size of [25,27,34,47,60,79]) {
    const {frame,pose}=scene();
    for (let y=0;y<frame.height;y++) for (let x=0;x<frame.width;x++) {
      if ((x+y)%size<size*.4 || (x-y+frame.height*size)%size<size*.4) {
        frame.data.set([24,153,242],4*(x+y*frame.width));
      }
    }
    assert.equal(visualCross(frame,pose),null,`lattice spacing ${size}`);
  }
});

test('opaque sleeves in a V or clap on a busy background are not a cross',()=>{
  for (const spread of [.78,0,-.035]) {
    const s=scene(), {frame,pose,point}=s;
    for (let x=0;x<frame.width;x+=27) {
      stroke(frame,[x,0],[x-24,frame.height],6,[127,145,151]);
    }
    sleeves(s,[23,99,228],.26,52,[point(spread,1),point(-spread,1)]);
    assert.equal(visualCross(frame,pose),null,`spread ${spread}`);
  }
});

test('abstains when opaque sleeves blend into the background or resolution is insufficient',()=>{
  const faint=scene();
  sleeves(faint,[44,55,60],.23,4);
  assert.equal(visualCross(faint.frame,faint.pose),null);
  const tiny=scene({span:45});
  sleeves(tiny,[233,240,240],.22,5);
  assert.equal(visualCross(tiny.frame,tiny.pose),null);
});

test('face-level X from pixels without wrist landmarks, in elbow order',()=>{
  const {frame,pose,elbows,shoulders,span,draw,wrists}=scene();
  draw();
  const result=visualCross(frame,pose);
  assert.ok(result && result.strength>0 && result.strength<=1);
  for (let i=0;i<2;i++) {
    assert.ok(distance(result.arms[i],elbows[i])<1);
    assert.ok(distance(result.arms[i+2],wrists[i])<.1*span);
  }
  const f=features({arms:result.arms,shoulders,span,crown:[180,108],inferredHead:true});
  assert.ok(f.candidate);
  assert.equal(f.level,'head');
});

test('requires four branches and an actual crossing, even if pose wrists suggest X',()=>{
  const {frame,pose,elbows,wrists,span,point}=scene();
  wrists.forEach(([x,y],i)=>{ pose[15+i]={x:x/frame.width,y:y/frame.height,visibility:1}; });
  const rgb=[208,159,118];
  assert.equal(visualCross(frame,pose),null);
  for (const [label,ends] of [
    ['single diagonal',[wrists[0]]],
    ['V',[point(.8,1),point(-.8,1)]],
    ['clap',[point(0,1.1),point(0,1.1)]],
    ['touching tips',[point(-.035,.74),point(.035,.74)]],
  ]) {
    const copy={...frame,data:frame.data.slice()};
    ends.forEach((p,i)=>stroke(copy,elbows[i],p,.095*span,rgb));
    assert.equal(visualCross(copy,pose),null,label);
  }
  wrists.forEach((p,i)=>{
    const along=t=>p.map((v,k)=>elbows[i][k]+t*(v-elbows[i][k]));
    stroke(frame,elbows[i],along(.32),.075*span,rgb);
    stroke(frame,along(.74),p,.075*span,rgb);
  });
  assert.equal(visualCross(frame,pose),null,'four disconnected strokes');
});

test('repeating high-contrast background is not a pair of continuous arms',()=>{
  const {frame,pose}=scene({width:400,height:320,span:155});
  for (const size of [16,24,30]) {
    for (let y=0;y<frame.height;y++) for (let x=0;x<frame.width;x++) {
      const shade=(Math.floor((x+2)/size)+Math.floor(y/size))%2*180;
      const i=4*(y*frame.width+x);
      frame.data.fill(shade,i,i+3);
    }
    assert.equal(visualCross(frame,pose),null);
  }
});

test('overhead X on a textured background with noise, two sleeve colours and imprecise elbows',()=>{
  const {frame,pose,span,elbows,wrists,shoulders,point}=scene({width:540,height:960,span:280,lift:.46});
  for (let x=0;x<frame.width;x+=38) {
    stroke(frame,[x,0],[x,frame.height],9,[128,145,157]);
  }
  stroke(frame,elbows[0],wrists[0],.11*span,[192,142,107]);
  stroke(frame,elbows[1],wrists[1],.085*span,[25,28,21]);
  let state=42;
  for (let i=0;i<frame.data.length;i++) {
    if (i%4===3) continue;
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    frame.data[i]+=40*(state/2**32-.5);
  }
  pose[13].x+=.05*span/frame.width;
  pose[14].y+=.03*span/frame.height;
  const result=visualCross(frame,pose);
  assert.ok(result);
  const f=features({arms:result.arms,shoulders,span,crown:point(0,.34),inferredHead:true});
  assert.ok(f.candidate);
  assert.equal(f.level,'above');
});

test('rejects thin lines, missing anchors, a low cross and long background stripes',()=>{
  const {frame,pose,draw,point,elbows,wrists,span}=scene();
  draw(wrists,.035);
  assert.equal(visualCross(frame,pose),null);
  draw();
  assert.equal(visualCross(frame,[]),null);
  assert.equal(visualCross(frame,{...pose,13:{...pose[13],visibility:.1}}),null);
  assert.equal(visualCross(frame,{...pose,11:{...pose[11],presence:.05}}),null);
  assert.equal(visualCross(frame,{...pose,14:{...pose[14],y:NaN}}),null);
  assert.equal(visualCross({...frame,data:new Uint8ClampedArray(4)},pose),null);
  const low=scene({lift:-.6});
  low.draw();
  assert.equal(visualCross(low.frame,low.pose),null);
  // Two stripes extending through and well beyond the elbow landmarks.
  for (const i of [0,1]) {
    const side=i ? -1 : 1;
    stroke(frame,point(side*.88,-.2275),elbows[i],span*.085,[198,141,108]);
  }
  assert.equal(visualCross(frame,pose),null);
});

test('mirrored landmarks preserve anatomical order and endpoints follow the image',()=>{
  const {frame,pose,elbows,span,point,draw}=scene({width:480,height:270,span:120});
  [pose[11],pose[12]]=[pose[12],pose[11]];
  [pose[13],pose[14]]=[pose[14],pose[13]];
  // Two same-side pose wrists. Neither swapping nor copying them recovers the image.
  pose[15]={x:.35,y:.34,visibility:1};
  pose[16]={x:.65,y:.34,visibility:1};
  const original=structuredClone(pose);
  for (const [x,y] of [[.23,.84],[.41,1.22]]) {
    const ends=[point(-x,y),point(x,y)];
    const blank=frame.data.slice();
    draw(ends);
    const result=visualCross(frame,pose);
    assert.ok(result);
    for (let i=0;i<2;i++) {
      assert.ok(distance(result.arms[i],elbows[1-i])<1);
      assert.ok(distance(result.arms[i+2],ends[1-i])<.1*span);
    }
    assert.deepEqual(pose,original);
    frame.data.set(blank);
  }
});

test('one thick forearm crossing a narrow background strip is insufficient',()=>{
  const {frame,pose,elbows,wrists,span}=scene();
  stroke(frame,elbows[0],wrists[0],.125*span,[164,143,124]);
  stroke(frame,elbows[1],wrists[1],.045*span,[117,96,12]);
  assert.equal(visualCross(frame,pose),null);
});

test('a shorter X detached from both elbows cannot supply the pose wrists',()=>{
  const {frame,pose,elbows,wrists,span}=scene();
  for (const i of [0,1]) {
    const start=elbows[i].map((v,j)=>v+.24*(wrists[i][j]-v));
    stroke(frame,start,wrists[i],.065*span,[170,130,110]);
  }
  assert.equal(visualCross(frame,pose),null);
});
