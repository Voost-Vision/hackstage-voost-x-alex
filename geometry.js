// Each skeleton is [shoulder1,shoulder2,elbow1,elbow2,wrist1,wrist2] in pixels.
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
const det=(a,b)=>a[0]*b[1]-a[1]*b[0];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
const length=a=>Math.hypot(...a);
export function features(points) {
  if(points.length!==6 || points.some(p=>!p||!p.every(Number.isFinite))) return null;
  let [l,r,a,b,u,v]=points;
  if(l[0]>r[0]) [l,r,a,b,u,v]=[r,l,b,a,v,u];
  const base=sub(r,l),s=length(base);
  if(!s||Math.abs(base[1])>.55*s)return null;
  function local(p){
    const d=sub(p,l);
    return [dot(base,d)/(s*s)-.5,det(base,d)/(s*s)];
  }
  [a,b,u,v]=[a,b,u,v].map(local);
  const x=sub(u,a),y=sub(v,b),z=sub(b,a),d=det(x,y),nx=length(x),ny=length(y);
  if(!nx||!ny)return null;
  const h=d?det(z,y)/d:-1,k=d?det(z,x)/d:-1;
  const left=Math.min(h,k,1-h,1-k),angle=Math.abs(d)/(nx*ny);
  const crossed=u[0]-v[0],up=Math.min(-x[1],-y[1]),gap=b[0]-a[0];
  const off=Math.abs(a[0]+h*x[0]), height=Math.max(u[1],v[1]);
  const ratio=Math.min(nx,ny)/Math.max(nx,ny);
  const vector=[Math.max(-1,left),angle,Math.min(1,crossed),up,Math.min(1,gap),Math.min(1,off),height,ratio];
  const candidate=left>.09&&angle>.42&&crossed>.13&&up>.14&&gap>.16&&off<.52&&height<.41
    &&ratio>.38&&Math.min(nx,ny)>.28&&Math.max(nx,ny)<2.05;
  return {vector,candidate,s,x:(l[0]+r[0])/2,y:(l[1]+r[1])/2};
}
export function score(v,weights){
  return 1/(1+Math.exp(-v.reduce((sum,n,i)=>sum+n*weights[i+1],weights[0])));
}
