// NaBis — carved solid-body electric guitar. Dimensions in scene units.
// The headstock points toward +X. All lacquer, wood and inlays are local.
window.makeGuitar = function makeGuitar(T) {
  const root = new T.Group();
  root.name = 'NaBis • Coral Six';
  const pi = Math.PI;
  const surfaces = new Map();
  function finish(color, metalness, roughness, extra = {}) {
    return new T.MeshStandardMaterial({ color, metalness, roughness, ...extra });
  }
  const lacquer = finish(0xf53a2a, .29, .166, {envMapIntensity:1.08, vertexColors:true});
  const red = finish(0xad161c, .23, .24);
  const tortoise = finish(0x401611, .12, .39);
  const ivory = finish(0xffe6b9, .08, .3);
  const white = finish(0xfff3d9, .04, .26);
  const parchment = finish(0xdab682, .14, .3);
  const gold = finish(0xf6b755, .72, .24);
  const steel = finish(0xe5e8ed, .91, .21, {envMapIntensity:1.25});
  const chrome = finish(0xf6f5f2, .95, .116, {envMapIntensity:1.2});
  const nickel = finish(0xcacdd1, .73, .28);
  const strings = finish(0xfff8ee, .62, .2, {emissive:0x27241f});
  const ink = finish(0x151119, .14, .43);
  const gunmetal = finish(0x373036, .74, .31);
  const amber = finish(0xb3622b, .08, .36);
  // A single, hand-drawn wood grain field. Vary the long pores in the direction
  // of the neck so that the grain stays continuous at the heel and peghead.
  function timber(dark) {
    const w=384,h=256,data=new Uint8Array(w*h*4);
    let seed=711;
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
    for(let j=0;j<h;j++) for(let i=0;i<w;i++){
      const v=j/h*2*pi, u=i/w*2*pi;
      const grain=v+.032*Math.sin(2*u+3*v)+.012*Math.cos(3*u-11*v);
      const n=.5+.13*Math.cos(grain*12)+.07*Math.sin(grain*53)+.11*Math.sin(grain*83+2*u)+.1*(random()-.5);
      const p=4*(i+j*w);
      data[p]=dark?51+49*n:191+60*n;
      data[p+1]=dark?22+32*n:116+88*n;
      data[p+2]=dark?15+19*n:43+83*n;
      data[p+3]=255;
    }
    const map=new T.DataTexture(data,w,h,T.RGBAFormat);
    map.wrapS=map.wrapT=T.RepeatWrapping;
    map.colorSpace=T.SRGBColorSpace;
    map.magFilter=T.LinearFilter;
    map.minFilter=T.LinearMipmapLinearFilter;
    map.generateMipmaps=true;
    map.needsUpdate=true;
    return finish(0xffffff,.07,dark?.42:.28,{map});
  }
  const maple=timber(false),rosewood=timber(true);

  // The perimeter of the candy finish darkens toward the rolled edges.
  // Blend coincident normals so a studio reflection crosses each section of
  // the bevel without a visible seam between the extrusion's triangles.
  function polish(g) {
    const pos=g.attributes.position, norm=g.attributes.normal;
    const values=new Float32Array(pos.count*3), sums=new Map(), normals=[];
    for(let i=0;i<pos.count;i++) {
      const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i);
      const key=[x,y,z].map(v=>Math.round(v*100)).join('/');
      if(!sums.has(key))sums.set(key,new T.Vector3());
      const n=normals[i]=sums.get(key);
      n.x+=norm.getX(i);n.y+=norm.getY(i);n.z+=norm.getZ(i);
    }
    for(const n of sums.values())n.normalize();
    for(let i=0;i<pos.count;i++){
      const n=normals[i].clone(), x=(pos.getX(i)+180)/155, y=pos.getY(i)/126;
      const side=1-Math.abs(n.z);
      const shine=Math.min(1,Math.max(0,.7+.26*y-.24*x-.22*(x*x+y*y)-.42*side));
      values[3*i]=.59+.69*shine;
      values[3*i+1]=.19+1.69*shine;
      values[3*i+2]=.44+.97*shine;
      n.x+=x*.044*Math.abs(n.z);
      n.y+=y*.075*Math.abs(n.z);
      n.normalize();
      norm.setXYZ(i,n.x,n.y,n.z);
    }
    g.setAttribute('color',new T.BufferAttribute(values,3));
  }

  // Bake all small parts sharing a finish into one draw call. Retain the
  // generated face normals so the machined edges reflect the studio lights.
  function place(geometry,material,x=0,y=0,z=0,rotation=null) {
    if(rotation) geometry.applyQuaternion(rotation);
    geometry.translate(x,y,z);
    if(material===lacquer)polish(geometry);
    if(material===maple||material===rosewood) {
      const p=geometry.getAttribute('position'),uv=geometry.getAttribute('uv');
      for(let i=0;i<p.count;i++) uv.setXY(i,p.getX(i)/418,(p.getY(i)+.29*p.getZ(i))/91);
    }
    if(!surfaces.has(material)) surfaces.set(material,[]);
    const parts=surfaces.get(material);
    parts.push(geometry.index ? geometry.toNonIndexed() : geometry);
    if(geometry.index) geometry.dispose();
  }
  function assemble(parent=root){
    for(const [material,parts] of surfaces) {
      const merged=new T.BufferGeometry();
      for(const field of Object.keys(parts[0].attributes)){
        const attr=parts.map(g=>g.attributes[field]);
        const values=new Float32Array(attr.reduce((sum,a)=>sum+a.array.length,0));
        let offset=0;
        for(const a of attr) {values.set(a.array,offset);offset+=a.array.length;}
        merged.setAttribute(field,new T.BufferAttribute(values,attr[0].itemSize));
      }
      merged.computeBoundingSphere();
      const mesh=new T.Mesh(merged,material);
      mesh.castShadow=mesh.receiveShadow=true;
      parent.add(mesh);
      for(const g of parts) g.dispose();
    }
    surfaces.clear();
  }
  const rz=a=>new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),a);
  function block(x,y,z,w,h,d,m,a=0){
    place(new T.BoxGeometry(w,h,d),m,x,y,z,a?rz(a):null);
  }
  function rod(x,y,z,X,Y,Z,r,m,n=10,r2=r){
    const d=new T.Vector3(X-x,Y-y,Z-z),len=d.length();
    const q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),d.normalize());
    place(new T.CylinderGeometry(r2,r,len,n),m,(x+X)/2,(y+Y)/2,(z+Z)/2,q);
  }
  function stud(x,y,z,r,h,m,n=18,r2=r){rod(x,y,z,x,y,z+h,r,m,n,r2);}
  function ring(x,y,z,r,t,m,n=24){place(new T.TorusGeometry(r,t,6,n),m,x,y,z);}
  function contour(points) {
    const s=new T.Shape();
    s.moveTo(...points[0]);
    for(const p of points.slice(1)) {
      if(p.length===6)s.bezierCurveTo(...p);
      else if(p.length===4)s.quadraticCurveTo(...p);
      else s.lineTo(...p);
    }
    s.closePath();
    return s;
  }
  function plate(shape,base,top,m,bevel=.4,segments=2,x=0,y=0,angle=0) {
    const b=Math.min(bevel,(top-base)*.46);
    const g=new T.ExtrudeGeometry(shape,{
      depth:top-base-2*b,bevelEnabled:b>0,bevelSize:b,bevelThickness:b,
      bevelSegments:segments,curveSegments:m===lacquer?23:9,steps:1
    });
    place(g,m,x,y,base+b,angle?rz(angle):null);
  }
  function pad(x,y,z,w,h,d,r,m,a=0,b=.32) {
    const X=w/2,Y=h/2;
    const s=contour([[-X+r,-Y],[X-r,-Y],[X,-Y,X,-Y+r],[X,Y-r],[X,Y,X-r,Y],
      [-X+r,Y],[-X,Y,-X,Y-r],[-X,-Y+r],[-X,-Y,-X+r,-Y]]);
    plate(s,z,z+d,m,b,2,x,y,a);
  }
  function screw(x,y,z,r=1.55,back=false){
    const sign=back?-1:1;
    stud(x,y,z,r+.27,sign*.39,gunmetal,12);
    stud(x,y,z+sign*.32,r,sign*.71,steel,12,.87*r);
    const a=pi*.17*Math.sin(x+y);
    block(x,y,z+sign*1.03,r*1.35,.42,.09,ink,a);
    block(x,y,z+sign*1.04,r*1.26,.42,.09,ink,a+pi/2);
  }

  // Swept horns, generous bass-side shoulder and a rolled perimeter.
  const body=contour([
    [-327,0],[-327,69,-300,110,-252,115],
    [-199,122,-184,85,-143,78],[-90,66,-92,109,-42,104],
    [-7,101,-6,82,-34,76],[-65,69,-87,70,-84,44],
    [-83,26,-67,22,-54,19],[-54,-17],
    [-72,-17,-98,-27,-98,-48],[-98,-69,-69,-67,-55,-70],
    [-36,-74,-37,-90,-62,-95],[-110,-106,-123,-71,-159,-79],
    [-195,-85,-191,-121,-248,-121],[-303,-121,-327,-75,-327,0]
  ]);
  plate(body,-17.5,17.5,lacquer,7,6);
  // Small side-mounted jack and strap pins with knurled flanges.
  for(const [x,y,a] of [[-334,5,pi],[-17,96,.3]]){
    const u=Math.cos(a),v=Math.sin(a);
    rod(x-3*u,y-3*v,-1,x+2*u,y+2*v,-1,5,ink,18);
    rod(x+2*u,y+2*v,-1,x+7*u,y+7*v,-1,2.4,steel,18,4.7);
    rod(x+7*u,y+7*v,-1,x+8.8*u,y+8.8*v,-1,4.7,chrome,18);
  }

  // Rounded maple neck with a slimmer nut and an inset walnut skunk stripe.
  const neck=contour([[-102,-18],[202,-12],[236,-14],[255,-17],[255,17],
    [236,14],[202,12],[-102,18]]);
  plate(neck,-4,18,maple,4,5);
  pad(81,0,-4.63,287,3.8,.85,1.8,tortoise);
  pad(-66,0,-3.6,58,40,21,5,maple);
  const board=contour([[-89,-20.3],[233,-14.5],[233,14.5],[-89,20.3],
    [-92,20,-92,17],[-92,-17],[-92,-20,-89,-20.3]]);
  plate(board,17.65,19.55,parchment,.74);
  plate(board,19.35,23.2,rosewood,.9,3);
  const fret=n=>233-445*(1-2**(-n/12));
  for(let n=1;n<=22;n++) {
    const x=fret(n),y=14.75+.018*(233-x);
    rod(x,-y,23.51,x,y,23.51,.64,nickel,9);
    if([3,5,7,9,12,15,17,19,21].includes(n)) {
      for(const k of (n===12?[-7,7]:[0])) {
        const mid=(x+fret(n-1))*.5;
        stud(mid,k,23.16,2.31,.14,ivory,16);
        rod(mid,y-1.6,21.5,mid,y+1.1,21.5,.87,white);
      }
    }
  }
  pad(233.2,0,18,3.6,29.4,8.35,1,ivory);
  // Hand-shaped asymmetrical headstock and six inline machine heads.
  const head=contour([[233,13],[240,13,239,24,248,24],[306,5],
    [316,4,321,7,327,1],[336,-6,335,-25,326,-30],
    [312,-39,302,-25,290,-23],[272,-20,265,-20,253,-17],
    [245,-14,239,-13,233,-13]]);
  plate(head,1,16,maple,1.8,4);
  // A small engraved NaBis sound mark on the peghead.
  [4,9,15,10,5].forEach((h,i)=>{
    const x=310+i*3.48, y=-13-(i-2)*1.1;
    rod(x-.22*h,y-.47*h,16.22,x+.22*h,y+.47*h,16.22,1.03,tortoise,9);
  });
  const keyPositions=[];
  for(let i=0;i<6;i++) {
    const x=245+i*12.23,y=13-i*4;
    keyPositions.push([x,y]);
    stud(x,y,15.87,5.25,.78,gunmetal);
    stud(x,y,16.55,4.85,1.1,chrome);
    stud(x,y,17.6,4.3,1.9,nickel,6);
    stud(x,y,19.12,2.18,5.5,chrome,16);
    ring(x,y,21.5,2.48,.46,steel,16);
    ring(x,y,22.43,2.48,.46,steel,16);
    stud(x,y,24.5,2.84,.85,nickel);
    block(x,y,25.01,3.9,.61,1,gunmetal,.46);
    // Closed housings and rounded chrome buttons stand above the silhouette.
    pad(x,y,-4.7,10.6,11.3,6.1,2.8,steel,-.29,1.4);
    stud(x,y,-4.78,3,-.56,nickel);
    rod(x,y,-2,x+6.85,y+21.55,-2,1.5,chrome,14);
    rod(x+3.1,y+10.2,-2,x+4.14,y+13.3,-2,2.34,gunmetal,14);
    pad(x+7.13,y+22.9,-5.22,9.3,6.2,6.42,2.4,chrome,-.305,1.3);
    screw(x-3,y-4.6,-4.38,.95,true);
  }

  // Three-ply scratchplate. A fine brown ply is just visible under the ivory.
  const guard=contour([
    [-194,41],[-191,54,-162,54,-137,58],[-96,64,-75,94,-37,94],
    [-24,93,-27,87,-42,85],[-86,81,-103,57,-87,24],
    [-99,22],[-99,-22],[-94,-22],[-110,-39,-112,-56,-85,-75],
    [-66,-83,-88,-94,-113,-78],[-160,-57,-163,-66,-209,-87],
    [-235,-99,-259,-88,-260,-75],[-262,-60,-228,-61,-206,-55],
    [-194,-52,-190,-44,-190,-37],[-190,32],[-194,41]
  ]);
  plate(guard,17.45,18.75,tortoise,.58);
  plate(guard,18.74,20.05,ivory,.32);
  for(const [x,y] of [[-185,45],[-139,51],[-100,63],[-49,88],[-103,28],
     [-105,-33],[-95,-81],[-124,-64],[-241,-76],[-197,-57],[-182,-43]])
    screw(x,y,20.04,1.58);
  // A matched set of three bobbins, radiused polepieces and mounting screws.
  const pickup=(x,spacing,angle)=>{
    const yaxis=k=>[x-Math.sin(angle)*k,Math.cos(angle)*k];
    pad(x,0,20,14.4,62.2,1.8,5.75,tortoise,angle,.55);
    pad(x,0,20.92,12.4,60,2.1,5.84,white,angle,.78);
    for(let i=0;i<6;i++) {
      const [a,b]=yaxis((i-2.5)*spacing);
      stud(a,b,22.94,2.29,.35,gunmetal,12);
      stud(a,b,23.21,1.93,.48+.4*Math.sin(pi*i/5),nickel,16,1.7);
    }
    for(const k of [-34,34]) {
      const [a,b]=yaxis(k);screw(a,b,20.07,1.47);
    }
  };
  pickup(-176,8.6,-.18);pickup(-145,8.35,0);pickup(-114,8,0);

  const wires=[];
  // Individually intonated saddles and height adjusters on a chrome bridge.
  pad(-208,0,17.5,31,66,2.2,3.8,ink,0,.7);
  pad(-208,0,18.75,30,65,2.6,3.1,chrome,0,.8);
  block(-219,0,22.32,4,56,4.2,steel);
  for(const y of [-29,29]) screw(-197,y,21.38,1.79);
  for(let i=0;i<6;i++){
    const y=(2.5-i)*9.03, x=-209+[0,.85,1.6,.6,1.2,2][i];
    rod(-222,y,23,x,y,23,1.04,gunmetal);
    pad(x,y,21.28,13.2,7.88,3.85,1.65,nickel,0,.73);
    for(const j of [-2.5,2.5]) stud(x+.9,y+j,25.15,.88,.18,ink,8);
    rod(x+4,y-3.1,25.1,x+4,y+3.1,25.1,1.29,chrome);
    const radius=.56-.041*i;
    const Y=(2.5-i)*5.05;
    // The string makes real contact with the saddle and nut, then winds
    // around its tuning post. Each successive string has a smaller gauge.
    rod(x-4,y,25.2,x+4,y,26.29,radius,strings,7);
    if(i<3){
      // Keep the vibrating span separate from the wound ends and the static
      // strings. Bend the mesh between its actual bridge, fret and nut.
      const geo=new T.CylinderGeometry(radius,radius,1,8,56);
      geo.rotateZ(-pi/2);
      const mat=strings.clone(), wire=new T.Mesh(geo,mat);
      const dot=new T.Mesh(new T.SphereGeometry(3.1,14,10),finish(0x91ffdb,.18,.27,{emissive:0x1e9882}));
      wire.name='String '+(6-i);
      dot.name='Fret '+(6-i);
      root.add(wire,dot);
      wires.push({x:x+4,y,Y,mat,geo,dot,rest:geo.attributes.position.array.slice()});
    }else rod(x+4,y,26.29,233.1,Y,26.46,radius,strings,8);
    const [tx,ty]=keyPositions[i];
    rod(233.1,Y,26.46,tx,ty-2.24,21.7,radius,strings,7);
    ring(tx,ty,21.7,2.21,radius,strings,16);
  }

  // Tilted five-way switch with a dark slot and a cream tip.
  const switchX=-181,switchY=-60;
  pad(switchX,switchY,20,35,3.7,.58,1.8,tortoise,.44);
  for(const s of [-1,1])screw(switchX+s*19.8,switchY+s*9.24,20.05,1.31);
  rod(-178,-58.56,20.5,-173.2,-56.27,29.3,1.11,chrome);
  rod(-175.3,-57.2,25,-171.3,-55.32,33.2,2.9,white,14,1.87);

  // Radial fluting and tiny index marks on the two Bakelite pots.
  for(const [x,y,theta] of [[-144,-46,1.45],[-221,-73,2.47]]){
    stud(x,y,20.04,10.15,.66,tortoise,36);
    stud(x,y,20.6,9.85,3.55,parchment,40,9.18);
    stud(x,y,24.11,9.28,.6,white,40);
    stud(x,y,24.7,7.03,6.51,ivory,30,6.8);
    for(let i=0;i<30;i++){
      const a=i/30*pi*2+theta,u=Math.cos(a),v=Math.sin(a);
      rod(x+7*u,y+7*v,24.76,x+6.78*u,y+6.78*v,31.02,.29,parchment,5);
      if(i%3===0) block(x+8.23*u,y+8.23*v,24.84,1.56,.63,.23,ink,a);
    }
    stud(x,y,31.15,6.8,.72,white,28,6.26);
    ring(x,y,31.92,4.95,.32,gold);
    block(x+3.61*Math.cos(theta),y+3.61*Math.sin(theta),31.95,4.4,.84,.13,tortoise,theta);
  }

  // Bent tremolo arm with a smooth tapered tip.
  stud(-214,-29.4,20.5,3.6,6.45,gunmetal);
  stud(-214,-29.4,26.91,3.1,2.31,chrome);
  const arm=new T.CatmullRomCurve3([
    [-214,-29.4,28],[-215,-30,37],[-211,-32,41],
    [-201,-35,42],[-176,-40,41],[-163,-40.5,40]
  ].map(p=>new T.Vector3(...p)));
  place(new T.TubeGeometry(arm,17,1.31,8,false),chrome);
  rod(-169,-40.55,40.5,-152,-41.07,39.6,2.02,white,16,3.01);
  place(new T.SphereGeometry(3,14,8),white,-152,-41.07,39.6);

  // Recessed boat jack, its bevel and the black inner ring.
  pad(-270,-30,17.45,52,21,1.69,10.4,tortoise,.31,.8);
  pad(-270,-30,18.91,50,20,2.02,9.85,chrome,.31,.93);
  pad(-270,-30,20.9,33,13.74,.61,6.74,gunmetal,.31);
  stud(-266,-29,21.31,7.29,1.8,steel,6);
  stud(-266,-29,23,4.82,.91,ink);
  ring(-266,-29,24,4.88,.84,chrome);
  for(const i of [-1,1]) screw(-270+i*20,-30+i*6.4,20.9,1.28);

  // The B-side is modelled too, for the opening flip.
  pad(-78,0,-20.4,37.4,39.45,3.1,2.8,steel,0,.85);
  for(const x of [-92,-64]) for(const y of [-14,14])screw(x,y,-20.32,2.63,true);
  pad(-192,0,-18.48,115,72,1.05,4.3,tortoise,0,.37);
  pad(-192,0,-19.35,114.3,71.3,1.22,4,ivory,0,.45);
  for(const x of [-243,-192,-141])for(const y of [-29.8,29.8])screw(x,y,-19.3,1.54,true);
  for(let i=0;i<6;i++) pad(-221,(2.5-i)*8.57,-19.55,16,4.7,.27,2.3,ink);
  // Flush enamel brand mark, inlaid on the neck joint.
  for(let i=0;i<5;i++){
    const x=-78+(i-2)*3.65, h=[5,12,19,14,6][i];
    rod(x+.11*h,-h/2,-20.68,x-.11*h,h/2,-20.68,1.06,red,8);
  }
  assemble();
  // Tip is the origin. A bevel, inset border and a satin grip catch the light
  // separately when the pick rolls away from the strings on its return.
  const pick=new T.Group();
  pick.name='Pick';
  root.add(pick);
  const outline=contour([[0,0],[-4,.2,-18,19,-18,29],[-18,46,18,46,18,29],
    [18,19,4,.2,0,0]]);
  const sea=finish(0x10b6ae,.32,.19,{envMapIntensity:1.2});
  const edge=finish(0x073c4a,.34,.23);
  plate(outline,-1.25,1.25,edge,.85,4);
  const inset=new T.ExtrudeGeometry(outline,{depth:.54,bevelThickness:.18,bevelSize:.24,bevelSegments:2});
  inset.scale(.91,.91,1);
  place(inset,sea,0,1.9,1.24);
  for(let i=0;i<5;i++){
    const x=(i-2)*3.3, h=[5,10,15,9,4][i];
    rod(x-.1*h,26-h/2,1.99,x+.1*h,26+h/2,1.99,1,ivory,8);
  }
  assemble(pick);

  const {ease,pressure}=EncorePhrases;
  const pickX=-157, gap=.022;
  const attackLine=w=>w.y+(w.Y-w.y)*(pickX-w.x)/(233.1-w.x);
  const first=attackLine(wires[0]),last=attackLine(wires[2]);
  const up=27, down=1;
  function animate(t){
    const {current,age,until}=EncorePhrases.guitar(t);
    const pass=age-2*gap;
    // Start outside the low E, cross three strings, clear the treble strings
    // and lift back into position. Even the shortest gap allows the return.
    let y=up;
    if(until<.065)y=up+(first-up)*ease(1-until/.065);
    else if(age<=2*gap)y=first+(last-first)*age/(2*gap);
    else if(pass<.028)y=last+(down-last)*ease(pass/.028);
    else y=down+(up-down)*ease((pass-.028)/.125);
    const lift=ease(Math.min((pass-.002)/.045,until/.062))*(age>=2*gap?1:0);
    const roll=Number.isFinite(age)?Math.sin(age*39)*Math.exp(-age*18):0;
    pick.position.set(pickX+(5+2*Math.sin(t*5))*lift,y,26.35+14*lift);
    root.rotation.z=.008*roll;
    root.rotation.x=.021*roll;
    pick.rotation.set(.57+.23*lift-.13*roll,.17+.18*roll,-.22+.16*lift+.05*roll,'ZYX');

    for(const [i,w] of wires.entries()){
      const n=current.notes[i];
      const dt=age-i*gap;
      const amount=pressure(dt,n.duration,n.velocity);
      const stop=fret(n.pitch-[40,45,50][i]);
      const stopU=(stop-w.x)/(233.1-w.x);
      const strength=amount*Math.exp(-Math.max(0,dt)*4)*n.velocity;
      const wave=dt>0&&strength>0?strength*Math.sin(dt*(46+4*i))*2.7:0;
      w.dot.visible=amount>.01;
      w.dot.position.set(stop+4,w.y+(w.Y-w.y)*stopU,26.8-1.6*amount);
      w.dot.scale.setScalar(amount);
      w.mat.emissive.setRGB(.02+.26*amount,.017+.59*amount,.013+.41*amount);
      const p=w.geo.attributes.position;
      for(let j=0;j<p.count;j++){
        const u=w.rest[3*j]+.5, v=u/stopU;
        const bend=u<=stopU?v:(1-u)/(1-stopU);
        const displacement=v<1?wave*Math.sin(pi*v):0;
        p.setXYZ(j,w.x+u*(233.1-w.x),w.rest[3*j+1]+w.y+u*(w.Y-w.y)+displacement,
          w.rest[3*j+2]+26.29+.17*u-amount*1.65*bend);
      }
      p.needsUpdate=true;
    }
  }
  animate(0);
  return {root,animate};
};
