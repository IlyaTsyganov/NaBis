// A portable, self-contained stage microphone. All measurements are in scene units.
window.makeMic = function makeMic(T) {
  const root = new T.Group(), pi = Math.PI;
  root.name = 'NaBis • Studio microphone';
  const material = (color, metalness, roughness, envMapIntensity = 1) =>
    new T.MeshStandardMaterial({ color, metalness, roughness, envMapIntensity });
  const silver = material(0xc8d7e5, .92, .23, 1.08);
  const steel = material(0x75889a, .83, .33);
  const gold = material(0xf6bd62, .83, .23, 1.22);
  const brass = material(0xb07932, .78, .35);
  const black = material(0x121825, .38, .31);
  const dark = material(0x070b12, .13, .66);
  const enamel = material(0x12263a, .65, .21);
  const group = (parent, x, y, z) => {
    const obj = new T.Group();
    obj.position.set(x, y, z);
    parent.add(obj);
    return obj;
  };
  const mesh = (parent, geometry, paint, x=0, y=0, z=0) => {
    const obj = new T.Mesh(geometry, paint);
    obj.position.set(x,y,z);
    parent.add(obj);
    return obj;
  };
  const cylinder = (parent, paint, r, h, x, y, z) =>
    mesh(parent, new T.CylinderGeometry(r,r,h,r<6 ? 16 : 36), paint,x,y,z);
  const round = (parent, paint, w,h,d,r,x,y,z) => {
    const a=w/2, b=h/2, path=new T.Shape();
    path.moveTo(-a+r,-b);
    path.lineTo(a-r,-b); path.quadraticCurveTo(a,-b,a,-b+r);
    path.lineTo(a,b-r); path.quadraticCurveTo(a,b,a-r,b);
    path.lineTo(-a+r,b); path.quadraticCurveTo(-a,b,-a,b-r);
    path.lineTo(-a,-b+r); path.quadraticCurveTo(-a,-b,-a+r,-b);
    const e = Math.min(d*.28, r*.4, 1.15);
    return mesh(parent,new T.ExtrudeGeometry(path,{depth:d,bevelThickness:e,
      bevelSize:e,bevelSegments:d<1.6 ? 1 : 2,curveSegments:r<4 ? 3 : 5}),paint,x,y,z-d/2);
  };

  // Rounded rectangular perimeter swept along a radial profile. Each rib
  // wraps the capsule, so its highlights travel continuously around the back.
  function sweep(parent, paint, profile, width=70, depth=53, radius=40) {
    const pos=[], uv=[], indices=[];
    const steps=10, n=4*(steps+1)+1;
    for (let j=0;j<profile.length;++j) {
      const [y, offset]=profile[j], r=radius+offset;
      const a=width-radius, b=depth-radius;
      const corners=[[a,-b],[a,b],[-a,b],[-a,-b]];
      let u=0;
      for (let i=0;i<n;++i) {
        const k=i===n-1 ? 0 : i;
        const corner=Math.floor(k/(steps+1));
        const t=(corner-1+k%(steps+1)/steps)*pi/2;
        const x=corners[corner][0]+r*Math.cos(t);
        const z=corners[corner][1]+r*Math.sin(t);
        if (i) u+=Math.hypot(x-pos[pos.length-3],z-pos[pos.length-1]);
        pos.push(x,y,z);
        uv.push(u/5,y/5);
        if (j && i) {
          const v=j*n+i;
          indices.push(v-1-n,v-1,v-n, v-n,v-1,v);
        }
      }
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    g.setIndex(indices); g.computeVertexNormals();
    return mesh(parent,g,paint);
  }
  const lights=[];
  const pivot=group(root,0,43,0);
  const head=group(pivot,0,35,0);
  const cloth=material(0xffffff,.25,.69);
  const data=new Uint8Array(32*32*4);
  for(let y=0;y<32;y++) for(let x=0;x<32;x++) {
    const u=((x+8*Math.floor(y/16))%16)-8, v=y%16-8;
    const k=4*(y*32+x), edge=Math.hypot(u,v);
    const c=edge<5.7 ? 3 : edge<7 ? 41+u-v : 27;
    data.set([c,c+4,c+10,255],k);
  }
  const weave=new T.DataTexture(data,32,32,T.RGBAFormat);
  weave.wrapS=weave.wrapT=T.RepeatWrapping;
  weave.colorSpace=T.SRGBColorSpace;
  weave.generateMipmaps=true;
  weave.minFilter=T.LinearMipMapLinearFilter;
  weave.magFilter=T.LinearFilter;
  weave.needsUpdate=true;
  cloth.map=weave;
  sweep(head,cloth,[[-72,-5],[72,-5]]);
  for(let i=-5;i<=5;i++) {
    const y=i*12;
    sweep(head,silver,[[y-3.1,-6],[y-3.2,-2],[y-3,-.9],[y-2.1,-.15],
      [y-1,0],[y+1,0],[y+2.1,-.15],[y+3,-.9],[y+3.2,-2],[y+3.1,-6]]);
  }
  for(const sign of [-1,1]) {
    const end=group(head,0,0,0);
    if(sign<0) end.rotation.z=pi;
    const dome=[[66,-6],[66,-2],[67,-.5],[68,0],[70,0]];
    for(let i=1;i<=12;i++) {
      const t=pi*i/24;
      dome.push([70+26*Math.sin(t),26*(Math.cos(t)-1)]);
    }
    sweep(end,silver,dome);
    round(end,silver,89,55,.35,14,0,95.8,0).rotation.x=-pi/2;
    sweep(end,gold,[[68,-.3],[68.5,.65],[70,.65],[70.5,0]]);
    for(let i=-3;i<=3;i++) {
      const len=38-1.6*i*i;
      round(end,steel,6.6,len,.42,3.3,10.5*i,96.2,0).rotation.x=-pi/2;
      round(end,dark,5,len-1,.32,2.5,10.5*i,96.6,0).rotation.x=-pi/2;
    }
  }
  // The brass crest and the five raised equalizer keys form a tiny NaBis emblem.
  for(const face of [0,pi]){
    const front=group(head,0,0,0);
    front.rotation.y=face;
    round(front,steel,20,147,6,6,0,0,51);
    round(front,gold,16.5,146,3.6,5,0,0,54.8);
    round(front,brass,2,122,1,.95,0,0,56.6);
    if(!face) {
      round(front,gold,33,45,5,13,0,-12,58.4);
      round(front,enamel,28.5,40,1.3,11,0,-12,61.5);
      [6,14,22,13,5].forEach((h,i)=>{
        const inlay=gold.clone();
        lights.push(inlay);
        round(front,inlay,2.1,h,.9,1,4.35*(i-2),-12,63).rotation.z=-.12;
      });
    } else {
      round(front,black,13,39,3,5,0,-4,57.5);
      round(front,silver,10,19,4,4,0,2,60);
      for(let j=-1;j<=1;j++) round(front,black,7,.8,.5,.4,0,2+j*4,63.4);
    }
    for(const y of [-62,62]) {
      cylinder(front,silver,3.7,1.6,0,y,57.5).rotation.x=pi/2;
      round(front,black,4.6,.7,.5,.32,0,y,58.45).rotation.z=.62;
    }
  }
  // A solid U-shaped trunnion with a gold inlay on both sides.
  function fork(radius, band, depth, bevel, color, z) {
    const s=new T.Shape(), x=radius, a=band/2, y=-13, r=35, top=43;
    s.moveTo(-x-a,top);
    s.absarc(-x,top,a,pi,0,true);
    s.lineTo(-x+a,y); s.absarc(-x+r,y,r-a,pi,1.5*pi);
    s.lineTo(x-r,y-r+a); s.absarc(x-r,y,r-a,-pi/2,0);
    s.lineTo(x-a,top); s.absarc(x,top,a,pi,0,true);
    s.lineTo(x+a,y); s.absarc(x-r,y,r+a,0,-pi/2,true);
    s.lineTo(-x+r,y-r-a); s.absarc(-x+r,y,r+a,1.5*pi,pi,true);
    s.closePath();
    const g=new T.ExtrudeGeometry(s,{depth,bevelThickness:bevel,bevelSize:bevel,
      bevelSegments:3,curveSegments:11});
    mesh(root,g,color,0,0,z-depth/2);
  }
  fork(88,15,20,2.5,silver,0);
  for(const dir of [-1,1]) {
    fork(88,6,1,.7,gold,dir*12.7);
    const side=group(root,0,43,0); side.rotation.z=-dir*pi/2;
    for(const [paint,y,r,h] of [[black,70,21,5],[gold,74,19,5],[steel,81,12,10],
      [black,98,16,5],[gold,102,17,5],[brass,106,16,5],[gold,109,15.8,3],
      [enamel,111,12,1.8],[silver,112,6,2]]) cylinder(side,paint,r,h,0,y,0);
    // Knurl the pivot wheel so the brass stays legible in profile.
    for(let i=0;i<32;i++) {
      const a=i*pi/16;
      const tooth=mesh(side,new T.BoxGeometry(1.3,3.8,1.2),gold,16.3*Math.sin(a),106,16.3*Math.cos(a));
      tooth.rotation.y=a;
    }
    round(side,black,7,1.35,.8,.6,0,113.1,0).rotation.x=-pi/2;
  }
  // Stacked turned-metal pedestal and weighted rubber foot.
  function turned(paint,pairs) {
    mesh(root,new T.LatheGeometry(pairs.map(([r,y])=>new T.Vector2(r,y)),64),paint);
  }
  turned(black,[[0,-175],[61,-175],[65,-174],[66,-171],[66,-168],[0,-168]]);
  turned(silver,[[64,-170],[70,-169],[72,-167],[72,-163],[71,-161],[68,-159],[0,-159]]);
  turned(enamel,[[69,-160],[69,-157],[68,-155],[61,-151],[40,-146],[25,-145],[0,-145]]);
  turned(gold,[[68,-161],[70,-160],[70,-158],[67,-157]]);
  turned(gold,[[22,-146],[25,-144],[25,-141],[21,-140],[19,-139],[18,-136],[0,-136]]);
  turned(steel,[[17,-138],[17,-125],[16,-123],[12,-121],[12,-83],[16,-82],[16,-62],[19,-60],[19,-56],[0,-56]]);
  cylinder(root,silver,12.25,43,0,-102,0);
  for(const y of [-130,-125,-79,-74,-61]) cylinder(root,gold,17.4,2.6,0,y,0);
  cylinder(root,black,17,10,0,-68,0);
  turned(silver,[[19,-58],[23,-57],[24,-55],[24,-52],[21,-51],[0,-51]]);
  cylinder(root,dark,54,1.4,0,-175,0);
  turned(steel,[[44,-175.5],[47,-176],[48,-175.8],[48,-175]]);
  for(let i=0;i<3;i++) {
    const a=2*pi*i/3;
    cylinder(root,black,6,2.5,55*Math.sin(a),-175.3,55*Math.cos(a));
  }
  // Keep the pivot independent, but submit all static parts with the same
  // material together. No extra Three addons or per-frame geometry work.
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
      mesh(parent,g,paint);
    }
  }
  root.remove(pivot);
  pivot.position.set(0,0,0);
  batch(pivot);
  pivot.position.y=43;
  batch(root);
  root.add(pivot);
  return {root, animate(t,enter,exit,p) {
    const frame=EncorePhrases.frame('mic',t);
    const voice=frame.levels[4]||0;
    pivot.rotation.x=-.14+.025*Math.sin(t*1.52)+.088*frame.energy+.022*frame.attack;
    cloth.emissive.setHex(0xf99042).multiplyScalar(.15*frame.energy+.055*frame.attack);
    for(let i=0;i<lights.length;i++){
      const p=61+3*i;
      const active=Math.max(frame.keys[p]||0,frame.keys[p+1]||0,frame.keys[p+2]||0);
      lights[i].emissive.setHex(0xffbf55).multiplyScalar(active*voice*1.5);
    }
  }};
};
