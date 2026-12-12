import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {PixelAlert} from '../pixel-alert.js';

export class PixelZoom {
  observe() { return []; }
  reset() {}
}

const event = (score=78) => ({score,points:[[15,36],[42,36],[42,9],[15,9]]});
const pixels = (value,width=64,height=48) =>
  ({width,height,data:new Uint8ClampedArray(width*height*4).fill(value)});

class ImageData {
  constructor(data,width,height) { Object.assign(this,{data,width,height}); }
}

function element(tag) {
  const el = {
    tag,children:[],dataset:{},setAttribute(){},
    append(...items) { this.children.push(...items); },
    prepend(item) { this.children.unshift(item); item.parent=this; },
    remove() { this.parent.children.splice(this.parent.children.indexOf(this),1); },
    showModal() { this.open=true; }, close() { this.open=false; this.onclose(); },
  };
  const ctx = {
    canvas:el, strokeRect() { el.marked=true; },
    drawImage(source) { el.value=source.value; },
    putImageData(frame) { assert.ok(frame instanceof ImageData); el.value=frame.data[0]; },
    getImageData() { return new ImageData(pixels(el.value).data,64,48); },
  };
  el.getContext=()=>ctx;
  return el;
}

const label = el => [el.textContent,...el.children.map(c=>typeof c==='string' ? c : label(c))].join(' ');
const photos = el => el.children.filter(c=>c.tag==='canvas' && !c.hidden).map(c=>c.value);

async function setup(t,{missing=false}={}) {
  const app = new URL('../app.js?pair='+encodeURIComponent(t.name),import.meta.url);
  // Expose just this monitor to the simulation, without booting the rest of the page.
  const hook=registerHooks({
    load(url,context,next) {
      const result=next(url,context);
      if (url!==app.href) return result;
      return {...result,source:result.source+'\nexport {pixelMonitor};'};
    },
    resolve(name,context,next) {
      if (name!=='./pixel-zoom.js' || context.parentURL!==app.href) return next(name,context);
      if (missing) throw Error('zoom missing');
      return {url:import.meta.url,shortCircuit:true};
    },
  });
  t.after(()=>hook.deregister());
  const {pixelMonitor}=await import(app);
  const ui={}, byId=id=>ui[id] ??= element(id);
  const browser={ImageData,window:new EventTarget(),location:{origin:'null'},document:{createElement:element}};
  Object.assign(globalThis,browser);
  t.after(()=>{
    window.dispatchEvent(new Event('pagehide'));
    for (const key of Object.keys(browser)) delete globalThis[key];
  });
  t.mock.timers.enable({apis:['setTimeout']});
  let events,results;
  const calls=[];
  t.mock.method(PixelAlert.prototype,'observe',()=>({events}));
  const resets=t.mock.method(PixelZoom.prototype,'reset');
  t.mock.method(PixelZoom.prototype,'observe',(frame,ms,received)=>{
    calls.push({frame,ms,events:received});
    return results;
  });
  const monitor=pixelMonitor(byId);
  monitor.source(true,true);
  ui.pixelEnabled.checked=true;
  await ui.pixelEnabled.onchange();
  const raw=element('canvas').getContext('2d');
  function sample(ms,value,initial=[],checks=[]) {
    raw.canvas.value=value;
    events=initial;
    results=checks;
    monitor.sample(raw,ms,false);
  }
  return {ui,monitor,sample,calls,resets,cards:ui.pixelCards.children};
}

test('a later crop updates one card and the already open dialog without replacing the original',async t=>{
  const {ui,sample,cards,calls}=await setup(t);
  const initial=[event()];
  sample(1234,11,initial);
  const [card]=cards;
  assert.equal(card.children[0].marked,true);
  assert.deepEqual(photos(card),[11]);
  assert.match(label(card),/78\/100.*00:01,234/s);
  card.onclick();
  assert.equal(ui.pixelPhoto.value,11);
  sample(1345,22,[],[{event:initial[0],image:pixels(22,16,24),ms:1345,score:86,confirmed:true}]);
  assert.equal(calls.length,2);
  assert.equal(calls[0].events,initial);
  assert.equal(calls[1].frame.data[0],22);
  assert.deepEqual(calls[1].events,[]);
  assert.equal(cards.length,1);
  assert.deepEqual(photos(card),[11,22]);
  assert.equal(ui.pixelPhoto.value,11);
  assert.equal(ui.pixelZoomPhoto.value,22);
  assert.deepEqual([ui.pixelZoomPhoto.width,ui.pixelZoomPhoto.height],[16,24]);
  for (const text of [label(card),ui.pixelDetail.textContent+' '+ui.pixelZoomDetail.textContent]) {
    assert.match(text,/78\/100.*00:01,234/s);
    assert.match(text,/86\/100.*00:01,345/s);
    assert.match(text,/confirmat vizual/i);
  }
});

test('simultaneous events stay independent, including a zoom score of exactly 65',async t=>{
  const {ui,sample,cards}=await setup(t);
  const a=event(76), b=event(76);
  sample(0,1,[a,b,a]);
  assert.equal(cards.length,2);
  const [second,first]=cards;
  first.onclick();
  sample(100,2,[],[
    {event:b,image:new ImageData(pixels(42).data,64,48),score:66,ms:100,confirmed:true},
    {event:{...a},image:pixels(99),score:95,ms:100,confirmed:true},
    {event:a,image:pixels(23),score:65,ms:100,confirmed:false},
  ]);
  assert.equal(cards.length,2);
  assert.deepEqual(photos(first),[1,23]);
  assert.deepEqual(photos(second),[1,42]);
  assert.match(label(first),/Neconfirmat.*65\/100/s);
  assert.match(label(second),/Confirmat vizual.*66\/100/s);
  assert.equal(ui.pixelZoomPhoto.value,23);
  ui.pixelDialog.close();
  assert.equal(ui.pixelZoomPhoto.width,0);
  second.onclick();
  assert.equal(ui.pixelZoomPhoto.value,42);
  assert.match(ui.pixelZoomDetail.textContent,/Confirmat vizual/);
  t.mock.timers.tick(60_000);
  assert.equal(cards.length,0);
  assert.equal(ui.pixelDialog.open,false);
  assert.equal(ui.pixelPhoto.width+ui.pixelZoomPhoto.width,0);
  assert.equal(ui.pixelZoomDetail.textContent,'');
});

test('only a distinct later frame within 600 ms can supply the second picture',async t=>{
  const {sample,cards,calls}=await setup(t);
  const a=event(), b=event(), c=event();
  const check=(event,ms)=>({event,ms,image:pixels(3),score:97,confirmed:true});
  sample(100,1,[a,b,c]);
  const [expired,late,valid]=cards;
  sample(100,1,[],[check(a,100)]);
  assert.equal(calls.length,1);
  sample(200,2,[],[check(a,100),{event:c,image:null,score:null,ms:200,confirmed:false}]);
  assert.deepEqual(photos(valid),[1]);
  assert.match(label(expired),/Neconfirmat/);
  sample(700,3,[],[check(a,700)]);
  assert.deepEqual(photos(valid),[1,3]);
  sample(701,4,[],[check(b,701),check(c,300)]);
  assert.deepEqual(photos(late),[1]);
  assert.deepEqual(photos(expired),[1]);
  assert.match(label(late),/Neconfirmat/);
});

test('a stalled feed times out in the open dialog, and a reset cancels outstanding checks',async t=>{
  const {ui,sample,cards,monitor,resets}=await setup(t);
  sample(0,1,[event()]);
  cards[0].onclick();
  t.mock.timers.tick(600);
  assert.match(ui.pixelZoomDetail.textContent,/Neconfirmat/);
  assert.equal(ui.pixelZoomPhoto.hidden,true);
  ui.pixelDialog.close();
  const next=event();
  sample(200,2,[next]);
  const before=resets.mock.callCount();
  monitor.reset();
  assert.ok(resets.mock.callCount()>before);
  sample(300,3,[],[{event:next,ms:300,image:pixels(3),score:99,confirmed:true}]);
  assert.deepEqual(photos(cards[0]),[2]);
  assert.match(label(cards[0]),/Neconfirmat/);
  cards[0].onclick();
  monitor.source(false,true);
  assert.equal(cards.length,0);
  assert.equal(ui.pixelDialog.open,false);
  assert.equal(ui.pixelZoomDetail.textContent,'');
});

test('without the optional zoom module, the marked preview and unfiltered original remain available',async t=>{
  const {ui,sample,cards}=await setup(t,{missing:true});
  sample(0,4,[event()]);
  assert.deepEqual(photos(cards[0]),[4]);
  cards[0].onclick();
  assert.equal(ui.pixelPhoto.value,4);
  assert.equal(ui.pixelZoomPhoto.hidden,true);
  assert.match(ui.pixelZoomDetail.textContent,/indisponibil/);
});
