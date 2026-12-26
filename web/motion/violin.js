// NaBis • four-string violin and pernambuco bow, in local studio units.
window.makeViolin = function makeViolin(T) {
  const root=new T.Group();
  root.name='NaBis • Honey';
  const pi=Math.PI,sin=Math.sin,cos=Math.cos, V=T.Vector3;
  const surfaces=new Map();
  function finish(color,metalness=.08,roughness=.29,other={}) {
    return new T.MeshStandardMaterial({color,metalness,roughness,...other});
  }
  const ebony=finish(0x191219,.13,.31);
  const finger=finish(0x23191a,.12,.32);
  const black=finish(0x0b0709,.02,.78);
  const dark=finish(0x491706);
  const red=finish(0x932a0b,.22,.21);
  const edge=finish(0xe88724,.21,.23);
  const pale=finish(0xf8c374,.06,.36);
  const pearl=finish(0xffecc4,.22,.22);
  const gold=finish(0xf2ab37,.76,.2);
  const chrome=finish(0xf0f0f8,.87,.17);
  const string=finish(0xfff9e6,.55,.18,{emissive:0x282420});
  const horsehair=finish(0xffefcf,.07,.45);
  // Long straight spruce grain and bookmatched, curly maple on the back.
  function wood(back) {
    const w=768,h=512,data=new Uint8Array(w*h*4);
    let seed=339281;
    const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
    for(let i=0;i<w;i++) for(let j=0;j<h;j++) {
      const x=i/w,y=j/h,v=Math.abs(y-.5),u=x+.026*v;
      const stripe=u*120+2.35*sin(16*u+v)+1.2*sin(31*v-13*u);
      const fibre=2*pi*(y*171+.28*sin(x*5+12*y)+.04*sin(x*34+34*y));
      const n=(rand()-.5)*.09+.04*sin(fibre)+.038*sin(fibre*.41)+.018*sin(fibre*.09);
      const flame=back ? .19*sin(stripe)+.08*sin(stripe*2)+.08*cos(4*stripe+v):.022*sin(20*u);
      const k=n+flame+.09*sin(x*3.4);
      const j0=4*(i+j*w);
      data[j0]=Math.min(255,215+88*k);
      data[j0+1]=Math.min(255,101+113*k);
      data[j0+2]=Math.min(255,28+53*k);
      data[j0+3]=255;
    }
    const map=new T.DataTexture(data,w,h,T.RGBAFormat);
    map.wrapS=map.wrapT=T.RepeatWrapping;
    map.colorSpace=T.SRGBColorSpace;
    map.magFilter=T.LinearFilter;
    map.minFilter=T.LinearMipmapLinearFilter;
    map.generateMipmaps=true;
    map.needsUpdate=true;
    return map;
  }
  const spruce=finish(0xffffff,.16,.245,{map:wood(false), vertexColors:true});
  const maple=finish(0xffffff,.16,.22,{map:wood(true), vertexColors:true});
  const ribs=finish(0xd1a48f,.19,.222,{map:maple.map});
  function place(geometry,material,x=0,y=0,z=0,rotation=null) {
    if(rotation) geometry.applyQuaternion(rotation);
    geometry.translate(x,y,z);
    if(material===maple||material===spruce||material===ribs) {
      const p=geometry.getAttribute('position'),uv=geometry.getAttribute('uv');
      for(let i=0;i<p.count;i++) uv.setXY(i,(p.getX(i)+303)/382,(p.getY(i)+.11*p.getZ(i)+118)/236);
    }
    if(!surfaces.has(material)) surfaces.set(material,[]);
    const parts=surfaces.get(material);
    parts.push(geometry.index ? geometry.toNonIndexed() : geometry);
    if(geometry.index) geometry.dispose();
  }
  function assemble(parent){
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
      bevelSegments:segments,curveSegments:8,steps:1
    });
    place(g,m,x,y,base+b,angle?rz(angle):null);
  }
  function pad(x,y,z,w,h,d,r,m,a=0,b=.32) {
    const X=w/2,Y=h/2;
    const s=contour([[-X+r,-Y],[X-r,-Y],[X,-Y,X,-Y+r],[X,Y-r],[X,Y,X-r,Y],
      [-X+r,Y],[-X,Y,-X,Y-r],[-X,-Y+r],[-X,-Y,-X+r,-Y]]);
    plate(s,z,z+d,m,b,2,x,y,a);
  }
  function tube(points,r,m,segments=22,n=8,closed=false){
    const curve=new T.CatmullRomCurve3(points.map(p=>new V(...p)),closed);
    place(new T.TubeGeometry(curve,segments,r,n,closed),m);
  }
  function sphere(x,y,z,X,Y,Z,m) {
    place(new T.SphereGeometry(1,20,12).scale(X,Y,Z),m,x,y,z);
  }
  // Sweep a rectangular parameter domain into a smooth plate. Adjacent
  // triangles share vertices, preserving the broad reflections on the arch.
  function surface(n,m,sample,material,reverse=false) {
    const points=[],colors=[],indices=[],uv=[];
    for(let i=0;i<=n;i++)for(let j=0;j<=m;j++) {
      const [x,y,z,col]=sample(i/n,j/m,i,j);
      points.push(x,y,z);uv.push(i/n,j/m);
      if(col) colors.push(...col);
      if(i<n&&j<m){
        const a=i*(m+1)+j,b=a+(m+1);
        indices.push(...(reverse?[a,a+1,b,b,a+1,b+1]:[a,b,a+1,b,b+1,a+1]));
      }
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(points,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    if(colors.length)g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    g.setIndex(indices); g.computeVertexNormals();
    place(g,material);
  }
  const half=new T.Path();
  half.moveTo(-297,0);
  half.bezierCurveTo(-297,79,-262,106,-225,106);
  half.bezierCurveTo(-178,106,-176,78,-151,77);
  half.bezierCurveTo(-149,77,-148,78,-147,79);
  half.bezierCurveTo(-146,61,-127,53,-103,53);
  half.bezierCurveTo(-81,53,-66,57,-64,73);
  half.bezierCurveTo(-62,71,-60,71,-57,71);
  half.bezierCurveTo(-44,71,-25,84,-1,84);
  half.bezierCurveTo(30,84,59,61,59,0);
  const coords=half.getPoints(20);
  const N=coords.length-1;
  function width(x){
    if(x<=-297||x>=59) return .01;
    let a=0,b=N;
    while(b-a>1){const i=(a+b)>>1;if(coords[i].x>x)b=i;else a=i;}
    const v=coords[a],w=coords[b];
    return v.y+(w.y-v.y)*(x-v.x)/(w.x-v.x);
  }
  const arch=(x,q)=>18.5+13.8*Math.max(0,1-((x+119)/178)**2)**.88*
                     Math.max(0,1-q*q)**1.58;
  const height=(x,y)=>arch(x,y/width(x));
  const outline=coords.concat(coords.slice(1,-1).reverse().map(v=>({x:v.x,y:-v.y})));
  function rim(scale,offset,z){
    return outline.map(v=>[scale*(v.x+119)-119,v.y*offset,z]);
  }
  const curves=outline.length;
  // Ribs inset below the overhanging rolled edges of the two plates.
  surface(curves,4,(a,b,i)=>{
    const v=outline[i%curves];
    return [-119+(v.x+119)*.98,v.y*.967,31.8*(b-.5)];
  },ribs,true);
  for(const s of [1,-1]){
    surface(N,40,(a,b,i)=>{
      const {x,y}=coords[i],q=b*2-1;
      const mix=Math.min(1,Math.max(0,(arch(x,q)-18.5)/12.6));
      const k=Math.pow(mix,.73);
      return [x,q*y,s*arch(x,q),[.48+.85*k,.132+1.16*k,.18+.72*k]];
    },s>0?spruce:maple,s<0);
    surface(curves,1,(a,b,i)=>{
      const v=outline[i%curves];
      return [v.x,v.y,s*(14.7+3.8*b)];
    },red,s>0);
    tube(rim(1,1,18*s),1.38,edge,300,7,true);
    tube(rim(1,1,15*s),1.13,dark,300,6,true);
    // Three strands of hand-inlaid purfling on each side.
    for(const [d,r,m] of [[4,.78,dark],[5.3,.77,pale],[6.4,.74,dark]]){
      const inlay=outline.map(v=>{
        const x=-119+(v.x+119)*(1-d/178);
        const y=v.y*(1-d/99);
        return [x,y,s*(height(x,y)+.12)];
      });
      tube(inlay,r,m,280,6,true);
    }
  }
  // Blackened f-holes on the arched spruce, with asymmetric terminal eyes,
  // inward-pointing nicks and a narrow shadowed lip.
  for(const s of [1,-1]) {
    const shape=contour([[-70,23],[-63,23,-60,32,-71,34],
      [-82,36,-93,31,-102,34],[-101,37],[-105,34],
      [-115,35,-132,37,-138,45],[-139,48,-135,50,-132,46],
      [-129,42,-122,43,-122,48],[-122,56,-142,56,-143,46],
      [-145,36,-124,32,-106,29],[-109,26],[-103,29],
      [-89,27,-66,36,-66,28],[-66,25,-69,28,-71,30],
      [-77,32,-79,24,-70,23]]);
    const g=new T.ExtrudeGeometry(shape,{depth:.7,bevelEnabled:false,curveSegments:12});
    const p=g.attributes.position;
    for(let i=0;i<p.count;i++){
      const x=p.getX(i), y=s*p.getY(i);
      p.setXYZ(i,x,y,height(x,y)+p.getZ(i)+1.4);
    }
    g.computeVertexNormals();black.side=T.DoubleSide;
    place(g,black);
  }

  // Sloped neck, heel and arched ebony fingerboard. The playing surface
  // intentionally has no frets. The four strings clear it along its length.
  const neckZ=x=>34-.093*(x-49);
  const a=-.097;
  const neckBody=contour([[31,-16],[65,-14],[102,-12],[176,-9.6],
    [204,-12],[204,12],[176,9.6],[102,12],[65,14],[31,16]]);
  const neckBase=new T.ExtrudeGeometry(neckBody,{depth:15,bevelThickness:2,
    bevelSize:2,bevelSegments:5,curveSegments:8});
  const np=neckBase.attributes.position;
  for(let i=0;i<np.count;i++){
    const x=np.getX(i);
    np.setZ(i,neckZ(x)+np.getZ(i)-18);
  }
  neckBase.computeVertexNormals();
  place(neckBase,pale);
  plate(contour([[37,-17],[56,-17,69,-16,75,-12],[75,12],
                 [63,17,48,17,37,17]]),-15.5,23,red,4,5);
  sphere(60,0,9,23,17,18,pale);
  sphere(57,0,-13,15,12,4,red);
  pad(58,0,-17.4,19,17,3.8,7.7,edge,0,.68);
  const fingerAt=x=>20-8*(x+53)/244;
  const top=(x,q)=>neckZ(x)+6.65-3.4*q*q;
  for(const s of [-1,1]){
    surface(25,1,(u,v)=>{
      const x=-53+244*u;
      return [x,s*fingerAt(x),top(x,s)-(1-v)*6.8];
    },ebony,s>0);
    surface(22,16,(u,v)=>{
      const x=-53+244*u,q=2*v-1;
      return [x,fingerAt(x)*q,top(x,q)-(s<0?6.8:0)];
    },finger,s<0);
    const x=s>0?191:-53;
    surface(16,1,(u,v)=>{
      const q=2*u-1;
      return [x,q*fingerAt(x),top(x,q)-(1-v)*6.8];
    },ebony,s<0);
  }
  tube(Array.from({length:11},(_,i)=>[190,12*(i-5)/5,top(190,(i-5)/5)+.78]),1.71,ebony,16);

  // The pegbox curves away from the top of the instrument. Model it in
  // profile and sweep it in Y to make the recessed channel and cheeks.
  function profile(points,lo,hi,m,b=.45,holes=[]) {
    const s=contour(points);
    for(const hole of holes)s.holes.push(contour(hole));
    const bevel=Math.min((hi-lo)*.43,b);
    const g=new T.ExtrudeGeometry(s,{depth:hi-lo-2*bevel,
      bevelSize:bevel,bevelThickness:bevel,bevelSegments:3,curveSegments:12});
    g.rotateX(pi/2);
    place(g,m,0,hi-bevel,0);
  }
  const cheek=[[188,-1],[220,-8,245,-25,268,-22],
               [304,-18],[305,5],[275,1,253,4,241,7],
               [217,11,205,20,188,23]];
  profile([[188,-2],[230,-17,257,-31,281,-18],[293,-9],
           [280,-5],[242,-10,210,7,188,13]],-12,12,red,1.3);
  profile([[191,7],[223,-6,248,-13,268,-17],[278,-14],
           [260,-7,222,2,191,16]],-9.6,9.6,black,.7);
  for(const s of [-1,1]){
    profile(cheek,s>0?9:-14,s>0?14:-9,red,1.5);
    tube([[190,s*12,23],[213,s*12,15],[239,s*12,8],[266,s*12,4],[283,s*12,4]],1.18,edge);
  }
  // Carved volute. Concentric scallops turn through 1.7 revolutions on
  // either side, with a solid central eye and two slim raised flutes.
  sphere(282,0,-8,23,20,22,red);
  for (const s of [1,-1]){
    const axis=s>0?1:-1;
    rod(282,axis*13,-8,282,axis*21,-8,19.5,red,36,16);
    const spiral=[],lip=[];
    for(let i=0;i<=70;i++){
      const u=i/70,t=-.51*pi+3.46*pi*u,r=21-18.5*u;
      const x=282+r*cos(t),z=-8+r*sin(t);
      spiral.push([x,s*(17+6*u),z]);
      lip.push([282+(r-1.6)*cos(t),s*(17.5+6*u),-8+(r-1.6)*sin(t)]);
    }
    tube(spiral,2.38,dark,75);
    tube(lip,1.93,edge,75);
    sphere(282,s*24,-8,5.5,2.8,5.5,red);
    tube([[265,s*4,2],[275,s*5,12],[287,s*5,13],[301,s*5,3],[304,s*5,-9],
          [300,s*5,-20],[283,s*5,-29],[270,s*5,-25]],1.34,dark,46);
  }

  const pegs=[];
  for(let i=0;i<4;i++){
    const s=i%2?-1:1, x=201+i*18.6, z=7-i*5.58;
    pegs.push([x,(1.5-i)*3.2,z+3.25]);
    rod(x,-s*17,z,x,s*30,z,2.9,ebony,22,4.27);
    rod(x,s*14.5,z,x,s*18,z,5.12,gold,20);
    rod(x,s*17.4,z,x,s*24.4,z,5.36,ebony,20,3.3);
    rod(x,s*24.4,z,x,s*26.2,z,4.55,gold,20);
    sphere(x,s*33.6,z,9.42,8.35,4.36,ebony);
    rod(x,s*39.4,z,x,s*43,z,3.33,ebony,20,2.33);
    rod(x,s*42.3,z,x,s*43.45,z,2.1,pearl,16,1.36);
    rod(x,-s*17.1,z,x,-s*17.5,z,1.76,pearl,16);
    for(let j=0;j<4;j++) rod(x,(1.5-i)*3.2+j*.8-1.2,z,x,(1.5-i)*3.2+j*.8-.45,z,3.56,[gold,chrome,red,edge][i],12);
  }

  // Endpin and arched ebony tailpiece with a gold saddle and four tuners.
  rod(-293,0,2,-309,0,2,4.4,ebony,22,6.1);
  rod(-305,0,2,-306.5,0,2,5.73,gold,22);
  for(const s of [-1,1])tube([[-304,4*s,2],[-301,7*s,17],[-295,7*s,23],[-279,6*s,27]],1.51,ebony);
  const tail=contour([[-288,-8],[-254,-6,-230,-12,-190,-21],[-178,-22,-169,-20,-165,-19],
    [-158,-8,-158,8,-165,19],[-169,20,-178,22,-190,21],[-230,12,-254,6,-288,8]]);
  const tailGeo=new T.ExtrudeGeometry(tail,{depth:5,bevelSize:1.75,bevelThickness:1.54,
                                              bevelSegments:4,curveSegments:12});
  const tailTop=(x,y)=>30+(x+288)*.136-.0052*y*y;
  const tp=tailGeo.attributes.position;
  for(let i=0;i<tp.count;i++)tp.setZ(i,tailTop(tp.getX(i),tp.getY(i))+tp.getZ(i)-6.4);
  tailGeo.computeVertexNormals();
  place(tailGeo,finger);
  tube([[-168,-18,tailTop(-168,18)],[-164,0,tailTop(-164,0)],[-168,18,tailTop(-168,18)]],1.03,gold);
  for(let i=0;i<5;i++){
    const x=-248+i*3.1,h=[3,8,13,10,5][i];
    rod(x-.1*h,-h/2,tailTop(x,0)+.41,x+.1*h,h/2,tailTop(x,0)+.41,.7,pearl,9);
  }
  for(const y of [-13,-4.33,4.33,13]){
    const z=tailTop(-181,y);
    stud(-182,y,z-.2,3.4,1.68,ebony);
    stud(-182,y,z+.45,1.5,3.46,chrome);
    stud(-182,y,z+3.1,3.05,1.9,gold,18);
    stud(-182,y,z+4.92,1.96,.29,ebony);
    rod(-176,y,z,-170,y,z+1.18,1.54,chrome);
  }

  // Bridge, pierced in profile. The crown follows the string radius and
  // the legs end on two separate feet at the carved height of the table.
  const bridge=[
    [-23,30],[-23,34],[-17,34],[-20,39,-23,41,-24,42],
    [-25,45,-23.5,50,-21,56],[-10,62,10,62,21,56],
    [23.5,50,25,45,24,42],[23,41,20,39,17,34],[23,34],[23,30],
    [11,30],[11,35],[5,40,-5,40,-11,35],[-11,30]
  ];
  const pierced=[
    [[0,45],[-1,47,-8,50,-6,53],[-4,56,-1,55,0,53],
        [1,55,4,56,6,53],[8,50,1,47,0,45]],
    ...[-1,1].map(s=>[[11,40],[8,45,12,49,15,49],[19,49,19,45,16,44],
       [13,43,13,39,15,37]].map(row=>row.map((v,j)=>j%2?v:s*v)))
  ];
  const base=contour(bridge);
  for(const hole of pierced)base.holes.push(contour(hole));
  const bg=new T.ExtrudeGeometry(base,{depth:3.34,bevelThickness:.39,bevelSize:.39,bevelSegments:2,curveSegments:8});
  bg.rotateX(pi/2);bg.rotateZ(pi/2);place(bg,pale,-105,0,0);
  const contact=new V(-81,0,0);
  let slope;
  const bridgePoint=new V(),nut=new V();
  for(let i=0;i<4;i++){
    const y=1.5-i,Y=y*10.65, peak=60.81-.009*Y*Y;
    const end=top(190,y*.54)+2.25;
    const r=.68-.07*i;
    const wire=i===0?gold:string;
    // This part lies on the treble E string.
    if(i===3){
      const u=(contact.x+103)/293;
      bridgePoint.set(-103,Y,peak);
      nut.set(190,y*6.28,end);
      slope=Math.atan2(peak-end,293);
      contact.y=Y+u*(y*6.28-Y);
      contact.z=peak+u*(end-peak)+r+.94;
    }
    rod(-176,8.66*y,tailTop(-176,8.66*y)+1,-103,Y,peak,r,wire);
    rod(-103,Y,peak,190,y*6.28,end,r,wire);
    rod(190,y*6.28,end,...pegs[[0,2,3,1][i]],r*.95,wire);
    rod(-176,8.66*y,tailTop(-176,8.66*y)+1,-158,9.15*y,
      .753*(tailTop(-176,8.66*y)+1)+.247*peak,r+.35,[red,gold,chrome,ebony][i]);
  }
  // An ebony chin cup curves out from the lower bout.
  const chin=contour([[-298,-12],[-298,-54,-273,-88,-242,-94],
    [-218,-98,-203,-82,-219,-63],[-234,-41,-257,-39,-267,-14],
    [-274,3,-288,5,-298,-12]]);
  const cg=new T.ExtrudeGeometry(chin,{depth:6,bevelSize:3.1,bevelThickness:3.1,bevelSegments:6,curveSegments:20});
  const cp=cg.attributes.position;
  const cn=cg.attributes.normal;
  for(let i=0;i<cp.count;i++){
    const x=cp.getX(i),y=cp.getY(i);
    cp.setZ(i,cp.getZ(i)+32+(.0027*(x+259)**2+.0029*(y+54)**2));
    // Transform cap normals analytically to keep the curved ebony smooth.
    const n=new V(cn.getX(i)-cn.getZ(i)*.0054*(x+259),
                  cn.getY(i)-cn.getZ(i)*.0058*(y+54),cn.getZ(i)).normalize();
    cn.setXYZ(i,n.x,n.y,n.z);
  }
  place(cg,ebony);
  for(const [x,y] of [[-298,-26],[-291,-52]]){
    rod(x+8,y,36,x,y,28,2.4,chrome);
    rod(x,y,-19,x,y,29,1.58,chrome);
    rod(x,y,-10,x,y,14,2.78,chrome,14);
    rod(x,y,-19,x+14,y,-19,2.22,chrome);
    pad(x+15,y,-21.5,9,13,3,3,ebony);
  }
  assemble(root);
  const pivot=new T.Group(), bow=new T.Group();
  bow.name='Bow';
  root.add(pivot);
  pivot.add(bow);
  pivot.position.copy(contact);
  // The stick has a slight camber, while the taut hair remains straight.
  const yBow=-129;
  const stick=new T.CatmullRomCurve3([
    [-300,yBow,0],[-208,-129,0],[-90,-126,0],
    [75,-123,0],[189,-123,0],[267,-126,0],[303,-131,0]
  ].map(p=>new V(...p)));
  place(new T.TubeGeometry(stick,48,3.54,10,false),red);
  tube([[-299,-128,3.1],[-205,-128,3.1],[-82,-125,3.1],[80,-122,3.1],
    [189,-122,3.1],[266,-125,3.1],[301,-130,3.1]],.44,edge,56);
  rod(-309,yBow,0,-294,yBow,0,4.7,chrome,8);
  rod(-307,yBow,0,-305,yBow,0,4.84,ebony,8);
  rod(-300,yBow,0,-293,yBow,0,4.84,ebony,8);
  pad(-269,-122,-5.7,44,13,11.4,3.2,ebony,0,.81);
  pad(-258,-115,-5.68,27,6,11.36,1.8,ebony,0,.64);
  block(-246,-116,0,6,10.8,12.42,chrome);
  block(-270,-129.3,0,46,2.9,11.5,chrome);
  for(const side of [-1,1]){
    stud(-272,-121,5.67*side,3.62,.35*side,gold);
    stud(-272,-121,6*side,2.19,.44*side,pearl);
  }
  rod(-241,-128.6,0,-216,-128.1,0,4.74,ebony,14);
  rod(-216,-128.1,0,-180,-127.6,0,4.35,chrome,14);
  for(let i=0;i<15;i++) rod(-216+i*2.35,-128.1+.03*i,0,-215+i*2.35,-128.1+.03*i,0,4.41,i%4?gold:ebony,14);
  const tip=contour([[283,-126],[306,-135],[309,-132],[302,-115],[302,-111],
                     [292,-111],[295,-119,291,-122,283,-126]]);
  plate(tip,-4.88,4.88,red,.76);
  block(297.2,-110.9,0,11.35,1.97,10.2,pearl);
  for(let i=0;i<6;i++){
    rod(-243,-114,(i-2.5)*1.62,297,-112,(i-2.5)*1.62,.94,horsehair,7);
  }
  block(25,-113.1,0,536,1.9,9.36,horsehair,.0037);
  // Align the centre of the hair ribbon with local Y. The wood faces
  // outwards (+Z), so the hair can slide without cutting through the strings.
  for(const parts of surfaces.values()) for(const g of parts){
    g.translate(-27,113,0).rotateZ(-Math.atan2(2,540)).rotateX(-pi/2).rotateZ(pi/2);
  }
  assemble(bow);
  // A small reflection shows where the E string is stopped. Its vibrating
  // length halves per octave. Leave the open string and rests unmarked.
  const glint=new T.Mesh(new T.SphereGeometry(3.2,16,10),new T.MeshBasicMaterial({color:0xffe6a3}));
  glint.name='Stop';
  root.add(glint);
  function animate(t){
    const {offset,pitch,finger,vibrato}=EncorePhrases.violin(t);
    glint.visible=finger>.01;
    glint.scale.setScalar(finger);
    if(glint.visible)glint.position.lerpVectors(bridgePoint,nut,2**((76-pitch)/12)+.003*vibrato);
    // Keep the ribbon tangent at the contact point as the wrist turns.
    const roll=.286+.015*sin(.94*t)+.00031*offset;
    pivot.rotation.set(roll,slope,.00026*offset,'YXZ');
    bow.position.y=53+offset;
  }
  animate(0);
  return {root,animate};
};
