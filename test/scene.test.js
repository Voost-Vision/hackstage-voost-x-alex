import test from 'node:test';
import assert from 'node:assert/strict';
import {drawScene} from '../scene.js';
import {Detector,markerPoses} from '../detector.js';

// Rasterize the marker strokes and their occluders without a browser.
// Only solid interior pixels can match the detector's exact colours.
function sampleScene(time) {
  const width=960, height=540, data=new Uint8ClampedArray(width*height*4);
  const inks = new Set(['#92acff','#48c8ff','#17162b','#ff35b5','#00eda4','#ffdc20',
    '#9df4ff','#173455','#edb18f','#171936','#202343']);
  function paint(x,y,u,v,r,ink) {
    if (!inks.has(ink)) return;
    const dx=u-x, dy=v-y, colour=parseInt(ink.slice(1),16);
    for (let j=Math.max(0,Math.floor(Math.min(y,v)-r)); j<Math.min(height,Math.max(y,v)+r); j++) {
      for (let i=Math.max(0,Math.floor(Math.min(x,u)-r)); i<Math.min(width,Math.max(x,u)+r); i++) {
        const a=i+.5-x, b=j+.5-y;
        const t=Math.max(0,Math.min(1,(a*dx+b*dy)/(dx*dx+dy*dy||1)));
        if (Math.hypot(a-dx*t,b-dy*t)>r-.3) continue;
        const k=4*(j*width+i);
        data[k]=colour>>16;
        data[k+1]=(colour>>8)&255;
        data[k+2]=colour&255;
      }
    }
  }
  drawScene({
    save(){}, restore(){}, setTransform(){}, fillRect(){}, closePath(){},
    createLinearGradient(){return {addColorStop(){}};},
    beginPath(){this.circle=null;},
    arc(x,y,r){this.circle=[x,y,x,y,r];},
    fill(){if (this.circle) paint(...this.circle,this.fillStyle);},
    moveTo(x,y){this.start=[x,y];},
    lineTo(x,y){this.end=[x,y];},
    stroke(){paint(...this.start,...this.end,this.lineWidth/2,this.strokeStyle);},
  },time);
  return markerPoses({width,height,data});
}

test('demo keeps both X positions connected and excludes V, applause, mixed arms and chest',()=>{
  for (const [time,level] of [[5,'above'],[11,null],[16,null],[24,null],[32,'above'],[42,null],[52,'head']]) {
    const detector=new Detector();
    const events=[];
    for(let i=0;i<=13;i++) events.push(...detector.observe(sampleScene(time+i/10),time+i/10).events);
    assert.deepEqual(events.map(e=>[e.time,e.level]),level ? [[time+1.2,level]] : [],String(time));
    if (level==='head') assert.equal(events[0].inferredHead,true);
  }
});

test('one continuous demo releases the overhead X before the face-level X',()=>{
  const detector=new Detector(), events=[];
  for(let i=0;i<=180;i++) {
    const time=46+i/20;
    events.push(...detector.observe(sampleScene(time),time).events);
  }
  assert.deepEqual(events.map(e=>e.level),['above','head']);
  assert.ok(events.every(e=>e.held>=1.2-1e-9));
  assert.equal(events[1].inferredHead,true);
});
