// Direct-drive DJ controller. All dimensions are local studio units.
window.makeDJ=function(T){
  const {put,std,basic,box,drum,ring,slab,face,pad,batch}=instrumentShapes;
  const root=new T.Group(),body=put(root,new T.Group()),tau=2*Math.PI;
  const black=std(0x080a13,.22,.52),panel=std(0x22283b,.42,.35);
  const rim=std(0x676c81,.76,.23),chrome=std(0xcfdcec,.88,.18);
  const white=basic(0xdfebff),ink=basic(0x0b1021);
  const colours=[0x4af7e2,0xff7965],pads=[],wheels=[],meters=[];
  slab(body,720,366,51,25,6,black,0,0,-13);
  slab(body,721,364,12,23,3,rim,0,0,10);
  slab(body,717,360,9,21,3,panel,0,0,16);
  slab(body,183,351,3,7,1,black,0,0,21);
  for(const s of [-1,1]){
    for(const y of [-144,144]){
      drum(body,26,12,black,s*305,y,-41);
      drum(body,4,2,chrome,s*344,y,21,14);
      box(body,5,1.3,1,black,s*344,y,22).rotation.z=s*.48;
    }
    for(let n=0;n<12;n++)box(body,4,22,10,black,s*(105+8*n),169,0);
    for(const x of [30,64])drum(body,10,15,rim,x*s,-183,-12).rotation.x=0;
  }
  function knob(x,y,r,angle){
    drum(body,r+2,3,rim,x,y,23);
    drum(body,r,16,black,x,y,31);
    drum(body,r-2,2,panel,x,y,40);
    box(body,2,r-2,2,white,x-(r/2)*Math.sin(angle),y+(r/2)*Math.cos(angle),42).rotation.z=angle;
    for(let i=0;i<11;i++){
      const a=i*.49-2.45;
      box(body,1.4,3,1.2,rim,x-(r+6)*Math.sin(a),y+(r+6)*Math.cos(a),22.7).rotation.z=a;
    }
  }
  function slider(x,y,length,offset,horizontal=false){
    const base=put(body,new T.Group(),x,y,22);
    if(horizontal)base.rotation.z=-Math.PI*.5;
    box(base,5,length,2,black,0,0,0);
    for(let i=-5;i<=5;i++)box(base,i%5?5:9,1,1,rim,-11,i*length*.095,1);
    slab(base,26,13,9,3,1,black,0,offset,5);
    box(base,25,2,2,white,0,offset,10);
  }

  for(const [side,s] of [-1,1].entries()){
    const x=207*s, y=26, tint=basic(colours[side]);
    drum(body,111,8,black,x,y,24,112);
    drum(body,106,9,chrome,x,y,29,112);
    drum(body,104,10,black,x,y,32,112);
    ring(body,99,2.1,tint,x,y,37);
    drum(body,94,12,rim,x,y,39,112);
    drum(body,87,3,black,x,y,46,112);
    for(let i=0;i<80;i++){
      const a=tau*i/80;
      box(body,2.9,4.2,3,chrome,x+91*Math.sin(a),y+91*Math.cos(a),45).rotation.z=-a;
    }
    for(let j=0;j<7;j++)ring(body,49+j*5.5,.58,panel,x,y,47.5);
    drum(body,43,3,panel,x,y,48,80);
    drum(body,36,3,ink,x,y,50,80);
    ring(body,35,1,tint,x,y,51.4);
    const rotor=new T.Group();
    box(rotor,4,29,2,white,0,69,49);
    for(let k=0;k<8;k++){
      const a=tau*k/8;
      box(rotor,2.2,6,1,tint,30*Math.sin(a),30*Math.cos(a),52).rotation.z=-a;
    }
    [7,15,23,16,8].forEach((h,i)=>box(rotor,3.8,h,2,tint,(i-2)*6,0,53).rotation.z=-.16);
    batch(rotor);
    put(root,rotor,x,y,0);
    wheels.push(rotor);
    for(let i=0;i<6;i++)slab(body,25,10,6,3,1,i===side? tint:rim,x-80+i*32,156,24);
    slider(334*s,62,132,side?10:-8);
    knob(330*s,-42,11,s*.54);
    for(const j of [0,1]){
      const cy=-103-42*j;
      drum(body,17,5,black,324*s,cy,24);
      ring(body,15,1.4,j?tint:white,324*s,cy,27);
      if(j){
        const glyph=new T.CircleGeometry(7,3);
        const play=new T.Mesh(glyph,tint);
        play.position.set(324*s,cy,28);body.add(play);
      }
      else box(body,10,10,1,white,324*s,cy,28);
    }
    // Eight pressure pads per deck. Left = drums, right = melodic layers.
    for(let i=0;i<8;i++){
      const x0=s*201+(i%4-1.5)*47,y0=-103-39*Math.floor(i/4);
      slab(body,44,35,5,5,1,black,x0,y0,23);
      const colour=new T.Color([0x45d6ff,0x33ebcf,0xffc073,0xff7357,
        0x7d89ff,0xbd87ff,0xff83c0,0x5cf1c7][side?7-i:i]);
      const material=std(0x33455a,.15,.4);
      const cap=slab(root,39,30,7,4,1.6,material,x0,y0,28);
      cap.name='Pad '+pads.length;
      pads.push({cap,colour});
    }
    for(let i=0;i<3;i++){
      knob(s*62,60-39*i,12,s*(i-1)*.34);
      knob(s*26,60-39*i,10,.12*(i-1));
    }
    slider(s*55,-83,85,side?15:23);
    for(let i=0;i<11;i++){
      const light=basic(0x18202d);
      box(root,9,4,2,light,s*9,-121+i*7,24);
      meters.push({light,side,i});
    }
  }
  slider(0,-153,119,-6,true);
  slab(body,168,75,5,7,2,rim,0,125,23);
  batch(body);
  const screen=pad(476,192),ctx=screen.getContext('2d');
  const display=face(root,screen,158,64,3,0,125,26);
  // Scrolling overview from the actual MIDI hits. Map the upper and lower
  // lanes to melodic and percussion tracks, with a fixed centre playhead.
  const source=EncoreScores.dj;
  const strips=Array.from({length:2},()=>new Float32Array(512));
  for(const [start,len,channel,,v] of source.notes){
    const lane=strips[channel===10?1:0];
    const pos=Math.floor(start*512/source.end);
    for(let j=0;j<Math.ceil(len*512/source.end);j++){
      lane[pos+j]=Math.max(lane[pos+j],v/127*(.37+.63*Math.exp(-j*.25)));
    }
  }
  function animate(t){
    const {phase,accents:a,levels:l,kit:k}=EncorePhrases.frame('dj',t);
    const signals=[k[35],k[36],k[39],k[40],k[42],a[10],k[39],k[35],
                   a[1],a[2],a[4],a[5],a[8],l[1],l[5],l[8]];
    for(const [i,{cap,colour}] of pads.entries()){
      const hit=signals[i]||0;
      cap.position.z=28-3.1*hit;
      cap.material.emissive.copy(colour).multiplyScalar(.1+hit*1.25);
    }
    for(const {light,side,i} of meters){
      const signal=side?Math.max(l[1]||0,l[5]||0,l[8]||0):l[10]||0;
      light.color.setHex(signal*14>i+.5?(i>8?0xff7354:i>6?0xffde80:0x50fabe):0x253342);
    }
    ctx.fillStyle='#061127';ctx.fillRect(0,0,476,192);
    for(const i of [0,1]){
      wheels[i].rotation.z=-tau*5/9*(t-.32*(1-Math.exp(-t/.32)))+i*1.74;
      ctx.fillStyle=i?'#ff8b73':'#55f2ea';
      for(let j=0;j<119;j++){
        const amp=2+strips[i][(Math.floor(phase*512)+j+453)%512]*50;
        ctx.fillRect(j*4,48+i*96-amp,3,2*amp);
      }
    }
    ctx.fillStyle='#fafaff';ctx.fillRect(236,2,3,188);
    display.material.map.needsUpdate=true;
  }
  return {root,animate};
};
