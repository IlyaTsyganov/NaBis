/* NaBis — silent brass study. Local +X follows the open bell.
   All surfaces and details are generated in instrument space, including
   the inner bell, receivers and three moving valve stems. */
window.makeTrumpet = function makeTrumpet(T) {
  'use strict';
  const root = new T.Group(), body = new T.Group();
  root.add(body);
  const pi = Math.PI, tau = pi*2, {cos, sin} = Math;
  const V = (x,y,z) => new T.Vector3(x,y,z);
  const mat = (color,metalness,roughness,other) =>
    new T.MeshStandardMaterial({color,metalness,roughness,...other});
  const gold = mat(0xffb636,.913,.195);
  const honey = mat(0xf19a23,.867,.24);
  const bright = mat(0xffd675,.962,.154);
  const shade = mat(0x865018,.834,.28);
  const bronze = mat(0xc77829,.89,.23);
  const sterling = mat(0xd0d5df,.925,.18);
  const dark = mat(0x191829,.51,.26);
  const pearl = mat(0xfffaeb,.19,.19);
  const teal = mat(0x145057,.39,.2);
  const inner = mat(0xffffff,.82,.29,{vertexColors:true});
  const along = V(0,1,0);

  // The brass pieces are grouped by finish. Their separate vertices preserve
  // hard joints, solder seams and smooth round profiles without a scene per screw.
  const pools = new Map();
  function part(geometry,material,x=0,y=0,z=0,axis='y') {
    if (axis==='x') geometry.rotateZ(-pi/2);
    if (axis==='z') geometry.rotateX(pi/2);
    geometry.translate(x,y,z);
    if (!pools.has(material)) pools.set(material,[]);
    pools.get(material).push(geometry);
    return geometry;
  }
  function finish() {
    for(const [material,parts] of pools) {
      let n=0, indices=0;
      for(const geo of parts){
        n+=geo.attributes.position.count;
        indices+=geo.index.count;
      }
      const result=new T.BufferGeometry();
      const triangles=n>65535?new Uint32Array(indices):new Uint16Array(indices);
      for(const name of material.vertexColors?['position','normal','color']:['position','normal']){
        const values=new Float32Array(n*3);
        let offset=0;
        for(const geo of parts){
          const array=geo.attributes[name].array;
          values.set(array,offset); offset+=array.length;
        }
        result.setAttribute(name,new T.BufferAttribute(values,3));
      }
      let j=0,k=0;
      for(const geo of parts){
        for(const a of geo.index.array) triangles[j++]=k+a;
        k+=geo.attributes.position.count;
        geo.dispose();
      }
      result.setIndex(new T.BufferAttribute(triangles,1));
      body.add(new T.Mesh(result,material));
    }
    pools.clear();
  }
  const turn = (axis,x,y,z,profile,m=gold,n=36) =>
    part(new T.LatheGeometry(profile.map(([r,u])=>new T.Vector2(r,u)),n),m,x,y,z,axis);
  const rod = (axis,x,y,z,r,h,m=gold,n=28) =>
    part(new T.CylinderGeometry(r,r,h,n),m,x,y,z,axis);
  const ball = (x,y,z,r,m=bright) =>
    part(new T.SphereGeometry(r,20,12),m,x,y,z);
  function ring(axis,x,y,z,r,w,m=bright,n=36){
    const g=new T.TorusGeometry(r,w,8,n);
    if(axis==='x')g.rotateY(pi/2);
    if(axis==='y')g.rotateX(pi/2);
    return part(g,m,x,y,z);
  }
  function link(a,b,r,m=gold,n=18){
    const delta=V(...b).sub(V(...a)), mid=V(...a).addScaledVector(delta,.5);
    const g=new T.CylinderGeometry(r,r,delta.length(),n);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(along,delta.normalize()));
    part(g,m,mid.x,mid.y,mid.z);
  }
  function pipe(points,r,m=gold,steps=36,sides=20) {
    const curve=new T.CatmullRomCurve3(points.map(p=>V(...p)),false,'centripetal');
    return part(new T.TubeGeometry(curve,steps,r,sides,false),m);
  }
  // Constant-bore, tangent semicircular tuning slides. Positive sense goes right.
  function bow(start,top,lower,tip,z,r,m=gold,end=start) {
    const half=(top-lower)*.5, sign=tip>start?1:-1;
    const edge=tip-sign*half, cy=(top+lower)*.5;
    const path=new T.CurvePath();
    path.add(new T.LineCurve3(V(start,top,z),V(edge,top,z)));
    const k=half*.5522847498;
    path.add(new T.CubicBezierCurve3(V(edge,top,z),V(edge+sign*k,top,z),
      V(tip,cy+k,z),V(tip,cy,z)));
    path.add(new T.CubicBezierCurve3(V(tip,cy,z),V(tip,cy-k,z),
      V(edge+sign*k,lower,z),V(edge,lower,z)));
    path.add(new T.LineCurve3(V(edge,lower,z),V(end,lower,z)));
    part(new T.TubeGeometry(path,80,r,24,false),m);
  }
  // A socket with two rolled beads and a hairline dark edge.
  function socket(x,y,z,r,len,m=bright){
    const h=len*.5;
    turn('x',x,y,z,[[r-1.6,-h],[r-.25,-h],[r,-h+.55],[r,h-.55],
      [r-.25,h],[r-1.6,h]],m,28);
    ring('x',x-h+1.6,y,z,r,.57,m,24);
    ring('x',x+h-1.6,y,z,r,.57,m,24);
    ring('x',x-h+2.7,y,z,r+.04,.29,shade,24);
  }
  const bellY=46,bellZ=18;
  // Bell branch: the rim curls all the way back onto a thin inner wall.
  const contour=[
    [10.8,-49],[11.3,-4],[11.9,48],[12.5,81],[13.2,110],[14.5,137],
    [16.4,162],[18.7,183],[21.4,201],[24.5,216],[28.2,230],[32.5,242],
    [36.7,252],[41,260],[46,268],[51,275],[57,282],[63.5,288],
    [70,293],[76.5,297],[83.5,300],[89.5,302],[95,303.5],[98.5,304.2]
  ];
  turn('x',0,bellY,bellZ,contour,gold,112);
  const bore=turn('x',0,bellY,bellZ,
    contour.map(([r,u])=>[r-1.1,u+.85]).reverse(),inner,112);
  const position=bore.attributes.position;
  const colors=new Float32Array(position.count*3);
  const deep=new T.Color(0x381109), edge=new T.Color(0xffbb42), c=new T.Color();
  for(let i=0;i<position.count;i++){
    const r=Math.hypot(position.getY(i)-bellY,position.getZ(i)-bellZ);
    const f=Math.min(1,Math.max(0,(r-10)/79));
    c.copy(deep).lerp(edge,Math.pow(f,.88));
    c.toArray(colors,3*i);
  }
  bore.setAttribute('color',new T.BufferAttribute(colors,3));
  // Sink the bore into shadow before the rear bracing can catch reflections.
  rod('x',87,bellY,bellZ,11.8,1.3,mat(0x190c07,.07,.87));
  ring('x',304.3,bellY,bellZ,98.35,2.52,bright,128);
  ring('x',302.93,bellY,bellZ,95.3,.75,bronze,112);
  for(const [x,r,w,m] of [[134,14.39,.67,bright],[140,14.85,.54,bright],[142,15,.36,shade],
      [208,23,.57,bright],[210,23.44,.36,bronze],[214,24.34,.73,bright]]){
    ring('x',x,bellY,bellZ,r,w,m,52);
  }

  // First valve outlet, reverse bend and bell throat.
  bow(-48,bellY,-65,-209,bellZ,10.68,gold,-104);
  socket(-157,bellY,bellZ,11.8,12,bright);
  socket(-159,-65,bellZ,11.8,12,bright);
  socket(-112,-65,bellZ,12.05,19,gold);
  socket(-39,bellY,bellZ,12.36,20,bright);
  // Silver cup with an actual entrance bore and a warm brass receiver.
  const leadY=24,leadZ=-19;
  turn('x',0,leadY,leadZ,[
    [1.5,-229],[1.5,-287],[3,-291],[7,-294],[11.4,-299],[12.9,-304],
    [13.55,-308],[15.2,-309.5],[18.5,-309.5],[20.1,-308],[20.6,-305],
    [20.4,-301.8],[19.1,-300.7],[17.9,-300.6],[17.4,-299.8],[17.1,-294.5],
    [15.3,-290],[12.5,-286.2],[9.3,-281],[7.3,-275],[7.15,-273],
    [8.4,-271],[8.65,-269],[8.1,-267.5],[6.9,-267],[6.7,-264],[6.45,-243],
    [6,-228]],sterling,64);
  ring('x',-304.2,leadY,leadZ,20,.75,bright);
  ring('x',-295.2,leadY,leadZ,17.1,.69,sterling);
  rod('x',-288,leadY,leadZ,2.2,1.3,dark);
  rod('x',-245,leadY,leadZ,8.4,25,honey);
  socket(-246,leadY,leadZ,10.65,28,bright);
  for(const x of [-253,-249,-245])ring('x',x,leadY,leadZ,10.7,.45,bronze);
  // Main tuning slide and mouthpipe, offset behind the bell tube.
  bow(-233,leadY,-73,188,leadZ,8.94,gold,20);
  socket(-211,leadY,leadZ,10,26,gold);
  for(const y of [leadY,-73]){
    rod('x',90,y,leadZ,10.25,69,honey);
    socket(55,y,leadZ,11.36,10,sterling);
    socket(124,y,leadZ,11.36,11,bright);
    socket(105,y,leadZ,10.9,8,sterling);
  }
  // Hand braces join the bell tube and the leadpipe.
  for(const x of [-185,-102,72]){
    const y=x===-185?36:bellY;
    link([x,leadY,-18],[x,y,18],3.72,bright);
    ball(x,leadY,-11,5.45,honey); ball(x,y,10,5.5,honey);
  }
  // Adjustable finger hook on the receiving side.
  pipe([[-158,31,-19],[-158,40,-19],[-163,50,-19],[-176,55,-19],[-185,51,-19]],3.1,sterling);
  ball(-185,51,-19,3.8,sterling);

  const valves=[],mint=new T.Color(0x20eac3);
  for(let i=0;i<3;i++){
    const x=-82+40*i;
    // Valve casing, cork gasket and lower cap.
    turn('y',x,0,0,[[0,-114],[11,-114],[14,-113.5],[15.3,-112],
      [15.6,-109],[15.6,-102],[14,-101],[13.6,-99],[13.6,-95],
      [14.2,-94],[14.2,35],[14.6,36],[14.6,57],[15.1,58],[15.1,69],
      [14.3,70],[12,71],[10,72],[7,72],[6,70]],gold,44);
    rod('y',x,43,0,14.83,39,honey);
    rod('y',x,70,0,7.85,4,dark);
    rod('y',x,-114,0,5.1,1,dark);
    for(const [y,r,w,m] of [[-111.7,15.2,.82,bright],[-104,15.45,.76,bright],
        [-100,13.95,.58,shade],[-95,14,.62,bright],[18.3,14.28,.6,bronze],
        [21,14.4,1.26,bright],[56,14.8,.82,sterling],[59,15.3,.62,shade],
        [67,15.14,1.65,bright],[70.7,11,.74,bright]]){
      ring('y',x,y,0,r,w,m,36);
    }
    for(let j=0;j<36;j++){
      const a=j*tau/36;
      rod('y',x+15.2*sin(a),62.9,15.2*cos(a),.53,4.9,j%2?bright:bronze,5);
    }
    const piston = new T.Group(); root.add(piston);
    const cap=pearl.clone();
    valves.push({piston,cap});
    piston.name='Valve '+(i+1);
    piston.position.x=x;
    function movable(profile,m,n=40){
      piston.add(new T.Mesh(new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),n),m));
    }
    movable([[4.8,54],[4.8,94],[6,95],[6.7,99],[11,101.5],[15,102.2],
      [16.2,103.3],[16.4,108.7],[15.5,110],[13.8,110.5],[13.1,109]],sterling);
    movable([[9,101],[11.5,100.3],[15,101.1],[16.3,102.2],[16.3,103.7],
      [15.7,104.1]],bright);
    movable([[13.7,108.7],[13.7,110.1],[13,111.1],[11.4,111.8],[6,112.3],[0,112.6]],cap);
    movable([[16.28,105.5],[16.63,106],[16.6,107.1],[16.35,107.7]],teal);
  }
  for(const x of [-62,-22]){
    rod('x',x,6,0,8.8,19,gold);
    rod('x',x,-83,0,4.45,22,bright);
  }
  // Bell outlet and tuning-slide elbows are physically offset from the bores.
  pipe([[-105,-65,18],[-99,-65,18],[-92,-65,16],[-84,-65,9],
    [-82,-65,0]],10.68,gold,22,24);
  pipe([[21,-73,-19],[14,-73,-19],[6,-73,-17],[-1,-73,-9],
    [-2,-73,0]],8.94,gold,22,24);
  // The first and third valve loops sit on either side of the centre knuckle.
  bow(-83,5,-36,-153,0,8.05,gold);
  bow(-2,3,-40,118,10,8.25,gold);
  for(const [x,y,z] of [[-113,5,0],[-113,-36,0],[34,3,10],[34,-40,10],[94,3,10],[94,-40,10]]){
    socket(x,y,z,9.45,13,sterling);
  }
  // Thumb saddle, slide ring and their mounting bosses.
  ring('z',70,24,10,14.4,3.1,bright,48);
  rod('y',70,10,10,4,8,gold);
  socket(70,3,10,9.36,14,bright);
  pipe([[-143,26,0],[-139,19,0],[-132,17,0],[-124,20,0],[-120,25,0]],2.9,bright);
  rod('y',-132,14,0,3.5,8,bright);
  for(const x of [-143,-120])ball(x,x===-143?26:25,0,3.42,bright);
  // Short second valve knuckle stands proud of the casing.
  pipe([[-42,-2,10],[-42,-2,31],[-42,-6,42],[-42,-17,46],
    [-42,-28,42],[-42,-32,31],[-42,-32,10]],7.65,gold,44,22);
  for(const y of [-2,-32]){
    rod('z',-42,y,21,8.72,12,bright);
    ring('z',-42,y,26,8.65,.58,sterling);
  }
  // Main-slide water lever, spring, axle and pad.
  rod('y',149,-83,-19,4.2,8,gold);
  rod('y',149,-88,-19,6,3,dark);
  rod('y',149,-90,-19,6.65,2.3,sterling);
  link([131,-78,-19],[130,-89,-19],3.6,bright);
  rod('z',130,-89,-19,4.55,19,sterling);
  pipe([[149,-91,-19],[130,-89,-19],[106,-94,-19],[97,-95,-19]],2,sterling,24,12);
  const pad=new T.SphereGeometry(1,18,10);pad.scale(8.7,2.5,6.3);
  part(pad,sterling,97,-95,-19);

  finish();
  // Only short, eased piston movements; the outer rig owns all rotation.
  function animate(t,enter,exit,p){
    const mix=Math.min(1,Math.max(0,(enter-.5)*2))*(1-Math.min(1,exit*3));
    const {mask,press:depth}=EncorePhrases.trumpet(t);
    const {levels,wheel,energy}=EncorePhrases.frame('trumpet',t);
    root.rotation.z=.017*energy+.012*(levels[3]||0)+.03*(wheel[6]||0);
    for(let i=0;i<3;i++){
      const {piston,cap}=valves[i];
      const press=mix*((mask>>i)&1)*depth;
      piston.position.y=-10.5*press;
      cap.color.copy(pearl.color).lerp(mint,press);
      cap.emissive.copy(mint).multiplyScalar(press*.5);
    }
  }
  return {root,animate};
};
