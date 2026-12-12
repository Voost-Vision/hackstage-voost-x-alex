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
  const pair=gate(20,30,.8),dance=gate(10,19);
  const cross=Math.max(gate(5,9),gate(31,37),gate(46,51),gate(14.1,14.3,.12));
  const marks=[];
  function person(x,y,side,shirt,skin){
    line(x-29,y+132,x-40,570,54,'#131d32');line(x+29,y+132,x+40,570,54,'#131d32');
    line(x,y+42,x,y+132,131,shirt);line(x-56,y+6,x+56,y+6,38,shirt);
    line(x,y-38,x,y+5,35,skin);dot(x,y-65,43,'#151931');dot(x,y-60,36,skin);
    dot(x-10,y-84,27,'#151931');dot(x+16,y-88,21,'#151931');
    line(x-7,y-42,x+6,y-42,2,'#763f50');
    for(const s of [-1,1]){
      dot(x+s*14,y-58,3,'#22223b');line(x+s*29,y+7,x,y+76,3,'#e1deec');
    }
    rect(x-12,y+73,24,32,'#c7e4f4');rect(x-8,y+79,16,8,'#46578b');
    for(const s of [-1,1]){
      const inner=s===side?pair:0, beat=sin(t*4+s*1.6);
      const upper=(.13+dance*(1.36+.44*beat))*(1-cross)-.115*cross+.25*inner;
      const a=(.06*sin(t*2+s)+dance*(1.98+.56*beat))*(1-cross)-2.41*cross+2.42*inner;
      const sx=x+s*60,ex=sx+s*78*sin(upper),ey=y+78*cos(upper);
      const wx=ex+s*143*sin(a),wy=ey+143*cos(a);
      line(sx,y,ex,ey,31,shirt);line(ex,ey,wx,wy,25,'#173455');
      line(ex,ey,wx,wy,20,'#48c8ff');dot(wx+s*8*sin(a),wy+8*cos(a),13,skin);
      marks.push([sx,y,'#ff35b5'],[ex,ey,'#00eda4'],[wx,wy,'#ffdc20']);
    }
  }
  const sway=6*sin(t*1.7)+15*dance*sin(t*4);
  const x=480-129*pair+sway,y=254+3*cos(t*2)+11*dance*cos(t*7);
  person(x,y,1,'#354cb6','#edb18f');
  if(pair>0)person(1150-541*pair+sway,y+4,-1,'#a64469','#bb795e');
  for(const [mx,my,color] of marks){
    dot(mx,my,9,'#17162b');dot(mx,my,7,color);
  }
  const mask=gate(30.8,37.25,.4);
  if(mask>0){
    const left=985+(x+20-985)*mask;
    rect(left,0,92,540,'#11192b');rect(left,0,5,540,'#647594');
    rect(left+76,0,12,540,'#263450');
    for(let i=0;i<6;i++)line(left+9,i*100,left+70,i*100+80,7,'#27324a');
  }
  c.restore();
}
