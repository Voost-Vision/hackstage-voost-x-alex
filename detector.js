import {features,score} from './geometry.js';
import {weights,threshold} from './classifier.js';

// Pixel path is exclusive to the synthetic marker demonstration.
export function markerPoses({width:w,height:h,data:p}){
  const marks=[[],[],[]];
  const rgb=i=>(p[i]<<16)|(p[i+1]<<8)|p[i+2];
  for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
    const c=rgb(4*(y*w+x));
    const k=c===0xff35b5?0:c===0x00eda4?1:c===0xffdc20?2:-1;
    if(k<0)continue;
    let group=marks[k].find(o=>Math.abs(o.x-x)<15&&Math.abs(o.y-y)<15);
    if(!group){group={n:0,x:0,y:0};marks[k].push(group)}
    group.x+=(x-group.x)/++group.n;group.y+=(y-group.y)/group.n;
  }
  const [shoulders,elbows,wrists]=marks.map(list=>list.filter(o=>o.n>=18).map(o=>[o.x,o.y]).sort((a,b)=>a[0]-b[0]));
  const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const nearest=(s,list)=>list.slice().sort((a,b)=>dist(s,a)-dist(s,b))[0];
  const link=(a,b)=>{
    let count=0;
    for(let i=1;i<10;i++){
      const x=Math.round(a[0]+(b[0]-a[0])*i/10),y=Math.round(a[1]+(b[1]-a[1])*i/10);
      if(rgb(4*(x+y*w))===0x48c8ff)count++;
    }
    return count>=6;
  };
  const poses=[];
  for(let i=0;i+1<shoulders.length;i+=2){
    const l=shoulders[i],r=shoulders[i+1],a=nearest(l,elbows),b=nearest(r,elbows);
    if(!a||!b||a===b||dist(l,r)>150||dist(l,a)>95||dist(r,b)>95)continue;
    const u=wrists.find(p=>link(a,p)),v=wrists.find(p=>link(b,p));
    if(u&&v&&u!==v)poses.push([l,r,a,b,u,v]);
  }
  return poses;
}
export function fromLandmarks(landmarks,w,h){
  const people=[];
  for(const pose of landmarks){
    const arm=[11,12,13,14,15,16].map(i=>pose[i]);
    if(arm.some(p=>!p||(p.visibility??0)<.62||(p.presence??1)<.6||p.x<0||p.x>1||p.y<0||p.y>1))continue;
    people.push(arm.map(p=>[p.x*w,p.y*h]));
  }
  return people;
}
export class Detector {
  constructor(){this.tracks=[];this.last=-Infinity}
  step(frame,time){return this.observe(markerPoses(frame),time)}
  observe(poses,time){
    if(time<=this.last)this.tracks=[];
    this.last=time;
    // Keep only the latch through short occlusions. Unseen time is never
    // evidence of either a sustained gesture or a deliberate release.
    this.tracks=this.tracks.filter(o=>time-o.seen<=(o.latched?1.5:.45));
    for(const o of this.tracks)if(time-o.seen>.45){o.start=o.rest=null;o.count=0}
    const people=poses.map(points=>({points,f:features(points)})).filter(({f})=>f&&f.s>=46);
    const events=[],active=[],used=new Set();
    for(const {points,f} of people){
      const neighbors=this.tracks.filter(o=>!used.has(o)&&Math.abs(Math.log(o.s/f.s))<.32)
        .map(o=>[o,Math.hypot(o.x-f.x,o.y-f.y)/f.s]).filter(([,d])=>d<.46).sort((a,b)=>a[1]-b[1]);
      if(neighbors.length>1&&neighbors[1][1]-neighbors[0][1]<.14)continue;
      let track=neighbors[0]?.[0];
      if(!track){track={start:null,count:0,latched:false};this.tracks.push(track)}
      used.add(track);
      Object.assign(track,{seen:time,x:f.x,y:f.y,s:f.s});
      const yes=f.candidate&&score(f.vector,weights)>=threshold;
      if(!yes){
        track.start=null;track.count=0;
        track.rest??=time;
        if(time-track.rest>=.85)track.latched=false;
        continue;
      }
      track.rest=null;track.start??=time;track.count++;
      const held=time-track.start;
      active.push({points,held});
      if(!track.latched&&held>=1.19&&track.count>=6){
        events.push({time,points,held});track.latched=true;
      }
    }
    for(const o of this.tracks)if(!used.has(o)){o.start=o.rest=null;o.count=0}
    return {event:events.length>0,events,active,visible:people.length};
  }
}
