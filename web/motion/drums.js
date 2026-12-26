/* NaBis — silent, procedural 14" snare. The host owns the camera and root. */
window.makeDrums = function makeDrums(T) {
  'use strict';
  const root = new T.Group(), PI=Math.PI, turn=PI*2;
  const {sin,cos,exp,pow}=Math;
  const up = new T.Vector3(0,1,0);
  const clamp=x=>Math.min(1,Math.max(0,x));
  const ease=x=>(x=clamp(x),x*x*(3-2*x));
  let seed=81475;
  const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const metal=(color,metalness=.88,roughness=.21,extra={})=>
    new T.MeshStandardMaterial({color,metalness,roughness,...extra});
  // Procedural maps are generated once; no images or network are needed.
  function map(w,h,pixel){
    const rgba=new Uint8ClampedArray(4*w*h);
    for(let i=0;i<w*h;i++){
      const rgb=pixel((i%w+.5)/w,(Math.floor(i/w)+.5)/h);
      const n=i*4;
      rgba[n]=rgb[0];rgba[n+1]=rgb[1];rgba[n+2]=rgb[2];rgba[n+3]=255;
    }
    const tx=new T.DataTexture(new Uint8Array(rgba.buffer),w,h);
    tx.colorSpace=T.SRGBColorSpace;
    tx.wrapS=T.RepeatWrapping;
    tx.minFilter=T.LinearMipmapLinearFilter; tx.magFilter=T.LinearFilter;
    tx.generateMipmaps=true; tx.needsUpdate=true;
    return tx;
  }
  const enamel=map(1536,192,(u,v)=>{
    const y=v*2-1;
    const pearl=.5+.5*sin(u*turn*5+.9*sin(y*5+u*turn*14)+y*6);
    const luster=.5+.5*cos(y*5-u*turn*2.0);
    const dust=(rnd()-.5)*43;
    const flare=rnd()>.936?rnd()*143:0;
    const fleck=dust+flare;
    const edge=1-.42*pow(Math.abs(y),4);
    const ao=1-.43*exp(-Math.pow(cos(u*turn*5)*3.25,2));
    const s=edge*ao;
    return [(125+pearl*32+fleck)*s,(55+45*luster+fleck)*s,(218+23*pearl+fleck)*s];
  });
  const hide=map(512,512,(u,v)=>{
    const r=Math.hypot(u-.5,v-.5)*2;
    const value=(rnd()-.5)*16-34*pow(Math.min(r,1),18)-9*exp(-10*r*r)
      -14*exp(-pow((r-.904)/.004,2))+10*(u-v);
    return [158+value,164+value,176+value];
  });
  const grain=map(128,512,(u,v)=>{
    const grain=sin(u*turn*19+3*cos(v*5+u*turn)+v*2)*4+
      sin(u*turn*37+.8*sin(33*v))*6+(rnd()-.5)*6;
    return [231+grain,167+grain,103+grain];
  });
  const falloff=map(64,64,(u,v)=>{
    const x=(u-.5)*2,y=(v-.5)*2;
    return [0,Math.round(255*exp(-3.3*(x*x+y*y))),0];
  });
  falloff.colorSpace=T.NoColorSpace;
  const shell=metal(0xffffff,.37,.24,{map:enamel});
  const chrome=metal(0xd1d8e6,.93,.18);
  const satin=metal(0x929db8,.78,.31);
  const black=metal(0x181a2f,.47,.35);
  const obsidian=metal(0x211c3e,.6,.18);
  const bronze=metal(0xffcb88,.73,.265);
  const brass=metal(0xb6aaa3,.78,.31);
  const mint=metal(0x8fffea,.32,.2,{emissive:0x186c53,emissiveIntensity:.65});
  const skin=metal(0xffffff,.045,.58,{map:hide});
  const underside=metal(0xb7bed1,.24,.31);
  const wood=metal(0xffffff,.08,.28,{map:grain});
  const handle=metal(0x3f246e,.37,.24);
  const mesh=(parent,geometry,mat,x=0,y=0,z=0)=>{
    const m=new T.Mesh(geometry,mat);
    m.position.set(x,y,z);parent.add(m);return m;
  };
  const group=(parent,x=0,y=0,z=0)=>{
    const g=new T.Group(); g.position.set(x,y,z);parent.add(g);return g;
  };
  const cylinder=(g,r,h,m,x=0,y=0,z=0,n=40)=>
    mesh(g,new T.CylinderGeometry(r,r,h,n),m,x,y,z);
  const torus=(g,r,w,m,x=0,y=0,z=0,n=128)=>{
    const o=mesh(g,new T.TorusGeometry(r,w,8,n),m,x,y,z);
    o.rotation.x=PI/2; return o;
  };
  const lathe=(g,profile,mat,segments=32)=>
    mesh(g,new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),segments),mat);
  const bevel=(g,w,h,d,r,m,x,y,z)=>{
    const shape=new T.Shape(), b=w/2-r, a=h/2-r;
    shape.moveTo(-b,-h/2);shape.lineTo(b,-h/2);
    shape.quadraticCurveTo(w/2,-h/2,w/2,-a);shape.lineTo(w/2,a);
    shape.quadraticCurveTo(w/2,h/2,b,h/2);shape.lineTo(-b,h/2);
    shape.quadraticCurveTo(-w/2,h/2,-w/2,a);shape.lineTo(-w/2,-a);
    shape.quadraticCurveTo(-w/2,-h/2,-b,-h/2);
    const k=Math.min(d*.34,1.35);
    return mesh(g,new T.ExtrudeGeometry(shape,{depth:d-k*2,bevelSegments:2,
      bevelSize:k,bevelThickness:k,curveSegments:3}),m,x,y,z-d/2+k);
  };
  // Batch fixed components by material. No add-on geometry utilities.
  function batch(g) {
    g.updateMatrixWorld(true);
    const groups=new Map();
    g.traverse(o=>{
      if(!o.isMesh)return;
      if(!groups.has(o.material))groups.set(o.material,[]);
      groups.get(o.material).push(o.geometry.applyMatrix4(o.matrixWorld));
    });
    g.clear();
    for(const [material,parts] of groups){
      const size=parts.reduce((s,p)=>s+p.attributes.position.count,0);
      const count=parts.reduce((s,p)=>s+(p.index?p.index.count:p.attributes.position.count),0);
      const result=new T.BufferGeometry();
      const index=size>65535?new Uint32Array(count):new Uint16Array(count);
      const positions=new Float32Array(size*3),normals=new Float32Array(size*3),uvs=new Float32Array(size*2);
      let offset=0,j=0;
      for(const p of parts){
        positions.set(p.attributes.position.array,offset*3);
        normals.set(p.attributes.normal.array,offset*3);
        uvs.set(p.attributes.uv.array,offset*2);
        if(p.index){for(const i of p.index.array)index[j++]=offset+i;}
        else for(let i=0;i<p.attributes.position.count;i++)index[j++]=offset+i;
        offset+=p.attributes.position.count;
        p.dispose();
      }
      result.setAttribute('position',new T.BufferAttribute(positions,3));
      result.setAttribute('normal',new T.BufferAttribute(normals,3));
      result.setAttribute('uv',new T.BufferAttribute(uvs,2));
      result.setIndex(new T.BufferAttribute(index,1));
      mesh(g,result,material);
    }
  }

  const fixed=group(root);
  cylinder(fixed,192,132,shell,0,0,0,144);
  // Two rolled, die-cast hoops with inset polished lips.
  for(const s of [-1,1]){
    const hoop=group(fixed);
    if(s<0)hoop.rotation.x=PI;
    cylinder(hoop,192,10,s>0?skin:underside,0,68,0,144);
    torus(hoop,185,.82,satin,0,73.2);
    torus(hoop,190,2.1,black,0,73);
    torus(hoop,192,1.6,satin,0,54);
    torus(hoop,192,.65,bronze,0,48);
    lathe(hoop,[[192,56],[195,56],[197,57],[198,60],[198,65],[199,66],
      [203,66],[204.5,67.5],[204.5,71],[203.5,72.5],[198,72.5],[197,74],
      [197,79],[196.3,82],[195,83],[192.5,83],[191,81],[190,78],
      [190,73],[191,71],[192,56]],chrome,144);
    torus(hoop,198,.88,black,0,63);
    torus(hoop,197,1.05,chrome,0,77);
    torus(hoop,193,1.0,chrome,0,82.6);
    torus(hoop,192,.45,mint,0,51);
  }
  for(let n=0;n<10;n++){
    const angle=(n+.5)*turn/10;
    const lug=group(fixed);
    lug.rotation.y=angle;
    for(const s of [-1,1]){
      const side=group(lug);
      if(s<0)side.rotation.z=PI;
      bevel(side,21,24,7,6,black,0,26,193.5);
      bevel(side,18,21,13,5,chrome,0,26,198.8);
      const stand=group(side,0,0,207.5);
      lathe(stand,[[5.6,0],[5.6,13],[6.8,14],[7.6,17],[9.1,19],[9.1,32],[8,35],
        [7,36],[7,38],[6,39],[3.25,39],[3.25,68]],chrome,20);
      torus(stand,6.6,.9,black,0,36.4,0,20);
      torus(stand,9.0,.62,bronze,0,29,0,24);
      cylinder(stand,4.55,3,satin,0,41,0,18);
      cylinder(stand,3.8,17,satin,0,54,0,16);
      for(let i=0;i<5;i++)torus(stand,3.6,.6,chrome,0,46+2*i,0,14);
      bevel(side,20,5,15,2,chrome,0,69,206.5);
      cylinder(stand,10,5.6,chrome,0,69,0,24);
      cylinder(stand,7.3,1.9,black,0,73,0,24);
      cylinder(stand,6.1,3,chrome,0,75.2,0,24);
      cylinder(stand,5.1,7,chrome,0,79.7,0,4).rotation.y=PI/4;
      cylinder(stand,3.1,.55,satin,0,83.23,0,4).rotation.y=PI/4;
    }
    cylinder(lug,6.1,3,bronze,0,0,207.5,20);
  }

  // An inset, embossed five-bar badge. Back of the shell has a ringed air vent.
  const badge=group(fixed,0,0,193.7);
  bevel(badge,71,41,7,10,chrome,0,0,0);
  bevel(badge,66,36,3,8,obsidian,0,0,4.6);
  for (const x of [-27,27]){
    cylinder(badge,2.55,2,bronze,x,0,6.6,16).rotation.x=PI/2;
    bevel(badge,2,.48,.42,.2,black,x,0,7.65);
  }
  for(let j=0;j<5;j++) {
    const h=[9,17,25,17,8][j];
    bevel(badge,3.1,h,2,1.4,mint,7*(j-2),0,6.7).rotation.z=-.18;
  }
  const vent=group(fixed,0,0,-193);
  vent.rotation.x=PI/2;
  cylinder(vent,10,4,black,0,0,0,28);
  torus(vent,10,2.7,chrome,0,0,0,28);
  torus(vent,6.5,1.5,bronze,0,0,0,24);

  // The bottom head carries a real set of snare strands and tension plates.
  for(let j=0;j<18;j++){
    const z=(j-8.5)*2.65;
    cylinder(fixed,.92,326,j%3===0?brass:satin,0,-75,z,7).rotation.z=PI/2;
  }
  for(let s of [-1,1]){
    const anchor=group(fixed);
    anchor.rotation.y=s*PI/2;
    bevel(anchor,53,4,19,1,brass,0,-75.5,163);
    bevel(anchor,21,2.2,34,.7,black,0,-79,188);
    bevel(anchor,21,28,2.8,1,black,0,-65,199);
    bevel(anchor,38,31,9,6,obsidian,0,-36,195);
    bevel(anchor,34,27,10,5,chrome,0,-36,199);
    bevel(anchor,29,8,3,2,satin,0,-36,205);
    for(const x of [-9,9])cylinder(anchor,3.6,5,chrome,x,-36,207,6).rotation.x=PI/2;
    if(s===1){
      cylinder(anchor,6,56,satin,0,-5,201,22);
      cylinder(anchor,9,14,chrome,0,26,201,24);
      for(let i=0;i<4;i++)torus(anchor,8.7,.7,black,0,22+i*2.8,201,24);
      bevel(anchor,9,58,8,3,chrome,0,2,211).rotation.z=-.22;
      bevel(anchor,13,25,14,5,obsidian,7,31,212).rotation.z=-.22;
    }
  }
  batch(fixed);
  // Pair the snare with a real, two-plate open hi-hat. The last accent is
  // a separate crash behind it. Each cymbal rocks about its mounting felt.
  const cymbal=metal(0xe2a451,.84,.29), groove=metal(0xa56629,.79,.43);
  function plate(x,y,z,r,hat){
    const mount=group(root,x,y,z), disc=group(mount);
    disc.name=hat?'Hi-hat':'Crash';
    const stand=group(mount);
    cylinder(stand,3.8,y+108,chrome,0,(-y-68)/2,0,18);
    for(const dy of [-y-12,-28,13])cylinder(stand,7,9,black,0,dy,0,18);
    cylinder(stand,5,8,chrome,0,20,0,18);
    const profile=[[4,12],[r*.14,11],[r*.2,6],[r*.28,4],[r*.95,.2],[r,0],
      [r,-1.7],[r*.28,2.4],[r*.2,4.2],[r*.14,9],[4,10],[4,12]];
    lathe(disc,profile,cymbal,92);
    if(hat){
      const lower=lathe(stand,profile,cymbal,80);
      lower.rotation.x=PI;
      lower.position.y=-8;
    }
    for(let i=0;i<13;i++){
      const radius=r*(.33+.05*i);
      torus(disc,radius,i%4?.24:.56,groove,0,(1-radius/r)*5.8,0,84);
    }
    torus(disc,r-.4,1.05,cymbal,0,-.8,0,88);
    batch(stand);batch(disc);
    return disc;
  }
  const hat=plate(220,108,5,101,true);
  const crash=plate(143,149,-155,113,false);
  const pedal=group(root,0,-76,39);
  bevel(pedal,37,10,106,4,obsidian,0,0,0);
  bevel(pedal,31,5,88,3,chrome,0,6,0);
  // A low kick accent is shown by the foot pedal rather than a stick.
  batch(pedal);
  const sticks=[];
  for(const s of [-1,1]){
    // Stick space: origin at the bead, +Y along the shaft towards the butt.
    const stick=group(root);
    stick.name=s<0?'Left stick':'Right stick';
    lathe(stick,[[0,0],[2.5,.4],[4.4,2.1],[5.55,5],[5.6,10],[4.65,14],[3.4,18],
      [3.65,23],[4.5,43],[6.2,72],[7.7,99],[8.25,117],[8.25,325],[7.8,329],
      [5.4,331],[0,331.5]],wood,32);
    lathe(stick,[[8.2,227],[8.6,227.6],[8.6,317],[8.4,319],[8.15,320]],handle,32);
    for(const y of [212,218,228,314,317]){
      cylinder(stick,8.75,y===218?3:1.75,y===218?mint:bronze,0,y,0,32);
    }
    for(let i=0;i<7;i++)torus(stick,8.56,.36,obsidian,0,244+i*8,0,28);
    batch(stick);
    const flashMat=metal(0x7639dc,.1,.42,{transparent:true,opacity:0,depthWrite:false,
      emissive:0x310d65,emissiveIntensity:.7});
    const flash=mesh(root,new T.RingGeometry(.90,1,72),flashMat);
    flash.rotation.x=-PI/2;
    const shadow=mesh(root,new T.PlaneGeometry(2,2),metal(0x161b30,0,1,
      {transparent:true,alphaMap:falloff,depthWrite:false}));
    shadow.rotation.order='YXZ';
    shadow.rotation.x=-PI/2;
    shadow.rotation.y=-s*1.04;
    shadow.renderOrder=1;
    flash.renderOrder=2;
    sticks.push({s,stick,shadow,flash});
  }
  const direction=new T.Vector3();
  function animate(t,enter,exit,p){
    const fly=1-ease((enter-.18)/.82)+.09*ease(exit/.65);
    const {kit}=EncorePhrases.frame('drums',t);
    pedal.rotation.x=-.22*(kit[36]||0);
    const right=EncorePhrases.drums(t,1);
    const {age,velocity}=right;
    const ring=Number.isFinite(age)?velocity*sin(age*48)*exp(-age*9):0;
    hat.rotation.z=right.crash?0:.036*ring;
    crash.rotation.z=right.crash?.14*ring:0;
    for(const {s,stick,shadow,flash} of sticks){
      const snare=s<0;
      const hit=snare?EncorePhrases.drums(t,s):right;
      const crashReach=snare?0:hit.approach+(hit.crash?1-ease((hit.age-.035)/.26):0);
      const h=hit.height, x=snare?-24-11*sin(2.45*t):148+6*sin(3*t)-26*crashReach;
      const z=snare?42+13*sin(3*t):18+9*sin(2*t)-102*crashReach;
      const y=snare?73.95:110.4+41.9*crashReach;
      stick.position.set(x+s*(h*11+fly*170),y+h*(snare?61:49)+fly*206,z+fly*64);
      direction.set(s*(snare?268:180)+s*18*fly,61-h*49-67*fly,snare?-168:235);
      stick.quaternion.setFromUnitVectors(up,direction.normalize());
      shadow.visible=snare&&fly<.12;
      shadow.position.set(x+s*35+h*5,73.17,z-22);
      shadow.scale.set(14+h*24,72,1);
      shadow.material.opacity=.35-.26*h;
      const decay=hit.age/.165;
      flash.visible=snare&&decay<1&&fly<.12;
      if(flash.visible){
        const impact=t-hit.age;
        flash.position.set(-24-11*sin(2.45*impact),73.28,42+13*sin(3*impact));
        flash.scale.setScalar(7+(38+33*hit.velocity)*(1-(1-decay)**2));
        flash.material.opacity=.75*hit.velocity*pow(1-decay,1.12);
      }
    }
  }
  animate(0,1,0,0);
  return {root,animate};
};
