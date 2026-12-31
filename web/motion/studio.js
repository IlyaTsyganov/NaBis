// Interactive studio. All dimensions in stage units at 1280 × 800.
window.OrbitStudio = (function(T) {
  'use strict';
  const {sin,cos,PI}=Math, unit=x=>Math.min(1,Math.max(0,x));
  const ease=x=>(x=unit(x),x*x*(3-2*x));
  const ramp=(x,a,b)=>ease((x-a)/(b-a));
  function renderDensity(width,height,ratio=window.devicePixelRatio||1){
    if(window.NaBisLyrics)
      return Math.min(1.75,Math.max(1,ratio),Math.sqrt(1600000/Math.max(1,width*height)));
    // Supersample normal displays, retain Retina detail, bound render-target memory.
    return Math.min(2,Math.max(1.5,ratio),Math.sqrt(12000000/Math.max(1,width*height)));
  }
  let renderer,scene,camera,rig,old,glow,failed;
  const stash=new Map();
  const makers={vinyl:'makeVinyl',tape:'makeTape',keys:'makeKeys',mic:'makeMic',drums:'makeDrums',guitar:'makeGuitar',trumpet:'makeTrumpet',violin:'makeViolin',accordion:'makeAccordion',dj:'makeDJ'};
  function actorFor(variant){
    if(!stash.has(variant)){
      const actor=window[makers[variant]](T);
      const anisotropy=Math.min(16,renderer.capabilities.getMaxAnisotropy());
      actor.root.traverse(node=>{
        const materials=Array.isArray(node.material)?node.material:[node.material];
        for(const material of materials){
          const map=material?.map;
          if(map && map.anisotropy<anisotropy){map.anisotropy=anisotropy;map.needsUpdate=true;}
        }
      });
      stash.set(variant,actor);
    }
    return stash.get(variant);
  }
  function configure(w,h,scale,cy,dpr){
    const fov=2*Math.atan(h/(scale*3100))*180/PI;
    const key=[w,h,cy,fov,dpr].join('/');
    if(old!==key){
      renderer.setSize(Math.round(w*dpr),Math.round(h*dpr),false);
      camera.fov=fov;camera.setViewOffset(w,h,0,h*(.5-cy),w,h);old=key;
    }
  }
  let warming;
  function prewarm(looks){
    if(warming)return warming;
    warming=(async()=>{
      const started=performance.now();
      if(!T || !CSS.supports('clip-path','path(evenodd, "M0 0 H10 V10 Z")'))
        return {prepared:0,fallback:true};
      try{
        if(!renderer)init();
        for(const [variant,look] of Object.entries(looks)){
          const actor=actorFor(variant), track=EncoreTurn.tracks[variant];
          const w=innerWidth,h=innerHeight,scale=Math.min(h/(look.height||800),w/look.span);
          configure(w,h,scale,look.cy??(w/h<.94?.425:.392),renderDensity(w,h));
          glow.color.set(look.ink);
          rig.clear();rig.add(actor.root);
          rig.rotation.set(...track.pose,'ZYX');rig.position.set(0,0,0);rig.scale.setScalar(track.scale);
          actor.animate(EncoreTurn.arrival,1,0,1);
          // Compile every material, then upload geometry/textures and allocate
          // the full-resolution targets before the working UI becomes visible.
          await renderer.compileAsync(scene,camera);
          renderer.render(scene,camera);
          await new Promise(resolve=>setTimeout(resolve,0));
        }
        renderer.getContext().finish();
        rig.clear();
        return {prepared:stash.size,fallback:false,milliseconds:performance.now()-started};
      }catch(error){
        console.error(error);failed=true;
        return {prepared:0,fallback:true};
      }
    })();
    return warming;
  }
  function lighting(gl){
    const pm=new T.PMREMGenerator(gl),room=new T.Scene();
    room.background=new T.Color(.07,.08,.14);
    function card(x,y,z,w,h,r,g,b){
      const o=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({color:new T.Color(r,g,b),side:T.DoubleSide}));
      o.position.set(x,y,z);o.lookAt(0,0,0);room.add(o);
    }
    card(-5, 3, 5,3.8,9,4.5,4.6,5.6);
    card( 2, 6,-2,8,6,3,3.5,4);
    card( 5, 1, 2,1.8,9,3.9,3.5,2.7);
    card( 5, 1,-1, .6,8,3,2.8,3.3);
    card(-1, 2,-6,9,3,2.8,2.5,3.7);
    card( 0,-4, 5,7,1.3,1.1,1.05,1.3);
    card( 0,-6, 0,14,9,.24,.21,.32);
    card( 0,2.8, 7,7,1,.95,1.15,1.45);
    const env=pm.fromScene(room,.023,.1,55);
    room.children.forEach(o=>{o.geometry.dispose();o.material.dispose()});pm.dispose();
    return env.texture;
  }
  function init(){
    renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:window.NaBisLyrics?'default':'high-performance'});
    renderer.setClearColor(0,0);
    renderer.domElement.className='orbitModel';
    renderer.domElement.setAttribute('aria-hidden','true');
    scene=new T.Scene();
    scene.environment=lighting(renderer);
    camera=new T.PerspectiveCamera(29,1,3,7000);
    camera.position.z=1550;
    rig=new T.Group();scene.add(rig);
    const lamp=(x,y,z,c,n)=>{
      const light=new T.DirectionalLight(c,n);light.position.set(x,y,z);scene.add(light);return light;
    };
    lamp(-3,6,4,0xfff3e7,1.87);lamp(5,2,2,0xceebff,.64);
    glow=lamp(1,2,-4,0xffffff,3.35);
    scene.add(new T.HemisphereLight(0xfff6ff,0xdedaff,.46));
  }
  function attach(s) {
    T ||= window.THREE;
    if(failed || !T || !CSS.supports('clip-path', 'path(evenodd, "M0 0 H10 V10 Z")'))return false;
    try{
      if(!renderer)init();
      s.actor=actorFor(s.variant);
      rig.clear();rig.add(s.actor.root);
      glow.color.set(s.look.ink);
      s.layer.append(renderer.domElement);
      return true;
    } catch(e) {console.error(e);failed=true;return false}
  }
  function release() {
    if(!window.NaBisLyrics || !renderer)return;
    // The phone only builds one model. Free its geometry before the audio
    // pair and background video take over, including GPU-backed textures.
    for(const actor of stash.values())actor.root.traverse(node=>{
      node.geometry?.dispose();
      for(const material of [node.material].flat()){
        material?.map?.dispose();
        material?.dispose();
      }
    });
    stash.clear();
    scene?.environment?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer=scene=camera=rig=glow=old=null;
  }
// A single coordinate system for the prop and the edge which uncovers the stage.
  // Local X points towards the exit. The Y axis spans the trail.
  const paths={
    dj:       ['ne',   0,   0,396,561],
    vinyl:    ['n',    0,   0,405,505],
    tape:     ['e',    0,   0,420,478],
    keys:     ['n',    0,   0,322,568],
    guitar:   ['ne',-175,   0,370,516],
    drums:    ['s',    0,   0,524,520],
    mic:      ['w',    0,  31,342,274],
    violin:   ['sw',-132,   0,350,489],
    trumpet:  ['se', -55,   0,362,488],
    accordion:['nw',   0,   0,422,470]
  };
  function pathData(s,a,b,scale,cy){
    const [normal,ax,ay,mY,mX]=paths[s.variant];
    const dir=s.direction==='auto'?normal:s.direction;
    const ox=a*.5,oy=b*cy;
    const tx=dir.includes('w')?-ox:dir.includes('e')?a-ox:0;
    const ty=dir.includes('n')?-oy+14*scale:dir.includes('s')?b-oy+14*scale:0;
    const angle=Math.atan2(ty,tx),dx=cos(angle),dy=sin(angle);
    const margin=Math.hypot(mX*dx,mY*dy);
    let forward=0,back=0,across=0;
    for(const x of [-ox,a-ox])for(const y of [-oy,b-oy]){
      const along=x*dx+y*dy;
      forward=Math.max(forward,along);
      back=Math.max(back,-along);
      across=Math.max(across,Math.abs(y*dx-x*dy));
    }
    const distance=forward+Math.max(margin*scale,.34*forward);
    return {angle,ax,ay,dx,dy,forward,back,across,distance,ox,oy};
  }
  // The target stays opaque. Cutting a moving hole in all loading UI at once
  // lets text and controls emerge in the same pass, without a second dissolve.
  // Normalised coordinates also survive rotation and a change of screen.
  function flyIn(s,enter,w,h,scale,cy){
    const from=s.origin;
    const sourceX=from.x*w,sourceY=from.y*h;
    const targetX=.5*w-(s.variant==='trumpet'?25*scale:0);
    const targetY=cy*h-(s.variant==='trumpet'?-9:14)*scale;
    const x=targetX-sourceX,y=targetY-sourceY,dist=Math.hypot(x,y);
    const dx=dist>.1?x/dist:0,dy=dist>.1?y/dist:-1;
    // The prop and the first ripple depart together on a song tap.
    const u=s.tap?enter:unit((enter-.046)/.954),f=1-(1-u)**2.35;
    const lift=Math.min(67*scale,dist*.132)*Math.sin(PI*f);
    const offsetX=sourceX+x*f;
    const offsetY=sourceY+y*f-lift;
    const seed=s.tap?4:Math.max(2,Math.min(from.width*.13,from.height*.32))*ramp(enter,0,.048);
    const fit=Math.hypot(Math.max(targetX,w-targetX),Math.max(targetY,h-targetY));
    const footprint=unit(seed*2.35/(530*scale));
    const grow=Math.max(.0001,footprint+(1-footprint)*(1-(1-enter)**2.41));
    // Keep the tip of the cut-out inside the moving instrument until it
    // decelerates. The expanding rim then carries on to the far corners.
    const lip=seed+1.39*fit*ramp(enter,.34,.958);
    const length=seed+lip+dist*f+fit*.84*ramp(enter,0,.915);
    const spread=seed+fit*1.45*ramp(enter,0,.99);
    return {dx,dy,grow,offsetX,offsetY,lip,length,spread};
  }

  // Five concentric lines keep their centre at the finger even as the
  // instrument travels to the middle of a differently sized display.
  function ripple(s,enter,w,h,dpr){
    const x=s.origin.x*w,y=s.origin.y*h;
    const reach=Math.hypot(Math.max(x,w-x),Math.max(y,h-y));
    const radius=4+reach*(1-(1-enter)**1.78);
    const W=Math.round(w*dpr),H=Math.round(h*dpr);
    if(s.ribbon.width!==W||s.ribbon.height!==H){s.ribbon.width=W;s.ribbon.height=H}
    const g=s.ribbon.getContext('2d');
    g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);
    const z=Math.min(1.25,Math.max(.65,Math.min(w,h)/690));
    g.save();
    const tone=s.paperInk || s.look.color;
    for(let i=0;i<5;i++){
      g.beginPath();
      g.arc(x,y,radius+(i*6+i*i*1.65)*z*ramp(enter,0,.23),0,2*PI);
      g.globalAlpha=(1-ramp(enter,.74,1))*(i===0?1:.72-i*.12);
      g.strokeStyle=tone;
      g.lineWidth=(i===0?3.6:1.65)*z;
      g.shadowColor=tone;
      g.shadowBlur=i===0?14*z*dpr:0;
      g.stroke();
      if(!i){g.lineWidth=1.25*z;g.strokeStyle='#fff';g.stroke();}
    }
    g.restore();
    s.sheet.style.clipPath='circle('+radius+'px at '+x+'px '+y+'px)';
  }

  function uncover(s,track,leadX,leadY,q,w,h,dpr,incoming=false){
    const g=s.ribbon.getContext('2d');
    const W=Math.round(w*dpr),H=Math.round(h*dpr);
    if(s.ribbon.width!==W||s.ribbon.height!==H){s.ribbon.width=W;s.ribbon.height=H}
    g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,W,H);
    if(incoming&&q<=0)return 'inset(50%)';
    if(!incoming&&q<.0004)return '';
    const {dx,dy,distance,across,back}=track;
    const length=incoming?track.length:q*distance+back*1.84*(1-(1-q**1.34)**5.5);
    const spread=incoming?track.spread:across*2.75*q**1.14/(.9+.10*q);
    const nx=-dy,ny=dx;
    const pos=(u,v)=>[leadX+u*dx+v*nx,leadY+u*dy+v*ny];
    // Two rounded shoulders sweep out of the model, with the wider part behind it.
    function outline(gap){
      const size=length+gap*1.2,side=spread+gap;
      const at=(u,v)=>pos(gap-u*size,v*side).map(n=>n.toFixed(2)).join(' ');
      return 'M '+at(0,0)+' C '+at(.008,.53)+' '+at(.20,1)+' '+at(.515,1)
        +' C '+at(.824,1)+' '+at(1,.51)+' '+at(1,0)
        +' C '+at(1,-.51)+' '+at(.824,-1)+' '+at(.515,-1)
        +' C '+at(.20,-1)+' '+at(.008,-.53)+' '+at(0,0)+' Z';
    }
    const hole=outline(0);
    const clip=incoming?"path('"+hole+"')":"path(evenodd, 'M -2 -2 H "+(w+2)+" V "+(h+2)+" H -2 Z "+hole+"')";
    // Five fine lines like a stave. The illuminated lip is fixed to the very
    // same contour used by the cut-out. No artificial streak across the lyrics.
    const z=Math.max(s.paperInk ? .66 : 0,Math.min(w/1040,h/670,1.3));
    const on=incoming?ramp(q,0,.042)*(1-ramp(q,.73,.975))
                     :ramp(q,.009,.155)*(1-ramp(q,.71,.99));
    g.setTransform(dpr,0,0,dpr,0,0);g.save();
    const tone=s.paperInk || s.look.color;
    g.globalAlpha=on;
    const edge=new Path2D(hole);
    g.strokeStyle=tone;g.lineWidth=3.4*z;g.shadowBlur=22*z*dpr;g.shadowColor=tone;g.stroke(edge);
    g.lineWidth=1.35*z;g.strokeStyle='#fffffc';g.shadowBlur=7*z*dpr;g.stroke(edge);
    g.shadowBlur=0;g.strokeStyle=tone;
    for(let i=1;i<=4;i++){
      g.lineWidth=z*(1.55-i*.11);
      g.globalAlpha=on*((s.paperInk ? .78 : .62)-i*.105);
      g.stroke(new Path2D(outline(z*(2.5+i*6+i*i*1.35)*ramp(q,0,.24))));
    }
    g.restore();
    return clip;
  }
  function draw(s,t,enter,exit,p,w,h,scale,cy,dpr){
    if(window.NaBisLyrics && renderer.getContext().isContextLost())throw Error('WebGL context lost');
    configure(w,h,scale,cy,dpr);
    const path=pathData(s,w,h,scale,cy);
    const {ax,ay,dx,dy,ox,oy,distance}=path;
    // Cubic-out arrival and accelerating departure have zero speed at rest.
    const inlet=s.origin && enter<1?flyIn(s,enter,w,h,scale,cy):null;
    const a=inlet?(1-enter)**2.13*(1+1.37*enter):(1-enter)**2.65;
    const q=exit*exit*(1.17-.17*exit);
    const travel=distance*q-Math.min(path.back*.84,scale*550)*a;
    const track=EncoreTurn.tracks[s.variant];
    const angle=EncoreTurn.angle(track,t,exit,s.compact);
    const k0=track.scale*(inlet?inlet.grow:1-.52*a+.195*q);
    if(!s.axis)s.axis=new T.Vector3(...track.axis);
    rig.rotation.set(...track.pose,'ZYX');
    rig.rotateOnAxis(s.axis,angle);
    const y0=s.variant==='trumpet'?-9:14;
    if(inlet)rig.position.set((inlet.offsetX-ox)/scale,(oy-inlet.offsetY)/scale,0);
    else rig.position.set(dx*travel/scale-(s.variant==='trumpet'?25:0),y0-dy*travel/scale,0);
    // Slow changes in viewing angle move specular highlights across the
    // hardware. Ease them out before departure without disturbing the spin.
    const sway=ramp(enter,.55,1)*(1-ramp(exit,0,.7));
    const held=['guitar','violin','trumpet','accordion'].includes(s.variant);
    const amount=sway*(held?1:.5);
    rig.rotateY(amount*(.052*sin(t*1.37)+.016*sin(t*2.15+.7)));
    rig.rotateX(amount*.032*sin(t*1.03+.6));
    rig.rotateZ(amount*.018*sin(t*1.55));
    rig.position.y+=amount*4.5*sin(t*1.72);
    rig.scale.setScalar(k0);
    s.actor.animate(t,enter,q,p);
    const canvas=renderer.domElement;
    canvas.style.opacity=inlet?(s.tap?1:ramp(enter,0,.042)):ramp(enter,.002,.196);
    renderer.render(scene,camera);
    if(inlet && s.tap)ripple(s,enter,w,h,dpr);
    else if(inlet){
      const {dx,dy,offsetX,offsetY,lip}=inlet;
      s.sheet.style.clipPath=uncover(s,inlet,offsetX+dx*lip,offsetY+dy*lip,enter,w,h,dpr,true);
    }else if(q>0){
      const anchor=new T.Vector3(ax,ay,0).applyMatrix4(s.actor.root.matrixWorld).project(camera);
      s.sheet.style.clipPath=uncover(s,path,w*.5*(1+anchor.x),h*.5*(1-anchor.y),q,w,h,dpr);
    }else if(s.sheet.style.clipPath){
      s.sheet.style.clipPath='';
      s.ribbon.getContext('2d').clearRect(0,0,s.ribbon.width,s.ribbon.height);
    }
  }
  // Theme changes share the song's expanding outline and five-line rim.
  // The new page is the reveal surface. No scene, model or audio is started.
  let cancelWave;
  function revealTheme(button, apply) {
    cancelWave?.();
    const root = document.documentElement;
    const rect = button.getBoundingClientRect();
    const w = innerWidth, h = innerHeight;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const ribbon = document.createElement('canvas');
    if (!w || !h || reduced.matches || !window.Path2D || !ribbon.getContext('2d')) return apply();
    const origin = {x:(rect.x+rect.width/2)/w, y:(rect.y+rect.height/2)/h,
                    width:rect.width, height:rect.height};
    let transition, frame, spin, changed = false;
    function finish() {
      if (cancelWave !== stop) return;
      cancelWave = null;
      cancelAnimationFrame(frame);
      ribbon.remove();
      root.style.removeProperty('--theme-mask');
      root.classList.remove('themeWave');
      window.removeEventListener('resize',stop);
      document.removeEventListener('visibilitychange',stop);
      reduced.removeEventListener('change',stop);
      // Skipping the snapshot can precede its update callback.
      if (!changed) apply();
    }
    function stop() {
      transition?.skipTransition();
      spin?.cancel();
      finish();
    }
    function change() {
      if (cancelWave !== stop || changed) return;
      changed = true;
      apply();
      document.body.append(ribbon);
      if (transition) root.classList.add('themeWave');
      const svg = button.querySelector('svg');
      const tilt = button.value === 'light' ? -95 : button.value === 'dark' ? 45 : -12;
      spin = svg?.animate?.([
        {transform:'scale(.64) rotate('+tilt+'deg)'},
        {transform:'scale(1.25) rotate('+(-tilt*.18)+'deg)', offset:.55},
        {transform:'scale(1) rotate(0)'}
      ], {duration:560, easing:'ease-out', delay:80, fill:'backwards'});
    }
    function animate() {
      if (cancelWave !== stop) return;
      const color = getComputedStyle(document.body).getPropertyValue('--rim').trim();
      const wave = {origin, ribbon, look:{color}};
      const duration = EncoreTurn.arrival * 1000;
      const start = performance.now();
      const clock = transition && root.animate({opacity:[1,1]}, {
        duration, pseudoElement:'::view-transition-new(root)'
      });
      const scale = Math.min(w/1040,h/670,1.3);
      const density = renderDensity(w,h);
      const drawWave = () => {
        if (cancelWave !== stop) return;
        const q = unit((clock ? clock.currentTime : performance.now()-start) / duration);
        const inlet = flyIn(wave,q,w,h,scale,.5);
        const {dx,dy,offsetX,offsetY,lip} = inlet;
        const clip = uncover(wave,inlet,offsetX+dx*lip,offsetY+dy*lip,q,
                             w,h,density,true);
        if (transition) root.style.setProperty('--theme-mask',clip);
        if (q < 1) frame = requestAnimationFrame(drawWave);
        else if (!transition) finish();
      };
      drawWave();
    }
    ribbon.className = 'themeRim';
    ribbon.setAttribute('aria-hidden','true');
    cancelWave = stop;
    window.addEventListener('resize',stop);
    document.addEventListener('visibilitychange',stop);
    reduced.addEventListener('change',stop);
    if (document.startViewTransition && root.animate) {
      try { transition = document.startViewTransition(change); }
      catch { /* The browser may refuse to capture this document. */ }
    }
    if (transition) {
      transition.ready.then(animate).catch(stop);
      transition.finished.then(finish,finish);
    } else {
      // Older browsers can still draw the moving rim over the new theme,
      // without duplicating the live karaoke view or starting WebGL.
      change();
      animate();
    }
  }
  return {attach,draw,ripple,revealTheme,renderDensity,prewarm,release};
})(window.THREE);
