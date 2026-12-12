// One view per monitor, even when the optional analyzer is recreated.
const views=new WeakMap();
const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
const px=value=>value+'px';

// A few pixels of jitter near the midline should not flip the inset.
function opposite(value,length,previous) {
  if (previous!==undefined && Math.abs(value-length/2)<length*.03) return previous;
  return value<length/2;
}

export function pixelLens() {
  const doc=globalThis.document;
  try {
    const screen=doc?.querySelector?.('.screen');
    if (!screen) return;
    if (!views.has(screen)) views.set(screen,createView(doc,screen));
    return views.get(screen);
  } catch {
    // A missing DOM or canvas must never disable the analyzer.
  }
}

function createView(doc,screen) {
  function element(tag,id,style) {
    const node=doc.createElement(tag);
    node.id=id;
    Object.assign(node.style,{position:'absolute',pointerEvents:'none'},style);
    return node;
  }
  const layer=element('div','pixelLens',{inset:'0',zIndex:'2'});
  const box=element('div','pixelLensBox',{
    overflow:'hidden',background:'#080e13',borderRadius:'7px',
    boxShadow:'0 0 0 2px #ffdb69,0 0 0 4px #071116,0 6px 18px #0009'
  });
  const canvas=element('canvas','pixelLensImage',{inset:'0',width:'100%',height:'100%'});
  const context=canvas.getContext('2d');
  if (!context) return;
  const ring={
    border:'2px solid #ffdb69',borderRadius:'50%',transform:'translate(-50%,-50%)',
    boxShadow:'0 0 0 1.5px #071116,inset 0 0 0 1px #071116'
  };
  const target=element('span','pixelLensTarget',ring);
  const mark=element('span','pixelLensMark',ring);
  const label=element('span','pixelLensLabel',{
    left:'0',right:'0',textAlign:'center',color:'#fff',background:'#071116ed',
    fontFamily:'var(--mono, monospace)',fontWeight:'bold',lineHeight:'1.7',whiteSpace:'nowrap'
  });
  layer.hidden=true;
  layer.setAttribute('role','img');
  box.append(canvas,mark,label);
  layer.append(target,box);
  screen.append(layer);

  const holdMs=300;
  let last,expiry,animation,right,bottom;

  function reset() {
    clearTimeout(expiry);
    animation?.cancel();
    last=animation=right=bottom=undefined;
    if (layer.hidden) return;
    layer.hidden=true;
    canvas.width=0;
    label.textContent='';
    layer.setAttribute('aria-label','');
  }

  function draw(frame,p,score,reduced) {
    const w=screen.clientWidth,h=screen.clientHeight;
    if (!w || !h) return reset();
    // #screen fills .screen with object-fit:contain, centered on both axes.
    const scale=Math.min(w/frame.width,h/frame.height);
    const x=(w-frame.width*scale)/2+p.x*scale;
    const y=(h-frame.height*scale)/2+p.y*scale;
    const side=Math.floor(Math.min(248,.58*Math.min(w,h),.40*Math.max(w,h)));
    const gap=Math.min(12,side*.075);
    right=opposite(x,w,right);
    bottom=opposite(y,h,bottom);
    Object.assign(box.style,{
      left:px(right ? w-side-gap : gap),top:px(bottom ? h-side-gap : gap),
      transformOrigin:(right ? 'right' : 'left')+' '+(bottom ? 'bottom' : 'top'),
      width:px(side),height:px(side)
    });
    const diameter=clamp(.65*p.s*scale,18,56);
    Object.assign(target.style,{left:px(x),top:px(y),width:px(diameter),height:px(diameter)});

    // Copy only the square from this ImageData. The displayed monitor,
    // overlays, zoom controls and source bytes are never read or changed.
    const extent=side/scale;
    const size=Math.max(1,Math.floor(Math.min(frame.width,frame.height,clamp(1.65*p.s,extent/6,extent/1.35))));
    const cx=clamp(p.cx,p.x-size*.2,p.x+size*.2);
    const cy=clamp(p.cy,p.y-size*.2,p.y+size*.2);
    const left=clamp(Math.round(cx-size/2),0,frame.width-size);
    const top=clamp(Math.round(cy-size/2),0,frame.height-size);
    if (canvas.width!==size || canvas.height!==size) canvas.width=canvas.height=size;
    context.putImageData(frame,-left,-top,left,top,size,size);
    const mx=(p.x-left)*side/size,my=(p.y-top)*side/size;
    const d=clamp(side*.16,15,34);
    Object.assign(mark.style,{left:px(mx),top:px(my),width:px(d),height:px(d)});
    const zoom=(extent/size).toFixed(1).replace('.',',')+'×';
    label.style.top=my<side/2 ? 'auto' : '0';
    label.style.bottom=my<side/2 ? '0' : 'auto';
    label.style.fontSize=px(clamp(side/9,10,14));
    target.hidden=mark.hidden=score===undefined;
    label.textContent=zoom+' · '+(score ?? '—')+'/100';
    layer.setAttribute('aria-label','Lupă X '+zoom+(score ? ', potrivire '+score+' din 100' : ', fără scor'));
    const entering=layer.hidden;
    layer.hidden=false;
    if (reduced) animation?.cancel();
    else if (entering) {
      animation=box.animate?.([{transform:'scale(.76)'},{transform:'scale(1)'}],
        {duration:185,easing:'cubic-bezier(.16,.78,.28,1)'});
    }
  }

  function observe(frame,active,ms) {
    try {
      const {width,height}=frame;
      if (last && (ms-last.ms>=holdMs || width!==last.width || height!==last.height)) reset();
      const p=active[0];
      if (!p && !last) return;
      const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      if (p) {
        // Keep only geometry between samples. A miss can refresh the raw
        // picture but cannot restart the wall-clock expiry or show a score.
        const {x,y,s}=p;
        const next={x,y,s,cx:x,cy:y,ms,width,height};
        if (last && !reduced && Math.hypot(x-last.x,y-last.y)<s*.55) {
          // Smooth the crop only. Both reticles follow the actual intersection.
          const keep=Math.exp(-(ms-last.ms)/82);
          next.cx+=clamp((last.cx-x)*keep,-s*.14,s*.14);
          next.cy+=clamp((last.cy-y)*keep,-s*.14,s*.14);
          next.s+=(last.s-s)*keep;
        }
        last=next;
        clearTimeout(expiry);
        expiry=setTimeout(reset,holdMs);
      }
      draw(frame,last,p?.score,reduced);
    } catch {
      reset();
    }
  }

  return {observe,reset};
}
