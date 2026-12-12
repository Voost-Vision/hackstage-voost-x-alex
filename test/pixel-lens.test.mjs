import test from 'node:test';
import assert from 'node:assert/strict';
import {PixelAlert} from '../pixel-alert.js';

function monitor(t,width=800,height=450) {
  const elements=[], paints=[], animations=[];
  function createElement(tag) {
    const node={tag,style:{},children:[],
      setAttribute(key,value) { this[key]=value; },
      append(...nodes) {
        this.children.push(...nodes);
        for (const n of nodes) n.parentElement=this;
      },
      animate(frames,options) {
        const run={frames,options,cancel(){ this.cancelled=true; }};
        animations.push(run);
        return run;
      },
      getContext() {
        return {putImageData(image,...args) { paints.push({image,args}); }};
      }};
    elements.push(node);
    return node;
  }
  const screen=createElement('div');
  screen.clientWidth=width;
  screen.clientHeight=height;
  const document={querySelector:q=>q==='.screen' ? screen : null,createElement};
  globalThis.document=document;
  t.after(()=>{ delete globalThis.document; });
  return {screen,paints,animations,elements,byId:id=>elements.find(n=>n.id===id)};
}

// Cadru RGBA sintetic. Banda verticală oferă contrast sub X.
function sample(id=1,x=80,y=48,s=40,width=320,height=180) {
  const data=new Uint8ClampedArray(width*height*4);
  for (let j=y;j<height;j++) for (let i=x-s/4;i<x+s/4;i++) {
    data.set([190,190,190,255],4*(j*width+i));
  }
  data[0]=id;
  const r=s/2;
  const cross={x,y,s,quality:1,points:[[x-r,y+r],[x+r,y+r],[x+r,y-r],[x-r,y-r]]};
  return {frame:{width,height,data},cross};
}

test('Primul X peste 65 apare în lupă înaintea confirmării, direct din cadrul brut',t=>{
  const ui=monitor(t);
  const a=sample(), b=sample(2);
  let score=65;
  const detector=new PixelAlert(()=>[a.cross],()=>score);
  t.after(()=>detector.reset());
  assert.deepEqual(detector.observe(a.frame,0).active,[]);
  assert.equal(ui.paints.length,0);
  score=66;
  const result=detector.observe(b.frame,80);
  assert.equal(result.active.length,1);
  assert.equal(result.events.length,0);
  assert.equal(ui.paints.length,1);
  assert.equal(ui.paints[0].image,b.frame);
  assert.equal(ui.byId('pixelLens').hidden,false);
  assert.match(ui.byId('pixelLensLabel').textContent,/×.*66\/100/);
});

test('Clipirea arată pixeli noi fără scor vechi, iar cadrele repetate nu prelungesc lupa',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const ui=monitor(t), first=sample(), next=sample(2);
  let found=[first.cross];
  const detector=new PixelAlert(()=>found,()=>88);
  detector.observe(first.frame,0);
  const lens=ui.byId('pixelLens');
  assert.equal(lens.hidden,false);
  found=[];
  t.mock.timers.tick(100);
  detector.observe(next.frame,100);
  assert.equal(lens.hidden,false);
  assert.equal(ui.paints.at(-1).image,next.frame);
  assert.doesNotMatch(ui.byId('pixelLensLabel').textContent,/88/);
  detector.observe(next.frame,200);
  detector.observe(sample(3).frame,150);
  assert.equal(ui.paints.length,2);
  t.mock.timers.tick(225);
  assert.equal(lens.hidden,true);
  assert.equal(ui.byId('pixelLensImage').width,0);
  assert.equal(ui.byId('pixelLensLabel').textContent,'');
});

test('Intrare scurtă, urmărire lină, pauză imediată și un singur canvas la reactivare',t=>{
  const ui=monitor(t), first=sample(), next=sample(2,88);
  let reduced=false;
  globalThis.matchMedia=query=>({matches:query==='(prefers-reduced-motion: reduce)' && reduced});
  t.after(()=>{ delete globalThis.matchMedia; });
  let p=first.cross;
  const enable=()=>new PixelAlert(()=>[p],()=>84);
  const a=enable();
  a.observe(first.frame,0);
  assert.equal(ui.animations.length,1);
  assert.ok(ui.animations[0].options.duration<=250);
  const x1=ui.paints[0].args[2];
  p=next.cross;
  a.observe(next.frame,80);
  const x2=ui.paints[1].args[2];
  assert.ok(x2>x1 && x2<x1+8);
  assert.equal(ui.animations.length,1);
  assert.equal(parseFloat(ui.byId('pixelLensTarget').style.left),88*2.5);
  a.reset();
  assert.equal(ui.byId('pixelLens').hidden,true);
  assert.equal(ui.animations[0].cancelled,true);
  assert.equal(ui.byId('pixelLensImage').width,0);
  reduced=true;
  const b=enable();
  b.observe(next.frame,0);
  assert.equal(ui.byId('pixelLens').hidden,false);
  assert.equal(ui.animations.length,1);
  assert.equal(ui.elements.filter(node=>node.tag==='canvas').length,1);
  assert.equal(ui.paints.at(-1).args[2],x1+8);
  b.observe(null,30);
  assert.equal(ui.byId('pixelLens').hidden,true);
});

test('Reperul și decupajul respectă contain, inclusiv în portret și la marginile sursei',t=>{
  const ui=monitor(t);
  for (const [w,h,width,height,x,y] of [
    [800,450,180,320,26,72], [393,491,180,320,154,250],
    [412,232,320,180,292,9], [365,456,320,180,20,145],
    [320,180,320,180,160,90], [740,600,320,180,159,91]
  ]) {
    Object.assign(ui.screen,{clientWidth:w,clientHeight:h});
    const {frame,cross}=sample(1,x,y,24,width,height);
    const detector=new PixelAlert(()=>[cross],()=>100);
    const copy=frame.data.slice();
    assert.equal(detector.observe(frame,0).active.length,1);
    assert.deepEqual(frame.data,copy);
    const scale=Math.min(w/width,h/height);
    const sx=w/2+(x-width/2)*scale, sy=h/2+(y-height/2)*scale;
    const target=ui.byId('pixelLensTarget').style;
    assert.ok(Math.abs(parseFloat(target.left)-sx)<.01);
    assert.ok(Math.abs(parseFloat(target.top)-sy)<.01);
    const box=ui.byId('pixelLensBox').style;
    const size=parseFloat(box.width), left=parseFloat(box.left), top=parseFloat(box.top);
    assert.equal(box.width,box.height);
    assert.ok(size>=96 && left>=0 && top>=0 && left+size<=w && top+size<=h);
    assert.equal(left+size/2>w/2,sx<w/2);
    assert.equal(top+size/2>h/2,sy<h/2);
    assert.ok(sx<left || sx>left+size || sy<top || sy>top+size);
    const [dx,dy,u,v,r,k]=ui.paints.at(-1).args;
    assert.ok(u>=0 && v>=0 && u+r<=width && v+k<=height);
    assert.equal(r,k);
    assert.equal(dx+u,0);
    assert.equal(dy+v,0);
    const mark=ui.byId('pixelLensMark').style;
    assert.equal(parseFloat(mark.left),(x-u)*size/r);
    assert.equal(parseFloat(mark.top),(y-v)*size/r);
    const zoom=size/(scale*r);
    assert.ok(zoom>1);
    assert.equal(ui.byId('pixelLensLabel').textContent,zoom.toFixed(1).replace('.',',')+'× · 100/100');
    assert.equal(ui.byId('pixelLens').style.pointerEvents,'none');
    detector.reset();
  }
});

test('Fără DOM, lupa rămâne inertă și confirmarea se păstrează la al treilea cadru',()=>{
  const {cross}=sample();
  const detector=new PixelAlert(()=>[cross],()=>90);
  for (const i of [1,2,3]) {
    const {active,events}=detector.observe(sample(i).frame,80*i);
    assert.equal(active.length,1);
    assert.equal(events.length,i===3 ? 1 : 0);
  }
  detector.reset();
});
