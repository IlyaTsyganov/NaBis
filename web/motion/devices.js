(() => {
  const T=THREE;
  const {sin,cos,PI}=Math, unit=x=>Math.min(1,Math.max(0,x)),tau=PI*2;
  const ease=x=>(x=unit(x),x*x*(3-2*x)),step=(v,a,b)=>ease((v-a)/(b-a));
  function put(g,m,x=0,y=0,z=0){
    g.add(m);m.position.set(x,y,z);return m;
  }
  function mesh(g,shape,mat,x,y,z){return put(g,new T.Mesh(shape,mat),x,y,z)}
  const std=(color,metalness=.1,roughness=.38,opts={})=>new T.MeshStandardMaterial({color,metalness,roughness,...opts});
  const basic=(color,extra={})=>new T.MeshBasicMaterial({color,...extra});
  function tex(map,opts={}){
    const t=new T.CanvasTexture(map);t.colorSpace=T.SRGBColorSpace;t.anisotropy=4;
    return basic(0xffffff,{map:t,...opts});
  }
  function box(g,w,h,d,m,x,y,z){return mesh(g,new T.BoxGeometry(w,h,d),m,x,y,z)}
  function drum(g,r,h,m,x,y,z,n=64){
    const a=mesh(g,new T.CylinderGeometry(r,r,h,n),m,x,y,z);a.rotation.x=PI/2;return a;
  }
  function ring(g,r,s,m,x,y,z){return mesh(g,new T.TorusGeometry(r,s,8,64),m,x,y,z)}
  function shape(w,h,r){
    const l=-w/2,b=-h/2,a=new T.Shape();
    a.moveTo(l+r,b);a.lineTo(-l-r,b);a.absarc(-l-r,b+r,r,-PI/2,0,false);
    a.lineTo(-l,-b-r);a.absarc(-l-r,-b-r,r,0,PI/2,false);
    a.lineTo(l+r,-b);a.absarc(l+r,-b-r,r,PI/2,PI,false);
    a.lineTo(l,b+r);a.absarc(l+r,b+r,r,PI,PI*1.5,false);
    return a;
  }
  function slab(g,w,h,d,r,bev,m,x=0,y=0,z=0){
    const sh=shape(w-2*bev,h-2*bev,Math.max(.05,r-bev));
    const s=new T.ExtrudeGeometry(sh,{bevelEnabled:true,bevelSegments:3,bevelSize:bev,bevelThickness:bev,curveSegments:5,depth:d-2*bev,steps:1});
    s.translate(0,0,bev-d/2);
    return mesh(g,s,m,x,y,z);
  }
  function sheet(g,w,h,m,x=0,y=0,z=0,r=0){
    const geo=r?new T.ShapeGeometry(shape(w,h,r),6):new T.PlaneGeometry(w,h);
    if(r){
      const {position,uv}=geo.attributes;
      for(let j=0;j<position.count;j++)uv.setXY(j,.5+position.getX(j)/w,.5+position.getY(j)/h);
    }
    return mesh(g,geo,m,x,y,z);
  }
  function face(g,canvas,w,h,r,x,y,z,extra={}){
    const material=tex(canvas,extra);
    return sheet(g,w,h,material,x,y,z,r);
  }
  const pad=(w,h)=>{const a=document.createElement('canvas');a.width=w;a.height=h;return a};
  function batch(parent) {
    const groups = new Map();
    parent.updateMatrixWorld(true);
    parent.traverse(node=>{
      if (!node.isMesh) return;
      if (!groups.has(node.material)) groups.set(node.material,[]);
      groups.get(node.material).push(node.geometry.applyMatrix4(node.matrixWorld));
    });
    parent.clear();
    for(const [paint, geometries] of groups) {
      const vertices=geometries.reduce((n,g)=>n+g.attributes.position.count,0);
      const indices=geometries.reduce((n,g)=>n+(g.index||g.attributes.position).count,0);
      const g=new T.BufferGeometry();
      const index=vertices>65535 ? new Uint32Array(indices) : new Uint16Array(indices);
      for(const field of ['position','normal','uv']) {
        const n=field==='uv'?2:3;
        const values=new Float32Array(n*vertices);
        let offset=0;
        for(const piece of geometries) {
          values.set(piece.attributes[field].array,offset);
          offset+=piece.attributes[field].array.length;
        }
        g.setAttribute(field,new T.BufferAttribute(values,n));
      }
      let first=0, at=0;
      for(const piece of geometries) {
        const num=piece.attributes.position.count;
        if(piece.index) for(const value of piece.index.array) index[at++]=first+value;
        else for(let j=0;j<num;++j) index[at++]=first+j;
        first+=num;
        piece.dispose();
      }
      g.setIndex(new T.BufferAttribute(index,1));
      parent.add(new T.Mesh(g,paint));
    }
  }
  window.makeTape=function(){
    const root=new T.Group(), sides=[],art=window.tapeArt();
    const amber=std(0xf2530b,.18,.27),clear=std(0xff9430,.23,.22),
          brown=std(0x67200e,.25,.3),deep=std(0x23151b,.14,.57),chrome=std(0xb4a69e,.76,.26);
    slab(root,496,308,50,16,4,brown);
    slab(root,500,312,23.5,16,3,amber,0,0,12.5);
    slab(root,500,312,23.5,16,3,amber,0,0,-12.5);
    slab(root,501,313,2.4,16,1,clear,0,0,0);
    const ridges=put(root,new T.Group());
    for(const dir of [1,-1]){
      const group=put(root,new T.Group());group.rotation.y=dir===1?0:PI;
      face(group,art.shell,498,311,15,0,0,25.25);
      const hubs=[],packs=[];
      for(let x of [-104,104]){
        packs.push(face(group,art.reel,198,198,0,x,1,25.5,{alphaTest:.5}));
        hubs.push(face(group,art.hub,104,104,0,x,1,25.8,{alphaTest:.45}));
      }
      let label=art.face;
      if(dir<0){
        label=pad(art.face.width,art.face.height);
        const c=label.getContext('2d');c.drawImage(art.face,0,0);
        c.scale(label.width/500,label.height/312);c.fillStyle='#281817';c.fillRect(46,41,32,30);
        c.fillStyle='#fff1cb';c.font='900 25px Arial';c.fillText('B',53,65);
      }
      const top=face(group,label,500,312,16,0,0,26,{transparent:true});
      top.renderOrder=2;
      const glaze=sheet(group,499,311,new T.MeshPhysicalMaterial({color:0xffe6ca,roughness:.27,metalness:.27,transparent:true,opacity:.115,clearcoat:1,depthWrite:false}),0,0,26.2,15);
      glaze.renderOrder=3;
      for(const x of [-104,104]){
        ring(group,55,1.3,clear,x,1,26.7);
        ring(group,51.5,1.12,brown,x,1,26.7);
      }
      for(const x of [-228,228])for(const y of [-135,135]){
        ring(group,8.5,1,chrome,x,y,27);
      }
      for(let j=0;j<24;j++)for(const d of [-1,1]){
        box(ridges,1.9,6.6,17,clear,d*250,94-8.5*j,dir*12);
      }
      sides.push({hubs,packs});
    }
    batch(ridges);
    for(const x of [-155,-92,0,92,155]){
      box(root,x===0?78:45,4,36,brown,x,-156,0);
      box(root,x===0?67:38,3,31,deep,x,-157.4,0);
      box(root,x===0?60:34,2,20,std(0x523129),x,-158.3,0);
    }
    for(const x of [-162,162]){
      box(root,39,2,29,brown,x,156,0);box(root,35,2,25,deep,x,156.3,0);
      box(root,32,2,3,clear,x,157,-11);
    }
    // Two rows behind the tape counter. The upper one follows the rhythm
    // section, the lower one the brass, vocals and keyboard layers.
    const meters=[];
    for(const dir of [-1,1]){
      const group=put(root,new T.Group());
      group.rotation.y=dir===1?0:PI;
      slab(group,70,19,1,3,.32,deep,0,1,27);
      for(let lane=0;lane<2;lane++)for(let j=0;j<12;j++){
        const light=basic(j<9?0xffcd6c:0xff6147);
        box(group,4,4,1,light,-30.25+5.5*j,4.6-7.2*lane,28);
        meters.push({light,lane,j,color:light.color.clone()});
      }
    }
    return {root,animate(t,e,f,p){
      const {levels,accents}=EncorePhrases.frame('tape',t);
      const volume=[0,0];
      for(const [ch,value] of levels.entries()){
        if(!value)continue;
        volume[[2,10,13,15].includes(ch)?0:1]+=value*.44+accents[ch]*.7;
      }
      for(const m of meters){
        const level=1-Math.exp(-volume[m.lane]);
        m.light.color.copy(m.color).multiplyScalar(.055+ease(level*14-m.j));
      }
      // Constant tape speed. Integrate 1/radius instead of multiplying the
      // current reel speed by elapsed time, which would jump on progress updates.
      for(const [j,side] of sides.entries())for(let i=0;i<2;i++){
        const right=i!==j, k=right?1:-1;
        const r0=right?59:86;
        const seconds=Math.min(t,180);
        const radius=Math.sqrt(r0*r0+k*seconds*20);
        const angle=116*(2*seconds/(r0+radius)+(t-seconds)/radius);
        side.packs[i].scale.setScalar(radius/98);
        side.hubs[i].rotation.z=(j?-1:1)*(angle+i*1.5+f*3);
      }
    }};
  };
  window.makeVinyl=function(){
    const root=new T.Group(),jacket=put(root,new T.Group()),disc=put(root,new T.Group());
    const art=window.recordArt(),paper=std(0xccef71,.1,.6);
    slab(jacket,361,361,5,4,1,paper,0,0,6);
    slab(jacket,361,361,3,4,.8,paper,0,0,-5);
    box(jacket,4,359,9,paper,-178,0,1);
    face(jacket,art.sleeve,376,376,0,0,0,8.7,{alphaTest:.5});
    face(jacket,art.sleeve,376,376,0,0,0,-6.8,{alphaTest:.5}).rotation.y=PI;
    drum(disc,180,4.2,std(0x141020,.54,.32),0,0,0,128);
    ring(disc,179.6,1.3,std(0x56506d,.6,.32),0,0,1.35);
    const gloss=face(disc,art.grooves,368,368,0,0,0,2.25,{alphaTest:.45});
    const halo=face(disc,art.light,368,368,0,0,0,2.37,{transparent:true,depthWrite:false});
    const sticker=face(disc,art.sticker,128,128,0,0,0,2.54,{alphaTest:.5});
    const reflections=[91,115,137,160].map(r=>{
      const light=basic(0xb9a0ff,{transparent:true,opacity:0,depthWrite:false});
      const band=mesh(disc,new T.RingGeometry(r-1,r+1,144),light,0,0,2.44);
      band.renderOrder=1;
      return light;
    });
    return {root,animate(t,e,f,p){
      const {levels,accents,kit,wheel}=EncorePhrases.frame('vinyl',t);
      const a=step(e,.14,1);
      jacket.position.x=-111*a;
      disc.position.x=123*a;
      // The label says 33 1/3 rpm. Drive the reflections, not the motor,
      // with the attacks in the bass, guitar, synth and percussion tracks.
      const speed=tau*5/9;
      const rotation=-speed*(t-.45*(1-Math.exp(-t/.45)))-5*f;
      halo.rotation.z=sticker.rotation.z=rotation;
      const signals=[accents[2],Math.max(accents[1]||0,accents[3]||0,accents[7]||0),
        Math.max(levels[4]||0,levels[5]||0)*.62,Math.max(kit[36]||0,accents[10]||0)];
      reflections.forEach((m,i)=>m.opacity=(signals[i]||0)*.67);
      gloss.rotation.z=.12*sin(rotation)+.13*(wheel[4]||0);
      disc.rotation.y=.008*sin(rotation);
      disc.rotation.x=.008*cos(rotation);
    }};
  };
  window.instrumentShapes={put,mesh,std,basic,box,drum,ring,slab,sheet,face,pad,step,batch};
})();
