// Compact piano accordion with two sliding reed cases and pleated bellows.
window.makeAccordion = function makeAccordion(T) {
  const root = new T.Group(), PI=Math.PI;
  root.name='NaBis · Accordion';
  function group(parent, x=0, y=0, z=0) {
    const obj=new T.Group();
    obj.position.set(x,y,z);
    parent.add(obj);
    return obj;
  }
  const left=group(root), right=group(root), folds=group(root);
  const mat=(color,metalness,roughness,envMapIntensity=1) =>
    new T.MeshStandardMaterial({color,metalness,roughness,envMapIntensity});
  const chrome=mat(0xc9d2da,.92,.21,1.14);
  const brass=mat(0xecba67,.84,.27,1.08);
  const darkSteel=mat(0x46525b,.79,.32);
  const black=mat(0x101217,.23,.33);
  const leather=mat(0x1e1b21,.12,.58);
  const ivory=mat(0xf0dfbb,.16,.29,.72);
  const fabric=mat(0x10151c,.12,.85);
  const foldLeather=mat(0x28232c,.22,.52);
  const lining=mat(0x43142d,.14,.67);
  const silk=mat(0x942a44,.16,.56);
  silk.vertexColors=lining.vertexColors=true;
  const green=mat(0xffffff,.37,.28,.8);
  const enamel=mat(0x074340,.36,.25);
  // Marbled pearloid. Project the pattern across the entire corner, including
  // the bevel, instead of restarting it on each face.
  const size=256;
  const image=new Uint8Array(size*size*4);
  let seed=339;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const lut=Float32Array.from({length:4096},rand);
  function noise(x,y) {
    const a=Math.floor(x),b=Math.floor(y);
    let u=x-a,v=y-b;
    u*=u*(3-2*u); v*=v*(3-2*v);
    const i=a&63, j=(a+1)&63, k=(b&63)*64, l=((b+1)&63)*64;
    return ((1-u)*lut[k+i]+u*lut[k+j])*(1-v)+v*((1-u)*lut[l+i]+u*lut[l+j]);
  }
  for(let j=0;j<size;j++) for(let i=0;i<size;i++){
    const x=i/15, y=j/15;
    const a=x+1.6*noise(.8*x,.8*y)+.35*noise(x*3,y*3);
    const b=y+1.6*noise(.8*y,.8*x)+.38*noise(y*4,x*4);
    const c=noise(a,b)*.58+noise(a*2.7,b*2.7)*.30+noise(a*6,b*6)*.12;
    const value=3+Math.pow(c,2)*65+Math.max(0,Math.sin(c*17+x*.5))**5*12+rand()*3;
    image.set([2+value*.32,61+value*1.6,64+value*1.52,255],4*(j*size+i));
  }
  const pearl=new T.DataTexture(image,size,size,T.RGBAFormat);
  pearl.colorSpace=T.SRGBColorSpace;
  pearl.minFilter=T.LinearMipmapLinearFilter; pearl.magFilter=T.LinearFilter;
  pearl.wrapS=pearl.wrapT=T.MirroredRepeatWrapping;
  pearl.generateMipmaps=true; pearl.needsUpdate=true;
  green.map=pearl;

  function mesh(parent,g,m,x=0,y=0,z=0) {
    const obj=new T.Mesh(g,m);
    obj.position.set(x,y,z);parent.add(obj);
    return obj;
  }
  function box(parent,m,w,h,d,x,y,z) {
    return mesh(parent,new T.BoxGeometry(w,h,d),m,x,y,z);
  }
  function bevel(parent,m,w,h,d,r,x,y,z,edge=1) {
    const e=Math.min(r*.55,d*.36,edge);
    const a=w/2-e,b=h/2-e,c=r-e;
    const s=new T.Shape();
    s.moveTo(-a+c,-b);s.lineTo(a-c,-b);
    s.quadraticCurveTo(a,-b,a,-b+c);s.lineTo(a,b-c);
    s.quadraticCurveTo(a,b,a-c,b);s.lineTo(-a+c,b);
    s.quadraticCurveTo(-a,b,-a,b-c);s.lineTo(-a,-b+c);
    s.quadraticCurveTo(-a,-b,-a+c,-b);
    const g=new T.ExtrudeGeometry(s,{depth:d-2*e,bevelSize:e,bevelThickness:e,
      curveSegments:r>8?6:3,bevelSegments:e>3?5:2});
    return mesh(parent,g,m,x,y,z-d/2+e);
  }
  function disc(parent,m,r,h,x,y,z) {
    const o=mesh(parent,new T.CylinderGeometry(r*.94,r,h,r>6?28:16),m,x,y,z);
    o.rotation.x=PI/2;
    return o;
  }
  function line(parent,m,points,r,n=18) {
    const curve=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)));
    return mesh(parent,new T.TubeGeometry(curve,n,r,6,false),m);
  }
  function screw(parent,x,y,z) {
    disc(parent,chrome,2.4,1.4,x,y,z);
    box(parent,darkSteel,3.2,.68,.45,x,y,z+.78).rotation.z=.62;
  }
  function edging(parent,m,x,y,z,w,h,depth,r) {
    // A trim ring with rounded corners running around the instrument.
    const panel=bevel(parent,m,depth,h,w,r,x,y,z,1.6);
    panel.rotation.y=PI/2;
  }

  // y/z cross-sections with rolled outer edges, lofted along the x axis.
  // The repeated folds continue over the top, back and underside.
  function roll(m, sections) {
    const verts=[], idx=[], tint=[];
    const n=28;
    for(let i=0;i<sections.length;++i) {
      const [x,height,depth,r]=sections[i], a=height-r,b=depth-r;
      const corners=[[a,-b],[a,b],[-a,b],[-a,-b]];
      for(let j=0;j<n;j++) {
        const c=Math.floor(j/7);
        const t=(c-1+j%7/6)*PI/2;
        verts.push(x,corners[c][0]+r*Math.cos(t),corners[c][1]+r*Math.sin(t));
        if(m.vertexColors){
          const shade=.026+.974*Math.pow((depth-39)/25,1.9);
          tint.push(shade,shade,shade);
        }
        if(i) {
          const v=i*n+j,q=i*n+(j+1)%n;
          idx.push(v-n,q-n,v, q-n,q,v);
        }
      }
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(verts,3));
    if(m.vertexColors)g.setAttribute('color',new T.Float32BufferAttribute(tint,3));
    g.setIndex(idx);g.computeVertexNormals();
    mesh(folds,g,m);
  }
  const count=15, pitch=12, half=count*pitch/2;
  for(let i=0;i<count;i++){
    const x=(i-(count-1)/2)*pitch;
    roll(lining,[[x-6,104,39,7],[x-3.8,116,51.5,9],[x-1.6,128,64,11]]);
    roll(silk,[[x+1.6,128,64,11],[x+3.8,116,51.5,9],[x+6,104,39,7]]);
    roll(foldLeather,[[x-2.2,125,61,11],[x-2,129,65,12],[x-1,130,66,12],
                      [x+1,130,66,12],[x+2,129,65,12],[x+2.2,125,61,11]]);
    for(const sy of [-1,1]) for(const sz of [-1,1]){
      const clip=group(folds,x,sy*118,sz*54);
      if(sy<0)clip.rotation.x=PI;
      if(sy*sz<0)clip.rotation.y=PI;
      line(clip,chrome,[[0,12.4,-5],[0,12.4,1],[0,9,9],[0,1,12.4],[0,-5,12.4]],1.5,8);
      const band=Math.abs(i-7);
      // Short embossed segments make two nested diamonds as the pleats move.
      box(folds,brass,3,7,1,x,sy*(56-band*7.4),sz*66.15);
      box(folds,brass,2.5,4,1,x,sy*(84-band*7.4),sz*66.15);
      if(band<3)box(folds,brass,2.8,5,1,x,sy*(14-band*5),sz*66.15);
    }
  }

  // The outer shells overlap the final pleat. The bass end is wider to
  // balance the projecting treble keyboard.
  for(const [parent,sign,width] of [[left,-1,96],[right,1,129]]){
    bevel(parent,green,width,287,145,20,sign*width/2,0,0,9);
    edging(parent,black,sign*3,0,0,10,277,141,16);
    edging(parent,chrome,sign*7,0,0,4.7,281,145,17);
    edging(parent,brass,sign*13,0,0,2.5,283,145.5,16);
    for(const sy of [-1,1]){
      bevel(parent,leather,28,30,7,5,sign*23,sy*121,72,2);
      bevel(parent,chrome,21,24,4,4,sign*23,sy*121,76);
      disc(parent,brass,6,3,sign*23,sy*121,79);
      disc(parent,darkSteel,3,1,sign*23,sy*121,81);
      const tab=group(parent,sign*33,sy*143,0);
      tab.rotation.x=-sy*PI/2;
      bevel(tab,chrome,28,40,4,6,0,0,0);
      bevel(tab,black,18,29,5,4,0,0,2);
      disc(tab,brass,5,3,0,0,5);
      const rear=group(parent,sign*(width*.52),sy*121,-74);
      rear.rotation.y=PI;
      bevel(rear,chrome,38,23,7,6,0,0,0);
      bevel(rear,leather,23,18,7,4,0,0,4);
      for(const sx of [-1,1])screw(rear,sx*14,0,4);
    }
    // Padded rear straps and retaining buckles.
    const back=group(parent,sign*width*.52,0,-74);
    back.rotation.y=PI;
    bevel(back,leather,23,238,11,7,0,0,8,3);
    for(const x of [-9,9])box(back,darkSteel,1.2,224,.8,x,0,13.8);
    for(const y of [-81,81]){
      bevel(back,chrome,31,21,6,4,0,y,14);
      bevel(back,black,22,12,4,3,0,y,17);
      box(back,brass,24,3,3,0,y,19);
    }
  }

  // White keys rise from a continuous dark keybed. Raised sharps are chamfered
  // on the playing edge and sit in alternating groups of two and three.
  const keyboard=group(left,-117,0,11);
  keyboard.rotation.y=-.12;
  bevel(keyboard,black,83,276,88,11,0,0,0,5);
  bevel(keyboard,darkSteel,79,259,10,5,-1,0,48,1.8);
  const endplate=group(keyboard,-41.5,0,0);
  endplate.rotation.y=-PI/2;
  bevel(endplate,green,74,249,4,10,0,0,.2);
  bevel(endplate,darkSteel,55,218,3,14,0,0,2.4);
  for(let i=-9;i<=9;i++)bevel(endplate,fabric,39,6,2,3,0,i*10.4,4);
  for(const sy of [-1,1])screw(endplate,0,sy*116,2.4);
  const rest=group(keyboard,0,0,-43.5);
  rest.rotation.y=PI;
  bevel(rest,leather,68,240,6,8,0,0,1.5);
  for(const sx of [-1,1]) {
    bevel(rest,black,4,220,3,2,sx*27,0,5);
    for(const sy of [-1,1])screw(rest,sx*18,sy*108,5);
  }
  for (const sign of [-1,1]){
    bevel(keyboard,green,92,23,119,10,-1,sign*138,-5,4);
    bevel(keyboard,chrome,87,3.6,112,1.8,-1,sign*128,-4);
  }
  const keyH=12.02, keys=[];
  const manual=new T.Group();
  manual.position.copy(keyboard.position);
  manual.rotation.copy(keyboard.rotation);
  const moving=new Set(EncoreScores.accordion.notes.map(n=>n[3]));
  function key(pitch,y,sharp){
    const hinge=group(manual,33.5,y,sharp?73:60);
    const rest=sharp?black:ivory, material=rest.clone();
    if(sharp){
      bevel(hinge,material,45.5,7.5,13,2.3,-23.5,0,0,2);
      bevel(hinge,material,40,5.2,1.2,1.7,-22.5,0,6.7);
    }else bevel(hinge,material,73,keyH-.66,15,2.35,-36.5,0,0,1.3);
    hinge.name='Key '+pitch;
    keys.push({hinge,material,rest,pitch,sharp});
  }
  for(let i=0;i<21;++i){
    const y=(10-i)*keyH;
    const pitch=48+12*Math.floor(i/7)+[0,2,4,5,7,9,11][i%7];
    if(moving.has(pitch))key(pitch,y,false);
    else bevel(keyboard,ivory,73,keyH-.66,15,2.35,-3,y,60,1.3);
    if(i!==20 && ![2,6].includes(i%7)){
      if(moving.has(pitch+1))key(pitch+1,y-keyH/2,true);
      else {
        bevel(keyboard,black,45.5,7.5,13,2.3,10,y-keyH/2,73,2);
        bevel(keyboard,leather,40,5.2,1.2,1.7,11,y-keyH/2,79.7);
      }
    }
  }
  bevel(left,chrome,8,256,12,4,-78,0,72);
  bevel(left,brass,3,250,6,1.5,-78,0,77);
  // Art-deco grille with mirrored scallops, thin dividers and rocker stops.
  bevel(left,brass,51,211,4,23,-45,0,73.5);
  bevel(left,fabric,46,206,4,21,-45,0,75);
  for(let i=-6;i<=6;++i) {
    const height=14*i;
    line(left,chrome,[[-65,height-3,77],[-52,height+2,79],[-40,height+6,80],
                      [-29,height+4,79],[-24,height+3,77]],1.85,10);
  }
  for(const x of [-60,-45,-30])bevel(left,brass,2.5,186,3,1.2,x,0,77.5);
  bevel(left,green,31,90,8,10,-45,0,82);
  for(let i=-2;i<=2;++i){
    const x=-45,y=i*15.3;
    bevel(left,i===0?brass:ivory,23,12.5,7,3,x,y,88,1.45).rotation.x=.12;
    for(let j=0;j<1+Math.abs(i);j++)disc(left,black,1.3,1,x+4*(j-Math.abs(i)/2),y,91.85);
  }

  // Staggered pearl buttons with individual sockets.
  bevel(right,chrome,88,254,5,19,75,0,72);
  bevel(right,enamel,84,250,4,17,75,0,74.5);
  for(let col=0;col<5;col++)for(let row=0;row<12;row++) {
    const x=45+col*15, y=(row-5.5)*18+(col-2)*5.35;
    disc(right,black,6.65,2.5,x,y,77);
    disc(right,((row===4||row===8)&&col===2)?brass:ivory,5.35,6.5,x,y,80.8);
  }
  for(const y of [-117,117]){
    for(const x of [54,96]) screw(right,x,y,77);
  }
  for(let i=-2;i<=2;++i)
    bevel(right,i===0?brass:chrome,2.5,143-Math.abs(i)*21,5,1.25,22+i*3.85,0,74);
  // Leather hand strap and reed vents on the outside panel.
  const handle=group(right,129,0,0);
  handle.rotation.y=PI/2;
  for(const sign of [-1,1]){
    for(let j=-5;j<=5;j++)bevel(handle,fabric,21,5,3,2.5,sign*36,j*16,0);
    bevel(handle,chrome,44,22,8,6,0,sign*106,3);
    for(const x of [-15,15])screw(handle,x,sign*106,7);
  }
  bevel(handle,leather,25,196,10,9,0,0,23,3);
  for(const sign of [-1,1]){
    bevel(handle,leather,24,35,8,5,0,sign*97,12,2).rotation.x=-sign*.94;
    bevel(handle,brass,27,6,12,3,0,sign*84,23);
  }

  // Keep the three moving parts independent, but combine the static pieces
  // sharing one material. Hundreds of little screws then take a single pass.
  function batch(parent) {
    const parts=new Map();
    parent.updateMatrixWorld(true);
    parent.traverse(node=>{
      if(!node.isMesh)return;
      const m=node.material;
      const g=node.geometry.applyMatrix4(node.matrixWorld);
      if(m===green){
        const {position,uv}=g.attributes;
        for(let i=0;i<position.count;i++){
          const x=position.getX(i), y=position.getY(i), z=position.getZ(i);
          uv.setXY(i,(x+.6*z+.17*y)/185,(y-.4*z-.27*x)/178);
        }
      }
      if(!parts.has(m))parts.set(m,[]);
      parts.get(m).push(g);
    });
    parent.clear();
    for(const [m,pieces] of parts) {
      const vertices=pieces.reduce((n,g)=>n+g.attributes.position.count,0);
      const indices=pieces.reduce((n,g)=>n+(g.index||g.attributes.position).count,0);
      const out=new T.BufferGeometry();
      const idx=vertices<65536?new Uint16Array(indices):new Uint32Array(indices);
      const fields=['position','normal'];
      if(m.map)fields.push('uv');
      if(m.vertexColors)fields.push('color');
      for(const field of fields){
        const k=field==='uv'?2:3;
        const data=new Float32Array(k*vertices);
        let at=0;
        for(const piece of pieces){
          data.set(piece.attributes[field].array,at);
          at+=piece.attributes[field].array.length;
        }
        out.setAttribute(field,new T.BufferAttribute(data,k));
      }
      let first=0, at=0;
      for(const g of pieces){
        const n=g.attributes.position.count;
        if(g.index) for(const i of g.index.array)idx[at++]=first+i;
        else for(let i=0;i<n;++i)idx[at++]=first+i;
        first+=n;
        g.dispose();
      }
      out.setIndex(new T.BufferAttribute(idx,1));
      mesh(parent,out,m);
    }
  }
  batch(left);batch(right);batch(folds);
  left.add(manual);
  const mint=new T.Color(0x20eac3);
  const center=5.85;
  folds.position.x=center;
  left.position.x=center-half;
  right.position.x=center+half;
  return {root, animate(t,enter,exit,p){
    const frame=EncorePhrases.frame('accordion',t);
    for(const k of keys){
      const value=frame.keys[k.pitch]||0;
      k.hinge.rotation.y=-(k.sharp?.095:.068)*value;
      k.material.color.copy(k.rest.color).lerp(mint,value*(.28+.58*(frame.levels[1]||0)));
      k.material.emissive.copy(mint).multiplyScalar(value*(.15+.30*(frame.levels[1]||0)));
    }
    const spread=half-16*Math.cos(frame.phase*PI*2);
    left.position.x=center-spread;
    right.position.x=center+spread;
    folds.scale.x=spread/half;
  }};
};
