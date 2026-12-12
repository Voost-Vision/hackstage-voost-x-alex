import test from 'node:test';
import assert from 'node:assert/strict';
import {PoseControl} from '../vision.js';

test('Duo keeps both opaque margins outside the monitor across frame resizes',async t=>{
  const duo={}, apis=[], contexts=new Map();
  const nodes={source:{dataset:{source:'camera'}},duoFrame:duo};
  globalThis.location=new URL('http://localhost:8796/');
  globalThis.document={
    getElementById:id=>nodes[id],
    createElement:()=>({getContext(type) {
      if (type==='webgl2') return {getExtension:()=>({}),getParameter:()=>'Intel',isContextLost:()=>false};
      const ctx={
        canvas:this,ops:[],globalAlpha:1,
        drawImage(...args) { this.ops.push([this.globalCompositeOperation,this.globalAlpha,...args]); },
        fillRect(...rect) { this.ops.push([this.globalCompositeOperation,this.globalAlpha,this.fillStyle,...rect]); },
      };
      contexts.set(this,ctx);
      return ctx;
    }}),
  };
  t.mock.getter(globalThis,'navigator',()=>({userAgentData:{mobile:false}}));
  t.mock.method(globalThis,'fetch',async ()=>new Response('synthetic'));
  t.mock.method(crypto.subtle,'digest',async ()=>Buffer.from(
    '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b','hex'));
  const pose=new PoseControl({options:[{value:'auto'}]},{dataset:{}},async ()=>{
    const api={close(){},detectForVideo(input,stamp) {
      this.input=input;
      this.stamp=stamp;
      return {landmarks:this.points ? [this.points] : []};
    }};
    apis.push(api);
    return api;
  });
  t.after(()=>{
    pose.close();
    delete globalThis.document;
    delete globalThis.location;
  });
  pose.setState('ready');
  duo.checked=true;
  await pose.load(()=>true);
  assert.equal(apis.length,2);
  const monitor={width:960,height:540};
  let stamp=0;
  // Independent rounding at 751 px gives 1390 px, one more than round(751 * 1.85).
  for (const [height,top,bottom] of [[720,180,432],[720,180,432],[751,188,451],[727,182,436],[733,183,440]]) {
    const frame={width:1280,height}, total=top+height+bottom;
    const point=(row,x=.5)=>Object.freeze({x,y:(top+row)/total,z:-.3,visibility:.97,presence:.91});
    for (const api of apis) {
      api.points=[point(-.5),point(0),point(height/3),point(height),point(height+.5)];
      api.points[11]=point(height/2,.35);
      api.points[12]=point(height/2,.65);
    }
    const result=pose.run(frame,++stamp/1000,monitor);
    assert.equal(result.people,2);
    for (const [side,api] of apis.entries()) {
      const {input}=api, ctx=contexts.get(input);
      assert.equal(api.stamp,stamp);
      assert.deepEqual([input.width,input.height],[755,total]);
      const snapshot=ctx.ops[0][2];
      assert.deepEqual(contexts.get(snapshot).ops.at(-1),['copy',1,frame,0,0,1280,height]);
      assert.deepEqual(ctx.ops,[
        ['copy',1,snapshot,side*525,0,755,height,0,top,755,height],
        ['source-over',1,'#353535',0,0,755,top],
        ['source-over',1,'#353535',0,top+height,755,bottom],
      ]);
      const points=result.landmarks[side];
      assert.equal(points[0],null);
      assert.equal(points[1].y,0);
      assert.ok(Math.abs(points[2].y*monitor.height-180)<1e-10);
      assert.equal(points[3].y,1);
      assert.equal(points[4],null);
      // Reusing the same canvas must not leak the previous drawing state.
      ctx.ops.length=0;
      ctx.globalAlpha=.25;
      ctx.fillStyle='red';
      ctx.globalCompositeOperation='xor';
    }
  }
  apis[0].points[11]=apis[0].points[0];
  apis[1].points[12]=apis[1].points[4];
  assert.deepEqual(pose.run({width:1280,height:733},1,monitor),{people:0,landmarks:[],poses:[]});
});
