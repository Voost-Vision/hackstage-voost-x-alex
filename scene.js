// Pure illustration. No state or annotation is passed to the detector.
export function drawScene(ctx, seconds) {
  const c = ctx, t = seconds, {sin, cos, PI} = Math;
  const smooth = (a,b) => {
    const u = Math.max(0, Math.min(1,(t-a)/(b-a)));
    return u*u*(3-2*u);
  };
  const gate = (a,b,d=.45) => smooth(a-d,a)*(1-smooth(b,b+d));
  function rect(x,y,w,h,color) { c.fillStyle=color; c.fillRect(x,y,w,h); }
  function dot(x,y,r,color) {
    c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,2*PI);c.fill();
  }
  function line(x,y,X,Y,w,color) {
    c.strokeStyle=color;c.lineWidth=w;c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.stroke();
  }
  c.save();
  c.setTransform(1,0,0,1,0,0);
  c.lineCap='round';
  const bg=c.createLinearGradient(0,0,0,540);
  bg.addColorStop(0,'#100d2b');bg.addColorStop(.42,'#71439b');bg.addColorStop(1,'#090e25');
  rect(0,0,960,540,bg);
  if(t>=38&&t<41){
    rect(0,0,960,540,'#101827');
    for(let i=0;i<540;i+=4)rect(0,i,960,1,'#1b2435');
    c.restore();return;
  }
  for(let i=0;i<8;i++){
    const x=65+i*119,u=x+195*sin(t*.51+i*2);
    rect(x-36,22,72,151,'#171937');
    for(let n=0;n<11;n++)
      rect(x-31,30+n*12,62,4,n<5+4*sin(i+t*2)?'#645bf3':'#282c58');
    c.beginPath();c.moveTo(x,23);
    c.lineTo(u-105,340);c.lineTo(u+105,340);c.closePath();
    c.fillStyle=i%2?'#6deaff30':'#ff89ce35';c.fill();
    c.shadowBlur=23;c.shadowColor=i%2?'#28c9ff':'#fd65ff';
    dot(x,23,7,'#f3edff');c.shadowBlur=0;
  }
  for(let j=0;j<3;j++)for(let i=0;i<32;i++){
    const x=i*33-25+j*13+3*sin(i+t*2);
    const y=188+j*57+16*sin(i*31+j)+4*sin(t*3+i);
    const col=['#282244','#1b1936','#11132c'][j];
    line(x,y+30,x,y+135,43+j*7,col);dot(x,y,15+j*2,col);
    if((i+j)%5===0){
      const a=x+26+15*sin(i+t*2);
      line(x,y+38,a,y-34,10,col);dot(a,y-34,4,'#b1b2dd');
    }
    if(i%3===0) line(x-8,y+28,x+5,y+32,3,i%2?'#885acc':'#288ba6');
  }
  const pair=gate(20,29.8,.8), vee=gate(10,14.7,.5), clap=gate(15.5,19);
  // Finish lowering both arms and visibly rest before the next gesture.
  const high=Math.max(gate(5,9,.7),gate(14.1,14.3,.28),gate(31,37,.7),gate(46,49.5,.7));
  const chest=gate(42,45), face=gate(52,55), wave=gate(56,59);
  const mix=(a,b,k)=>a+(b-a)*k;
  const marks=[];
  function person(x,y,side,shirt,skin){
    line(x-29,y+132,x-40,570,54,'#131d32');line(x+29,y+132,x+40,570,54,'#131d32');
    line(x,y+42,x,y+132,131,shirt);line(x-56,y+6,x+56,y+6,38,shirt);
    line(x,y-38,x,y+5,31,skin);dot(x,y-60,34,'#151931');dot(x,y-53,30,skin);
    dot(x-10,y-75,21,'#151931');dot(x+14,y-78,16,'#151931');
    line(x-7,y-38,x+6,y-38,2,'#763f50');
    for(const s of [-1,1]){
      dot(x+s*11,y-53,3,'#22223b');line(x+s*29,y+7,x,y+76,3,'#e1deec');
      dot(x+s*24,y-54,9,'#17162b');dot(x+s*24,y-54,7,'#9df4ff');
    }
    rect(x-12,y+73,24,32,'#c7e4f4');rect(x-8,y+79,16,8,'#46578b');
    for(const s of [-1,1]){
      const inner=s===side?pair:0, waving=s===1?wave:0;
      // Angles measured from the downward vertical. Both upper arms rise
      // alongside the head before the forearms cross above the hair.
      let upper=.13, lower=.06*sin(t*2+s);
      for(const [amount,arm,forearm] of [
        [vee,2.67,2.8], [clap,3.04,3.77+.11*sin(t*12)],
        [inner,2.95,2.18], [waving,2.46,3.14+.62*sin(t*8)],
        [chest,-.16,-2.32], [face,3.42,3.98], [high,3.30,3.97],
      ]){
        upper=mix(upper,arm,amount);lower=mix(lower,forearm,amount);
      }
      const sx=x+s*60,ex=sx+s*108*sin(upper);
      // The elbows project forward as the second valid X covers the face.
      const ey=y+mix(108*cos(upper),-35,face);
      const wx=ex+s*94*sin(lower),wy=ey+94*cos(lower);
      line(sx,y,ex,ey,26,shirt);line(sx,y,ex,ey,5,'#92acff');
      line(ex,ey,wx,wy,24,'#173455');line(ex,ey,wx,wy,19,'#48c8ff');
      line(wx,wy,wx+s*21*sin(lower),wy+21*cos(lower),21,skin);
      marks.push([sx,y,'#ff35b5'],[ex,ey,'#00eda4'],[wx,wy,'#ffdc20']);
    }
  }
  const sway=6*sin(t*1.7)+10*vee*sin(t*4);
  const x=480-129*pair+sway,y=304+3*cos(t*2)+6*vee*cos(t*7);
  person(x,y,1,'#354cb6','#edb18f');
  if(pair>0)person(1150-541*pair+sway,y+4,-1,'#a64469','#bb795e');
  for(const [mx,my,color] of marks){
    dot(mx,my,9,'#17162b');dot(mx,my,7,color);
  }
  const crowd=gate(30.9,37.25,.5);
  if(crowd>0){
    for(let i=0;i<4;i++){
      const cx=x+(i-1.5)*96, cy= mix(630,334+5*sin(t*3+i),crowd);
      const color=i%2?'#171936':'#202343';
      line(cx-45,cy+96,cx+45,cy+96,104,color);
      dot(cx,cy,51,color);line(cx,cy,cx,cy+175,74,color);
      line(cx-12,cy-40,cx+9,cy-42,4,'#474e85');
    }
  }
  c.restore();
}
