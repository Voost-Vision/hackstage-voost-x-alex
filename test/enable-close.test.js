import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {PoseControl} from '../vision.js';
import {HandOverlay} from '../hands.js';
import {CrossReview} from '../cross-review.js';

function element() {
  const node = {
    dataset:{}, parentElement:{dataset:{},classList:{toggle(){},remove(){}}},
    setAttribute(){}, removeAttribute(){}, append(){}, replaceChildren(){}, pause(){}, load(){}, async play(){},
  };
  node.getContext = type => type !== '2d' ? null : {
    canvas:node, save(){}, restore(){}, setTransform(){}, clearRect(){}, drawImage(){},
    beginPath(){}, closePath(){}, moveTo(){}, lineTo(){}, arc(){}, stroke(){}, fill(){},
    fillRect(){}, rect(){}, strokeRect(){}, createLinearGradient:()=>({addColorStop(){}}),
    getImageData:()=>({width:1,height:1,data:new Uint8ClampedArray(4)}),
  };
  return node;
}

export function mountDronePanel() {}
export {syntheticStream as openDrone};
async function syntheticStream() {
  const track = {readyState:'live',stop(){}};
  return {getTracks:()=>[track],getVideoTracks:()=>[track]};
}

async function start(t, source, requested, variant, focus) {
  const drone = source === 'drone';
  const app = new URL('../app.js?foreground='+encodeURIComponent(t.name),import.meta.url);
  if (drone) {
    const hook = registerHooks({
      resolve(name,context,next) {
        if (context.parentURL === app.href && ['./drone-reader.js','./drone-panel.js'].includes(name)) {
          return {url:import.meta.url,shortCircuit:true};
        }
        return next(name,context);
      },
    });
    t.after(() => hook.deregister());
  }
  const ui = {};
  const byId = id => ui[id] ??= element();
  Object.assign(byId('video'),{readyState:2,videoWidth:640,videoHeight:480,currentTime:1.25,duration:20});
  byId('device').value = 'user';
  byId('poseMode').options = ['auto','full','heavy','lite'].map(value=>({value}));
  const browser = {
    location:new URL(drone ? 'http://127.0.0.1:8797/' : 'http://localhost:8000/'),
    document:Object.assign(new EventTarget(),{getElementById:byId,querySelector:byId,createElement:element,
      documentElement:{dataset:{drone:drone ? '1' : '0'}}}),
    window:new EventTarget(),requestAnimationFrame:()=>1,cancelAnimationFrame(){},
  };
  Object.assign(globalThis,browser);
  t.after(() => {
    ui.demo.onclick?.();
    for (const key of Object.keys(browser)) delete globalThis[key];
  });
  t.mock.getter(globalThis,'navigator',()=>({mediaDevices:{getUserMedia:syntheticStream}}));
  t.mock.method(performance,'now',()=>0);
  const model = {variant,focus,close(){},run:()=>({poses:[],people:0,landmarks:[]})};
  t.mock.method(PoseControl.prototype,'load',async function () { this.model = model; });
  const sample = t.mock.method(HandOverlay.prototype,'sample',()=>{});
  const observe = t.mock.method(CrossReview.prototype,'observe',()=>null);
  await import(app);
  await Promise.all([import('../motion.js'),import('../motion-map.js'),import('../skeleton.js')]);
  ui.motionEnabled.checked = false;
  ui.saveTests.checked = false;
  if (source === 'camera') ui.camera.onclick();
  if (source === 'video') ui.file.onchange({target:{files:[new Blob()]}});
  ui.poseMode.value = requested;
  await ui.play.onclick();
  assert.equal(ui.play.textContent,'Pauză');
  if (drone) assert.match(ui.source.textContent,/DJI MINI 2/);
  return {model,sample,observe};
}

// The selector can still say Auto after the GPU falls back to Lite.
for (const [source,requested,variant,focus,expected] of [
  ['camera','auto','heavy',true,true],
  ['video','full','full',true,true],
  ['camera','full','full',true,true],
  ['video','auto','heavy',true,true],
  ['camera','heavy','heavy',false,false],
  ['video','heavy','heavy',false,false],
  ['camera','lite','lite',false,false],
  ['video','auto','lite',false,false],
  ['camera','auto','lite',false,false],
  ['video','full','lite',false,false],
  ['drone','auto','heavy',true,false],
  ['drone','full','full',true,false],
  ['camera','auto','heavy',1,false],
  ['video','auto','heavy',undefined,false],
]) {
  test(source+' '+requested+' with active '+variant+' focus='+focus+' sends foreground='+expected,async t => {
    const {model,sample,observe} = await start(t,source,requested,variant,focus);
    assert.equal(sample.mock.callCount(),1);
    // Change the model before the worker replies. Review must use the captured frame.
    model.focus = !expected;
    sample.mock.calls[0].arguments[1]({landmarks:[],width:2,pixels:new Uint8ClampedArray(24)});
    const time = source === 'video' ? 1.25 : 0;
    assert.deepEqual(observe.mock.calls.map(call=>call.arguments),[[[],[],2,3,time,false,expected]]);
  });
}

test('demo skips hand sampling and secondary review even with Full selected',async t => {
  const {sample,observe} = await start(t,'demo','full','full',true);
  assert.equal(sample.mock.callCount(),0);
  assert.equal(observe.mock.callCount(),0);
});
