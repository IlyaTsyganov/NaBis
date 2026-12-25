window.makeKeys=function(T){
  const {put,mesh,std,basic,box,drum,ring,slab,sheet,face,pad,step}=instrumentShapes;
  const root=new T.Group(),bed=put(root,new T.Group()),keys=[],dials=[];
  const shell=std(0x1b2445,.42,.33),cobalt=std(0x353c69,.45,.28),chrome=std(0xa6afce,.76,.26),
    navy=std(0x0d1020,.14,.4),black=std(0x080a16,.18,.47),stripe=basic(0x8affef),
    graphite=std(0x120f21,.32,.38),silk=std(0x616d8f,.55,.31),pink=basic(0xc3b5ff);
  slab(bed,724,284,58,18,6,shell,0,0,-12);
  slab(bed,720,281,9,16,3,navy,0,0,-39);
  slab(bed,720,281,4,16,1.3,silk,0,0,-31);
  slab(bed,724,92,42,12,4,cobalt,0,96,20);
  slab(bed,688,70,6,6,2,shell,0,96,41);
  slab(bed,675,189,4,6,1.3,black,0,-40,18);
  box(bed,662,7,10,navy,0,46,34);
  box(bed,649,2,2,stripe,0,50,40);
  for(const s of [-1,1]){
    slab(bed,27,284,67,13,5,cobalt,s*349,0,10);
    slab(bed,7,261,5,3.4,1.6,silk,349*s,0,44);
    box(bed,2,191,1.4,stripe,349*s,-13,46.6);
    for(const y of [-120,120])drum(bed,3,3,chrome,349*s,y,46,14);
    for(let i=0;i<9;i++){
      const vent=slab(bed,5,42,3,2,1.2,black,s*(264+i*8),96,44);
      vent.rotation.z=-s*.12;
    }
  }
  for(const s of [-1,1])for(const x of [190,308])for(const y of [-90,90]) {
    drum(bed,12,5,black,x*s,y,-44,22);
  }
  for(let i=-2;i<=2;i++){
    const a=drum(bed,8,6,black,i*31,142,8,24);
    a.rotation.x=0;ring(bed,6.1,1.5,chrome,i*31,145,8).rotation.x=Math.PI/2;
  }
  // OLED trace and moving pad lights on a high-resolution canvas.
  const panel=pad(1344,252),ctx=panel.getContext('2d');
  ctx.scale(4,4);
  slab(bed,173,54,4,7,1.7,black,0,96,45);
  const scope=face(bed,panel,168,50,6,0,96,47.4);
  for(let i=0;i<4;i++){
    const x=-229+i*40;
    const knob=put(bed,new T.Group(),x,96,46);
    dials.push(knob);
    drum(knob,17.2,2,navy,0,0,0,36);
    drum(knob,14.2,18,silk,0,0,9,36);
    drum(knob,12.6,2,graphite,0,0,18,36);
    ring(knob,13,.83,chrome,0,0,18.3);
    box(knob,2.1,8,.95,stripe,0,8,19.5);
    for(let j=0;j<20;j++){
      const a=j*Math.PI/10;
      box(knob,1.6,1.6,14,navy,14*Math.cos(a),14*Math.sin(a),9.2).rotation.z=a;
    }
  }
  const pads=[];
  for(let row=0;row<2;row++)for(let i=0;i<7;i++){
    const x=108+i*21,y=84+row*23;
    slab(bed,19,19,3,3.4,1,black,x,y,45);
    const m=slab(bed,17,17,6,3,1.6,cobalt,x,y,48);
    pads.push(m);
  }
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
  // Batch only the rigid housing. Keep all moving parts independent.
  const independent=[...pads,...dials,scope];
  bed.remove(...independent);batch(bed);bed.add(...independent);
  // 37 keys. The local pivot is the rear hinge. Each press lowers only the tip.
  for(let i=0;i<22;i++)for(let d=0;d<2;d++){
    if(d&&(i===21||i%7===2||i%7===6))continue;
    const x=(i-10.5+.5*d)*30, group=put(root,new T.Group(),x,42,d?47:29);
    const w=d?17.8:28.85,h=d?102:165;
    const mat=std(d?0x10142b:0xe1e7fa,d?.23:.07,d?.29:.31);
    const piece=slab(group,w,h,d?21:18,d?3.5:3.2,2.4,mat,0,-h/2,0);
    if(!d)box(group,w-3,3,3,silk,0,-h+.4,-5.5);
    const lit=basic(d?0x76feec:0xe4edff);
    box(group,w-4,2.5,1.5,lit,0,-h+6,d?10:9);
    keys.push({group,x,mat,lit,d,i,orig:mat.color.clone(),initial:group.position.z});
  }
  const mint=new T.Color(0x13efcc),lit=new T.Color(0x05a897);
  const paint=(t,p)=>{
    ctx.fillStyle='#06132b';ctx.fillRect(0,0,336,63);
    for(let i=0;i<41;i++){
      ctx.fillStyle='#192e43';ctx.fillRect(i*8,0,.5,63);
      if(i<8)ctx.fillRect(0,i*8,336,.5);
    }
    for(let j=2;j>=0;j--){
      ctx.strokeStyle=['#affff0','#52c8ed','#a987ff'][j];
      ctx.lineWidth=j?1.35:2.1;ctx.beginPath();
      for(let x=0;x<=336;x++){
        const amp=Math.sin(x*Math.PI/336),a=x*.087+t*4+j*.44;
        ctx.lineTo(x,30+amp*(13*Math.cos(a)+6*Math.sin(x*.224-6*t+j*.6)+3*Math.cos(.18*x+1.6*t)));
      }ctx.stroke();
    }
    ctx.fillStyle='#80ffe8';ctx.fillRect(5,57,326*p,2.3);scope.material.map.needsUpdate=true;
  };
  return {root,animate(t,enter,exit,p){
    paint(t,p);
    for(const [i,m] of pads.entries())m.material=Math.sin(i*12.37+t*6+i*i)<.47?cobalt:(i%3?stripe:pink);
    for(const [i,m] of dials.entries())m.rotation.z=.36*Math.cos(i*2+t*1.95)+.98*Math.sin(i+3);
    for(const k of keys){
      const phase=t*6.2,order=Math.floor(phase);
      let value=0;
      for(let j=0;j<3;j++){
        const pos=Math.round(6*Math.cos((order-j)*.76)+10.5);
        const delta=k.i-pos;
        const age=phase-order+j;
        if(k.d?delta===1:delta===0||delta===-4||delta===4)
          value=Math.max(value,step(age,0,.42)*(1-step(age,.74,2.8)));
      }
      k.group.rotation.x=value*.061;
      k.mat.color.copy(k.orig).lerp(mint,value*.8);k.mat.emissive.copy(lit).multiplyScalar(value*.73);
      k.lit.color.copy(k.orig).lerp(mint,value);
      const f=step(enter,.09+.013*k.i,.59+.013*k.i);
      k.group.position.z=k.initial+(1-f)*(56+12*Math.sin(k.i));
    }
  }};
};
