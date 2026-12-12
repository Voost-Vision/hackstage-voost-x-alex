import test from 'node:test';
import assert from 'node:assert/strict';
import {PixelAlert} from '../pixel-alert.js';

function cross(x=80,y=48,s=48,lean=0) {
  const tip=(dx,dy)=>[x+(dx+lean*dy)*s,y+dy*s];
  return {x,y,s,points:[tip(-.5,.5),tip(.5,.5),tip(.4,-.4),tip(-.4,-.4)],quality:.9};
}

// Synthetic silhouettes with a small changing patch outside the gesture region.
function photo(id,people=[],arms=people) {
  const width=320, height=180, data=new Uint8ClampedArray(width*height*4);
  const paint=(x,y,w,h,tone)=>{
    for (let j=Math.max(0,Math.round(y));j<Math.min(height,y+h);j++) {
      for (let i=Math.max(0,Math.round(x));i<Math.min(width,x+w);i++)
        data.set([tone,tone,tone,255],(j*width+i)*4);
    }
  };
  paint(0,0,width,height,28);
  paint(0,0,3,3,id);
  for (const {x,y,s,offset=0,drop=0} of people) {
    const cx=x+offset*s, top=y+drop*s;
    paint(cx-.22*s,top-.24*s,.44*s,.6*s,148);
    paint(cx-.5*s,top+.35*s,s,1.65*s,98);
  }
  for (const {s,points} of arms) {
    for (let k=0;k<2;k++) {
      const [x,y]=points[k], [u,v]=points[k+2];
      for (let i=0;i<=s;i++)
        paint(x+(u-x)*i/s-.06*s,y+(v-y)*i/s-.06*s,.12*s,.12*s,214);
    }
  }
  return {width,height,data};
}

function scene() {
  let proposals=[], rating=90;
  const alert=new PixelAlert(()=>proposals,(_frame,p)=>p.rating??rating);
  return {
    alert,
    see(ms,frame,found,score=90) {
      proposals=found;
      rating=score;
      return alert.observe(frame,ms);
    }
  };
}

test('65 este exclus, 66 declanșează la al treilea cadru consecutiv și o singură dată',()=>{
  const {see}=scene(), p=cross();
  const next=(i,score)=>see(i*50,photo(i,[p]),[p],score);
  assert.deepEqual(next(0,65),{active:[],events:[]});
  assert.equal(next(1,66).events.length,0);
  assert.equal(next(2,66).events.length,0);
  const confirmed=next(3,66);
  assert.deepEqual(confirmed.events,[{...p,score:66}]);
  assert.deepEqual(confirmed.active,confirmed.events);
  assert.equal(next(4,100).events.length,0);
  assert.equal('score' in p,false);
});

test('Două persoane au confirmări independente, iar propunerile vecine nu dublează cardul',()=>{
  const {see}=scene(), a=cross(82), b=cross(232,50,45,.4);
  const duplicate={...cross(85),rating:75};
  const next=(i,found)=>see(i*50,photo(i,[a,b],found),found);
  assert.equal(next(0,[a,duplicate]).events.length,0);
  assert.equal(next(1,[b,duplicate,a]).events.length,0);
  const third=next(2,[a,b,duplicate]);
  assert.equal(third.active.length,2);
  assert.deepEqual(third.events.map(p=>p.x),[a.x]);
  assert.deepEqual(next(3,[b,a]).events.map(p=>p.x),[b.x]);
  assert.equal(next(4,[b]).events.length,0);
  assert.equal(next(5,[b]).events.length,0);
  for (const i of [6,7]) assert.equal(next(i,[b,a]).events.length,0);
  assert.deepEqual(next(8,[a,b]).events.map(p=>p.x),[a.x]);
});

test('Cadrele copiate, întârziate sau repetate nu confirmă și nu pot masca întreruperea',()=>{
  const {see,alert}=scene(), p=cross();
  const next=(ms,id)=>see(ms,photo(id,[p]),[p]).events.length;
  assert.equal(next(0,1),0);
  assert.equal(next(50,1),0);
  assert.equal(next(50,2),0);
  assert.equal(next(20,3),0);
  assert.equal(next(100,4),0);
  assert.equal(next(400,4),0);
  assert.equal(next(600,5),0);
  assert.equal(next(650,6),0);
  assert.equal(next(700,7),1);
  // A camera stall cannot establish disappearance.
  for (const i of [1,2,3]) assert.equal(next(1600+i*50,7+i),0);
  alert.reset();
  assert.equal(next(0,1),0);
  assert.equal(next(40,2),0);
  assert.equal(next(80,1),0);
  assert.equal(next(100,3),1);
});

test('Poziția, scara și forma trebuie să rămână coerente în toate cele trei cadre',()=>{
  const p=cross();
  for (const q of [cross(103), cross(80,48,75), cross(80,48,48,.85)]) {
    const {see}=scene();
    for (const [i,c] of [p,q,p,p,p].entries()) {
      assert.equal(see(i*40,photo(i,[c]),[c]).events.length,i===4 ? 1 : 0);
    }
  }
  const {see}=scene();
  const v={...p,points:[p.points[0],p.points[1],p.points[3],p.points[2]]};
  for (const i of [1,2,3])
    assert.deepEqual(see(i*40,photo(i,[p]),[v]),{active:[],events:[]});
});

test('Acceptă siluete decalate lateral și la 45°, respinge X izolat, la piept sau sub cadru',()=>{
  const p=cross(121,69,42,.35);
  for (const [body,expected] of [
    [{...p,offset:.6},1],
    [{...p,offset:-.35,drop:.75},1],
    [null,0],
    [{...p,drop:-1.05},0],
    [{...p,offset:1.75},0]
  ]) {
    const {see}=scene();
    for (const i of [1,2,3]) {
      const result=see(i*40,photo(i,body ? [body] : [],[p]),[p]);
      assert.equal(result.events.length,i===3 ? expected : 0,JSON.stringify(body));
    }
  }
  const {see}=scene(), low=cross(140,167,40);
  assert.deepEqual(see(0,photo(0,[low]),[low]),{active:[],events:[]});
});

test('Un X deja în decor nu profită de mișcarea din altă zonă, cel nou poate rămâne fix',()=>{
  const {see}=scene(), wall=cross(), raised=cross(226);
  see(0,photo(0,[wall,raised],[wall]),[]);
  for (const i of [1,2,3,4]) {
    const {events,active}=see(40*i,photo(i,[wall,raised]),[wall,raised]);
    assert.deepEqual(active.map(p=>p.x),[raised.x]);
    assert.deepEqual(events.map(p=>p.x),i===3 ? [raised.x] : []);
  }
});

test('Un cadru lipsă rupe seria, un scor slab sau o ratare nu dublează gestul confirmat',()=>{
  const {see}=scene(), p=cross();
  for (const [i,score] of [85,85,65,85,85,null,85,85,85,null,85,85,85,65,65,90,90,90].entries()) {
    const {events}=see(40*i,photo(i,[p]),score===null ? [] : [p],score);
    assert.equal(events.length,i===8 ? 1 : 0);
  }
});

test('Bufferul RGBA poate fi refolosit și rezultatul nu poate schimba seria internă',()=>{
  const {see}=scene(), p=cross(), frame=photo(0,[p]);
  const first=see(0,frame,[p]);
  first.active[0].points[0][0]=200;
  first.active[0].x=240;
  frame.data.set(photo(1,[p]).data);
  assert.equal(see(40,frame,[p]).events.length,0);
  frame.data.set(photo(2,[p]).data);
  assert.equal(see(80,frame,[p]).events.length,1);
});

test('Un cadru invalid întrerupe confirmarea și nu constituie o dispariție observată',()=>{
  const {see}=scene(), p=cross();
  for (const i of [1,2,3,4,5,6,7,8,9,10]) {
    const frame=i===3 || i===7 ? null : photo(i,[p]);
    const result=see(i*50,frame,[p]);
    assert.equal(result.events.length,i===6 ? 1 : 0);
  }
});
