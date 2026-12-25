// Original two-layer acrylic cassette illustration. All textures are made
// locally and cached. The caller supplies the centre and the timeline.
(() => {
  const TAU = Math.PI * 2, sin=Math.sin, cos=Math.cos;
  const clamp=x=>Math.min(1,Math.max(0,x));
  const smooth=x=>clamp(x)**2*(3-2*clamp(x));
  const ink='#281817', cream='#fff1cb', orange='#ff5315';
  const W=500,H=312, cx=[146,354], cy=155;
  let c, cache;
  function paint(p,fill,line,w=1){
    if(fill){c.fillStyle=fill;c.fill(p);}
    if(line){c.lineWidth=w;c.strokeStyle=line;c.stroke(p);}
  }
  function path(d,...args){paint(new Path2D(d),...args);}
  function box(x,y,w,h,r,...args){
    const p=new Path2D(); p.roundRect(x,y,w,h,r); paint(p,...args);
  }
  function dot(x,y,r,...args){
    const p=new Path2D(); p.arc(x,y,r,0,TAU); paint(p,...args);
  }
  function stops(g,a){
    a.forEach((v,i)=>Array.isArray(v)?g.addColorStop(...v):g.addColorStop(i/(a.length-1),v));
    return g;
  }
  function grad(x,y,u,v,...a){return stops(c.createLinearGradient(x,y,u,v),a);}
  function glow(x,y,r,...a){return stops(c.createRadialGradient(x,y,0,x,y,r),a);}
  function text(str,x,y,size,color,weight=800,font='Arial',align='left'){
    c.fillStyle=color; c.textAlign=align;
    c.font=weight+' '+size+'px '+font;
    c.fillText(str,x,y);
  }
  function drawCached(w,h,fn,s=2.5) {
    const canvas=document.createElement('canvas');
    canvas.width=w*s;canvas.height=h*s;
    const prev=c;c=canvas.getContext('2d');
    c.scale(s,s); c.lineJoin='round'; c.lineCap='round';
    fn();c=prev;
    return canvas;
  }
  function screw(x,y,a) {
    c.save();c.translate(x,y);
    dot(0,1.3,11,'#3c10077d','#ffecabbe',.8);
    dot(0,0,9.5,grad(0,-9,2,9,'#44160e','#89301b','#ff9953'));
    dot(0,.6,7.6,'#311818');
    dot(0,0,7.2,grad(-6,-6,5,6,'#fffac9','#9b8e79','#625452','#fff2bc','#392528'));
    dot(0,0,5.9,glow(-2,-3,10,'#ffffff','#d2cbc1','#8c7977','#4b3938','#ecd4a7'));
    c.rotate(a);
    const cross='M-1 -4.7H1V-1H4.7V1H1V4.7H-1V1H-4.7V-1H-1Z';
    path(cross,'#30211e','#ffe5bb',.5);
    c.restore();
  }
  function makeShell(){
    const body=grad(4,3,471,301,'#ffb130','#ff7015','#cc3c08','#ff8330','#fc500c');
    box(1,1,498,310,16,body);
    box(6,6,488,300,13,grad(0,0,0,310,'#ff7b12','#b4320f','#fc5209','#872009','#ff6211'),'#ffd97e',1.25);
    box(10,10,480,292,10,'#fe6a136e','#5d1d0f',2);
    // Mould marks and the injection channels behind the translucent shell.
    for(let i=0;i<2;i++){
      c.save(); if(i){c.translate(W,0);c.scale(-1,1);}
      path('M17 37H40Q49 37 49 26V9M13 57H32Q41 57 41 68V219Q41 231 27 231H9M36 279H57V301M23 232V192L12 184M31 120L10 105M31 156L10 169M52 231L39 243',null,'#62200e9c',4);
      path('M16 36H39Q48 36 48 25V9M13 56H31Q40 56 40 67V218Q40 230 26 230H9M36 278H56V301M22 232V191L12 183M30 119L10 104M30 155L10 168M51 230L38 242',null,'#ffd688b8',1.5);
      for(let y=74;y<220;y+=4) box(12,y,21,1,.5,'#ffaf5480');
      for(const y of [65,199,225]){
        dot(25,y,6,'#75230b80','#ffb04e'); dot(25,y-1,3,'#fd772c','#802408');
      }
      for(let i=0;i<30;i++){
        const x=58+i*5.7;
        box(x,10,2,17,1,'#81200577');
        box(x-1,10,1,17,.5,'#ffbf6a77');
      }
      c.restore();
    }
    for(const x of cx){
      dot(x,cy,99.5,'#511914a6','#f98b28',3);
      dot(x,cy,95,'#882912','#641509',2);
      dot(x,cy,93,glow(x-22,cy-36,115,'#ff7c17','#cc5217','#ad3510','#662011'),'#ffc858',1.3);
      dot(x,cy,86,null,'#ffb65c7d');
      for(let i=0;i<9;i++){
        const a=i/9*TAU;
        dot(x+cos(a)*89,cy+sin(a)*89,2,'#9b3b0f','#f89242');
      }
    }
    box(233,12,34,11,3,'#80200677','#f7a94b',1.25);
    box(238,14,24,7,2,'#3f1714','#fc6417');
    box(224,90,52,134,13,'#c43e0c70','#74241080');
    for(let x=11;x<490;x+=4){
      box(x,285,1.8,12,.8,'#932e0977');
      box(x,285,1,12,.5,'#ffbd6877');
    }
    // Guide rollers and strip of magnetic film.
    for(const x of [36,464]){
      dot(x,263,19,grad(x,243,x,280,'#521505','#ce3e0a'),'#ffb15c');
      dot(x,263,14,'#5b2915','#ff8a2c',2);
      dot(x,263,11,glow(x-6,259,16,'#ffe7a2','#f99942','#8a2b0d'));
      dot(x,263,5,'#432116','#ffce7e');
    }
    box(19,277,462,3,1.5,'#42211c');
    box(25,278,450,.8,.4,'#ffaf5d90');
    // Ribbed injection-moulding texture, only behind the tape.
    for(let i=18;i<295;i+=3.8) box(9,i,482,.42,.2,'#fe7f4261');
  }
  function makeHub(){
    c.translate(52,52);
    dot(0,0,50,grad(-31,-39,20,45,'#ffd0a1','#521c10','#fff9ac','#ff7a28','#44130c'));
    dot(0,0,47,'#3a1c17');
    dot(0,0,45,grad(-30,-28,31,34,'#f1dab7','#ffa35a','#f7cc85','#e08036'));
    dot(0,0,40,'#4e1f15');
    for(let i=0;i<6;i++) {
      c.rotate(TAU/6);
      path('M-3 -28L-4 -42H4L3 -28Z','#ffe4b2','#eda56b',1);
      path('M-4 -42L-3 -28',null,'#fff4dd',1.4);
      dot(0,-39,1.6,'#a04a28');
    }
    dot(0,0,34,grad(-24,-31,20,29,'#fff4c4','#b78e64','#fff9dc','#cc793d'),'#371c15');
    dot(0,0,30,grad(0,-30,8,30,'#f2dfbc','#fff5d5','#dcb69b'));
    dot(0,0,24,'#17111a','#985e40',2);
    dot(0,0,20,'#0e0e14');
    for(let i=0;i<6;i++) {
      c.rotate(TAU/6);
      path('M-4 -26L-3.2 -17Q0 -15 3.2 -17L4 -26','#f6e5bb','#ab8a6c',1);
      dot(0,-27,1,'#fffbdd');
    }
    // Four different index marks make the direction of rotation legible.
    box(-4,-48,8,6,1,orange);
    box(-3,41,6,7,1,'#261617');
    dot(38,1,2.1,'#ed4e11');
    dot(-37,0,2.2,'#fffdf2');
  }
  function makeTape(){
    c.translate(100,100);
    dot(0,0,99,glow(-23,-70,158,'#784339','#41231e','#301c19','#1c1114'));
    for(let r=25;r<99;r+=.84) {
      dot(0,0,r,null,'rgba(249,183,120,'+(.07+.07*sin(r*4))+')',.55);
    }
    const sheen=c.createConicGradient?.(.1,0,0);
    if(sheen){
      for(let i=0;i<=24;i++) sheen.addColorStop(i/24,i===15||i===4||i===21?'#f0a1683f':'#33110b0d');
      dot(0,0,98,sheen);
    }
    dot(0,0,98.5,null,'#1c0d0a',1);
  }
  function makeFace(){
    // Recessed label with chamfers. Leave the two reel wells and
    // magnetic strip exposed so the moving tape is visible below it.
    const inset='M42 25H458L474 42V213L457 231H43L26 213V42Z';
    path(inset,'#70200a27','#ffd38b99',5);
    path(inset,null,'#932706',3);
    const plate='M45 31H455L467 44V210L455 224H45L33 210V44Z';
    path(plate,'#2113153a','#490d08',2);
    // Warm white sticker with diagonal enamel stripes, moulded side tabs.
    path('M45 31H455L467 44V86H33V44Z',grad(24,22,400,96,'#fff6d5','#ffefc3','#f9d599','#fff2c8'));
    path('M33 87H467V100H443L424 87H76L57 100H33Z',ink);
    box(33,79,434,3,0,ink);
    box(33,81,434,4,0,'#ff7327');
    box(33,84,434,3,0,'#e72e11');
    box(33,86,434,2,0,'#431616');
    box(44,40,36,32,5,ink);
    text('A',62,65,25,cream,900,'Arial','center');
    c.save();c.translate(92,56);c.transform(1,0,-.17,1,0,0);
    c.lineWidth=3.5;c.strokeStyle='#e84014';
    [6,17,25,19,7].forEach((h,i)=>{
      c.beginPath();c.moveTo(i*5.5,-h/2);c.lineTo(i*5.5,h/2);c.stroke();
    });c.restore();
    text('на бис',125,65,27,ink,800,'Manrope, Arial');
    // Keep the label crisp at 1x, including before the local Manrope face loads.
    text('STEREO',253,53,11,ink,900);
    box(253,56,47,1,0,ink);
    text('TYPE  I',253,68,10,ink,700);
    for(let i=0;i<5;i++){
      c.save(); c.translate(307+i*12,31);
      path('M0 47L19 0H30L11 47Z',['#fba928','#fb7416','#f4490e','#cc250d',ink][i]); c.restore();
    }
    text('C60',451,68,34,ink,900,'Arial','right');
    for(let side=0;side<2;side++) {
      c.save();
      if(side){c.translate(500,0);c.scale(-1,1);}
      path('M33 87H75Q42 150 69 222H45L33 210Z','#331819c7');
      for(let y=107;y<203;y+=6) box(38,y,12,1.3,.5,'#ffb46580');
      path('M38 148L48 154L38 160Z',cream);
      c.restore();
    }
    // Glass windows: raised rings and narrow specular highlights.
    for(const x of cx) {
      dot(x,cy,57,null,'#310f0c77',5);
      dot(x,cy,55,null,grad(x-40,cy-42,x+42,cy+45,'#fff4c2','#761d07','#2b1517','#e8703c','#ffebb1'),2.2);
      dot(x,cy,52,null,'#ffb77145',1.5);
      dot(x,cy,51,null,'#4a2118aa',.85);
      dot(x,cy,50,grad(x-38,cy-35,x+38,cy+35,'#fff5b432','#fff1c309','#5c1a0115'));
    }
    box(210,133,80,44,12,'#611f0b37','#ef8a4590',1.6);
    box(212,135,76,40,10,'#42161031','#291412ae',1.4);
    for(let i=0;i<17;i++){
      const n = i%4===0 ? 8 : 4;
      box(218+i*4,137,1,n,.45,cream);
      box(218+i*4,173-n,1,n,.45,cream);
    }
    text('0',220,158,8,cream,700,'Arial','center');
    text('50',250,158,8,cream,700,'Arial','center');
    text('100',279,158,8,cream,700,'Arial','center');
    // Sides of the lower strip return in three shades of enamel.
    path('M33 211H467L455 224H45Z',ink);
    for(let i=0;i<3;i++) {
      const col=[cream,'#f8bc3c','#ff5e19'][i];
      box(53,214+i*3,162,2,0,col);box(285,214+i*3,162,2,0,col);
    }
    box(224,211,52,15,2,cream);
    text('NR  •  ON',250,222,9,ink,800,'Arial','center');
    screw(250,198,.26);
    // Pressed bottom cover and guides.
    for(let side=0;side<2;side++){
      c.save();
      if(side){c.translate(500,0);c.scale(-1,1)}
      for(let i=0;i<10;i++){
        box(56,237+6*i,42-i*2.15,3.8,1.6,'#7c200899','#ffd48683',.85);
      }
      c.restore();
    }
    const gate='M82 309L103 246Q105 240 113 240H387Q395 240 397 246L418 309Z';
    path(gate,grad(86,304,423,246,'#b52e08','#ff6e1d','#b6340d','#f65410','#9c240c'),'#7a1605',3);
    path('M84 308L105 246Q107 242 113 242H387Q394 242 395 247L416 308',null,'#ffd181cc',2.2);
    path('M92 300L109 250Q111 246 115 246H385Q389 246 391 250L408 300Z','#84220b4f','#681c0d80',1.4);
    for(let i=0;i<113;i++){
      box(116+i*2.4,248,1,51,.5,'#ffac492e');
    }
    for (const x of [133,367]){
      dot(x,277,15,grad(x-8,263,x+8,289,'#661508','#fa5e14','#ffd48c'),'#9b2b0d');
      dot(x,277,11,'#211419','#6e260d',1.5);
      dot(x+1,275,9,'#0e0b13');
      dot(x,276,8,null,'#44262a',.6);
    }
    for (const x of [173,327]){
      box(x-11,257,22,20,7,'#912208','#ff965c',1.4);
      box(x-8,258,16,15,5,'#221012','#641500',1.4);
      box(x-7,259,14,9,5,'#100d17');
    }
    box(223,266,54,10,3,'#41141090','#ffab5d85',1.2);
    box(226,268,48,5,1.5,'#451819');
    box(109,297,282,3,1.5,'#ed5f16','#772007',1);
    // Hard acrylic edges and mould seams.
    box(1.7,1.8,496.6,308.5,15,null,
      grad(7,0,216,320,'#fffed4','#ff8761','#da3914','#ffe19d','#92320a'),3);
    box(7,6,486,300,10,null,'#ffedab9e',1);
    for(const [x,y,a] of [[22,21,.11],[478,21,.93],[22,291,.47],[478,291,1.16]]) screw(x,y,a);
    box(22,2.4,311,1.5,.75,'#fffadfdf');
    box(478,52,1,119,.5,'#ffd88e56');
    // Tiny, repeatable grain breaks up large gradients on bright displays.
    let seed=132692;
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
    for(let i=0;i<10000;i++){
      c.fillStyle=i%2?'#ffffff16':'#4a0b0013';
      c.fillRect(6+random()*488,5+random()*300,.78,.64);
    }
  }

  function makeThickness(){
    box(1,2,498,309,15,grad(0,0,500,0,'#74200b','#bb310a','#ee4711','#75190a','#da450f','#ff7948','#731708'));
    box(2,2,496,307,15,null,'#ff7b32',2);
    box(83,300,334,11,4,'#792712');
    box(191,301,118,9,2,'#371216');
    for(const x of [106,151,344,383]) box(x,301,15,10,3,'#3c1411');
  }
  function ensureCache(){
    if(cache) return;
    cache={
      shell:drawCached(W,H,makeShell),
      hub:drawCached(104,104,makeHub,3),
      reel:drawCached(200,200,makeTape),
      face:drawCached(W,H,makeFace),
      depth:drawCached(W,H,makeThickness,1.5)
    };
  }
window.tapeArt=()=>{ensureCache();return cache};})();
