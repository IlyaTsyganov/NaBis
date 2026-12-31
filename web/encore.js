'use strict';

// The same locally rendered stage microphone travels from the home screen to
// the preparation screen. Generate its mesh once, animate only the composition.
window.Encore = (() => {
  const web = !!window.NaBisLyrics;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const tau = Math.PI * 2;
  const canvas = document.createElement('canvas');
  const scale = 2;
  canvas.width = 288 * scale;
  canvas.height = 544 * scale;

  function grille(ctx) {
    // Orthographic projection of woven wires onto the spherical basket.
    // The two different pitches and the alternating crossing order keep
    // individual strands visible at both TV and mobile resolutions.
    const r = 126 * scale, d = r * 2;
    const image = ctx.createImageData(d, d);
    const pixel = image.data;
    const spec = (dot, falloff) => Math.pow(Math.max(0, dot), falloff);
    for (let j = 0; j < d; j++) {
      const y = (j + .5 - r) / r;
      const width = Math.sqrt(1 - y*y);
      const lat = Math.asin(y) * r / 13;
      for (let i = 0; i < d; i++) {
        const x = (i + .5 - r) / r;
        if (Math.abs(x) > width) continue;
        const z = Math.sqrt(Math.max(0, 1 - x*x - y*y));
        const lon = Math.atan2(x, z) * r / 13;
        const u = lon + lat, v = lon - lat;
        const a = u - Math.round(u), b = v - Math.round(v);
        const first = (Math.round(u) + Math.round(v)) % 2 === 0;
        const top = first ? a : b, under = first ? b : a;
        const edge = Math.abs(top) < .21 ? top : under;
        const wire = Math.min(1, Math.max(0, (.24 - Math.abs(edge)) * 20));
        const bump = Math.max(0, 1 - Math.abs(edge) * 4.65);
        const bevel = Math.max(0, 1 - Math.abs(edge + .08) * 7);
        const strand = (Math.abs(top) < .21 ? 1 : .63) * (.44 * bump + .6 * bevel + .64);
        const light = spec(-.56*x - .57*y + .6*z, 3);
        const flash = spec(-.48*x - .61*y + .62*z, 20);
        const side = spec(.69*x - .01*y + .724*z, 8);
        const rim = spec(.96*x - .23*y - .03*z, 3) + .4 * (1 - z);
        const reflection = spec(-.94*x + .25*y + .225*z, 9);
        const chrome = wire * strand * (41 + 118 * light + 124 * flash + 95 * rim);
        const k = (j*d+i)*4;
        pixel[k]   = 10 + chrome + wire * (42*side + 114*reflection + 6*rim);
        pixel[k+1] =  8 + chrome + wire * (28*side + 142*reflection + 3*rim);
        pixel[k+2] = 21 + chrome + wire * (89*side + 18*reflection + 84*rim + 28);
        pixel[k+3] = 255;
      }
    }
    ctx.putImageData(image, 18*scale, 12*scale);
  }

  function buildMicrophone() {
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    grille(ctx);
    ctx.scale(scale, scale);
    ctx.translate(144, 272);
    function gradient(x1, x2, colors) {
      const paint = ctx.createLinearGradient(x1, 0, x2, 0);
      for (const [stop, hex] of colors) paint.addColorStop(stop, hex);
      return paint;
    }
    const steel = [
      [0, '#120f23'], [.04, '#71657f'], [.078, '#eaffc6'], [.112, '#7f7389'],
      [.16, '#251e35'], [.27, '#78679a'], [.335, '#e5daff'], [.37, '#fcfbff'],
      [.47, '#9180aa'], [.54, '#433455'], [.59, '#190d29'], [.645, '#080714'],
      [.78, '#6751a7'], [.86, '#120b2c'], [.91, '#3a3165'], [.968, '#d7bdff'], [1, '#5e4881'],
    ];
    const graphite = [
      [0, '#181428'], [.033, '#9d9a83'], [.09, '#343449'], [.18, '#2b273d'],
      [.31, '#605873'], [.395, '#706b81'], [.46, '#4d4567'], [.56, '#27223d'],
      [.66, '#171229'], [.81, '#0f0b20'], [.93, '#37225c'], [.985, '#9277c7'], [1, '#2c1d47'],
    ];
    const green = [
      [0, '#698143'], [.09, '#bccf75'], [.36, '#f2ffba'], [.49, '#d1fd61'],
      [.76, '#8eac32'], [.87, '#99ba34'], [.945, '#c7ff36'], [1, '#9aaa67'],
    ];
    function path(d, fill, stroke, weight=1) {
      const p = new Path2D(d);
      if (fill) { ctx.fillStyle = fill; ctx.fill(p); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = weight; ctx.stroke(p); }
    }
    function band(y, width, height, paint, bow=7, taper=0) {
      const end = y+height, bottom = width-taper;
      path('M'+(-width)+' '+y+' Q0 '+(y+bow)+' '+width+' '+y+' L'+bottom+' '+end+
           ' Q0 '+(end+bow)+' '+(-bottom)+' '+end+'Z',
           Array.isArray(paint) ? gradient(-width, width, paint) : paint);
    }
    // Long brushed handle with a cable socket, inset switch and an engraved mark.
    band(219, 41, 28, graphite, 4, 3);
    band(245, 38, 11, steel, 4, 1);
    band(254, 37, 6, '#151125', 4, 4);
    band(86, 62, 151, graphite, 3, 17);
    band(223, 47, 2, '#0e0a1c88', 4);
    band(226, 47, 4, steel, 3);
    band(231, 46, 3, '#0a0613', 3);
    band(235, 45, 5, graphite, 4, 1);
    band(-40, 77, 134, graphite, 8, 15);
    band(71, 65, 27, '#130a241f', 6, 3);
    band(89, 63, 2, '#171125', 5);
    band(92, 63, 5, steel, 5, 1);
    path('M-16 44 q-1 -13 13 -13 h6 q14 0 13 13 l-2 18 q-1 12 -14 12 q-13 0 -14 -12Z',
         '#191327','#a391c6',1.8);
    path('M-8 43 q0 -6 6 -6 h4 q6 0 6 6 v6 q0 6 -6 6 h-4 q-6 0 -6 -6Z','#d4ff67');
    ctx.save();
    ctx.translate(-3,151);
    ctx.transform(1, .02, -.18, 1, 0, 0);
    ctx.strokeStyle = '#e6ffad';
    ctx.lineWidth = 3.8;
    ctx.lineCap = 'round';
    [6,17,28,21,8].forEach((h,i) => {
      ctx.beginPath(); ctx.moveTo((i-2)*7,-h/2); ctx.lineTo((i-2)*7,h/2); ctx.stroke();
    });
    ctx.restore();
    // Collar seats the grille; perimeter bands pick up the same light sources.
    band(-53, 91, 33, graphite, 14, 14);
    band(-23, 79, 10, steel, 12, 3);
    band(-14, 77, 14, green, 10, 4);
    band(-2, 74, 6, '#0e0b1c', 10, 1);
    band(3, 73, 6, steel, 10, 1);
    band(-55, 96, 17, steel, 16, 5);
    band(-38, 91, 5, '#141027', 16, 2);
    band(-147, 127, 28, '#100f1a', 13);
    band(-146, 128, 5, steel, 12);
    band(-141, 130, 16, graphite, 13);
    band(-126, 128, 5, steel, 13);
    return true;
  }
  let hasMic = !web && buildMicrophone();
  function microphone() {
    const img = canvas.cloneNode();
    img.className = 'encoreMic';
    img.setAttribute('aria-hidden', 'true');
    const ctx = img.getContext('2d');
    if (ctx) {
      // The grille is finer than the display pixels on small screens.
      // Prefilter once before any CSS transforms to avoid moiré when moving.
      ctx.filter = 'blur(1.05px)';
      ctx.drawImage(canvas, 0, 0);
    }
    return img;
  }

  function artwork() {
    const sleeve = document.querySelector('.heroArt');
    if (!sleeve || !hasMic) return;
    const group = document.createElement('div');
    group.className = 'encoreSleeve';
    group.setAttribute('aria-hidden', 'true');
    const paths = [];
    for (let i=0; i<16; i++) {
      paths.push('<ellipse cx="371" cy="147" rx="'+(113+i*6)+'" ry="'+(43+i*7)+
                 '" transform="rotate('+(-21-i*2)+' 371 147)"/>');
    }
    group.innerHTML = '<svg viewBox="0 0 460 284" preserveAspectRatio="xMaxYMid slice" fill="none" stroke="currentColor" stroke-width=".92">'+
      paths.join('')+'</svg><i></i><i></i><i></i>';
    group.append(microphone());
    sleeve.append(group);
    sleeve.classList.add('encoreArt');
  }
  if (!web) artwork();

  // Fetch models on demand for playback or a tap on an idle remote.
  // Simply pairing, browsing and changing theme need no 3D library.
  let models;
  function prime() {
    if (!web || reduced.matches || document.hidden || !window.WebGL2RenderingContext)
      return Promise.resolve(false);
    if (window.makeDJ) return Promise.resolve(true);
    if (!models) {
      const script = document.createElement('script');
      script.src = '/motion/instruments.js';
      models = new Promise(resolve => {
        script.onload = script.onerror = () => {
          script.remove();
          models = null;
          resolve(!!window.makeDJ);
        };
        document.head.append(script);
      });
    }
    return models;
  }

  // A native dialog gives the cancellable loading state a focus boundary.
  // Each transition owns its animations and callbacks, including during seeks.
  let session = null, serial = 0;
  function progress(percent, message, id, download = '') {
    const s = session;
    if (!s || (id != null && id !== s.id) || s.releasing || s.failed) return;
    const value = Math.min(100, Math.max(0, Math.round(Number(percent) || 0)));
    if (s.value !== value) {
      s.value = value;
      s.number.setAttribute('aria-valuenow', value);
      s.number.textContent = value+'%';
      s.frame.style.setProperty('--ready',value+'%');
    }
    if (message && message !== s.text.textContent) s.text.textContent = message;
    if (download !== s.download.textContent) s.download.textContent = download;
  }

  function close(id) {
    const s = session;
    if (!s || (id != null && id !== s.id)) return;
    session = null;
    s.fadeSound?.();
    clearTimeout(s.timer);
    cancelAnimationFrame(s.raf);
    s.abort.abort();
    if (s.layer.open && s.layer.close) s.layer.close();
    s.layer.remove();
    if (web) {
      window.OrbitStudio.release();
      s.canvas.width=s.canvas.height=s.ribbon.width=s.ribbon.height=1;
    }
    document.body.classList.remove('encoreOpen');
    if (s.resolve) s.resolve(false);
  }

  function mount({title,artist,model,onCancel,onMinimize}) {
    close();
    const layer = document.createElement('dialog');
    const s = session = {id: ++serial, layer, abort: new AbortController()};
    layer.className = 'encoreLayer';
    layer.setAttribute('aria-label', tr('Подготовка караоке'));
    layer.setAttribute('aria-modal','true');
    layer.innerHTML =
      '<div class="encoreAtmosphere" aria-hidden="true"></div>'+
      '<div class="encoreFrame">'+
        `<div class="encoreTop"><div class="encoreBrand"><i class="brandMark" aria-hidden="true"></i> ${tr('на бис')}</div>`+
          `<button class="encoreHide" type="button"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>${tr('Свернуть')}</button></div>`+
        '<div class="encoreHero">'+
          '<div class="encoreInfo"><h2></h2><p></p></div>'+
        '</div>'+
        `<div class="encoreFoot"><div class="encoreProgress"><span class="encoreNumber" role="progressbar" aria-label="${tr('Подготовка')}" aria-valuemin="0" aria-valuemax="100"></span>`+
          '<div class="encoreSummary"><span class="encoreMessage" role="status" aria-live="polite"></span><small></small><small data-download></small></div></div>'+
          `<button class="encoreCancel" type="button">${tr('Отменить')}</button></div>`+
      '</div>';
    const get = selector => layer.querySelector(selector);
    s.number = get('.encoreNumber');
    s.text = get('.encoreMessage');
    s.download = get('[data-download]');
    s.frame = get('.encoreFrame');
    const minimize = get('.encoreHide'), cancel = get('.encoreCancel');
    get('h2').textContent = title || tr('Подготовка караоке');
    get('p').textContent = artist || '';
    get('small').textContent = model || '';
    progress(0, tr('Готовим сцену'));
    const leave = callback => {
      if (s.failed) return s.back();
      if (s !== session || (s.releasing && !s.compact) || !callback) return;
      close(s.id);
      callback();
    };
    minimize.hidden = !onMinimize;
    cancel.hidden = !onCancel;
    minimize.onclick = () => leave(onMinimize);
    cancel.onclick = () => leave(onCancel);
    layer.oncancel = e => { e.preventDefault(); leave(onMinimize); };
    // Suppress player shortcuts and let Escape minimise without cancelling work.
    window.addEventListener('keydown', e => {
      if (session !== s) return;
      e.stopImmediatePropagation();
      if (['Escape','BrowserBack','GoBack'].includes(e.key)) {
        e.preventDefault();
        leave(onMinimize);
      }
    }, {capture:true, signal:s.abort.signal});
    document.body.append(layer);
    document.body.classList.add('encoreOpen');
    if (layer.showModal) layer.showModal();
    else layer.setAttribute('open','');
    return s;
  }

// Only the output screen owns the transition, even for remote commands.
  const unit=x=>Math.max(0,Math.min(1,x));
  function ramp(x,a,b){const u=unit((x-a)/(b-a));return u*u*(3-2*u)}
  const looks={
    dj:{color:'#78f9ff',ink:'#87bfff',span:932},
    vinyl:{color:'#d5ff78',ink:'#baa1ff',span:810},
    tape:{color:'#ffd084',ink:'#ff9166',span:780},
    keys:{color:'#70ffe7',ink:'#5fffdc',span:920},
    guitar:{color:'#ffb2a1',ink:'#ffc294',span:898},
    drums:{color:'#e4c4ff',ink:'#d9b2ff',span:826},
    mic:{color:'#ffe8a4',ink:'#ffe7a2',span:680},
    violin:{color:'#ffd79b',ink:'#ffc796',span:830,height:940,cy:.36},
    trumpet:{color:'#ffe699',ink:'#ffd270',span:850},
    accordion:{color:'#9bffdf',ink:'#8fffee',span:793}
  };
  // The model lighting stays the same. Only the line art and tap rings
  // need darker pigments over the light paper, including in a live theme change.
  const paperInk={
    dj:'#146ca2', vinyl:'#7147b5', tape:'#bd502a', keys:'#007d76',
    guitar:'#c4492b', drums:'#8543b0', mic:'#9a6011', violin:'#aa4f21',
    trumpet:'#95610e', accordion:'#087869',
  };
  const time=()=>performance.now();
  const surfaces={canvas:document.createElement('canvas'),ribbon:document.createElement('canvas')};
  function prepareSurfaces(){
    const density=window.OrbitStudio.renderDensity(innerWidth,innerHeight);
    for(const surface of Object.values(surfaces)){
      surface.width=Math.round(innerWidth*density);surface.height=Math.round(innerHeight*density);
      const context=surface.getContext('2d');
      if(context){context.fillRect(0,0,surface.width,surface.height);context.clearRect(0,0,surface.width,surface.height);}
    }
  }
  function star(g,x,y,w,c){
    g.save();g.translate(x,y);
    g.beginPath();g.moveTo(-w,0);
    for(let i=0;i<4;i++){g.quadraticCurveTo(0,0,0,-w);g.rotate(Math.PI/2)}
    g.fillStyle=c;g.fill();g.restore();
  }
  function atmosphere(g,s,seconds,open,away){
    const t=seconds*.42;
    const light=!!s.paperInk, c=s.paperInk || s.look.ink, move=Math.sin(t*.84), k=s.variant;
    g.save();g.globalAlpha*=open*(1-away);
    // Each object gets a different way of tracing its motion in space.
    g.lineWidth=light?1.7:1.1;
    if(k==='vinyl'||k==='trumpet'){
      g.rotate((k==='trumpet'?-.12:-.255)+.045*move);
      for(let j=0;j<7;j++){
        g.beginPath();g.ellipse(0,0,525+j*19,155+j*9,0,0,tau);
        g.strokeStyle=c+(light ? (j===0?'a6':'60') : (j===0?'5a':'22'));g.stroke();
      }
      for(let j=0;j<5;j++){
        let a=t*.35+1.66*j;
        star(g,(525+j*19)*Math.cos(a),(155+j*9)*Math.sin(a),6+(j%3)*3,j%2?c:light?'#bd6720':'#f0ffb3');
      }
    }else if(k==='tape'){
      g.rotate(.20);
      for(let j=0;j<2;j++){
        g.beginPath();
        for(let i=-850;i<=850;i+=4){
          const y=(j?20:92)*Math.sin(i/141+t*1.65+j*3)+56*Math.sin(i/95-.88*t+j*.83);
          g.lineTo(i,y+(j?-100:70));
        }
        const band=g.createLinearGradient(-680,0,680,0);['#09020a21','#09020ada','#09020ae7','#09020ada','#09020a21'].forEach((col,i)=>band.addColorStop(i/4,col));
        g.strokeStyle=band;g.lineWidth=14;g.stroke();
        g.translate(0,-6);g.lineWidth=1.3;g.strokeStyle=light?c:'#ffa16a82';g.stroke();g.translate(0,6);
      }
    }else if(k==='mic'){
      const choir=s.actor?EncorePhrases.frame('mic',seconds):null;
      for(let j=0;j<68;j++){
        const amp=(32+74*(choir?.energy||0)+33*(choir?.attack||0))*
          (.69+.31*Math.cos(j*.19)+.2*Math.sin(j*.33+1.9*t)+.18*Math.sin(j*.8-2.6*t));
        const h=Math.abs(amp)*(.5+.51*Math.sin(j/67*Math.PI));
        const x=(j-33.5)*20;
        g.fillStyle=c+(light ? (j%4?'57':'83') : (j%4?'22':'38'));
        g.beginPath();
        if(g.roundRect)g.roundRect(x-2,-h,4,h*2,2);
        else g.rect(x-2,-h,4,h*2);
        g.fill();
      }
    }else if(k==='drums'){
      for(let j=0;j<8;j++){
        const p=(j/8+t*.133)%1;
        g.beginPath();g.ellipse(0,0,180+610*p,57+199*p,-.14,0,tau);
        g.globalAlpha=open*(1-away)*Math.sin(Math.PI*p)*(light ? .64 : .31);
        g.strokeStyle=c;g.stroke();
      }
    }else if(k==='guitar'||k==='violin'){
      g.rotate(k==='violin'?-.18:-.246);
      for(let j=0;j<(k==='violin'?4:6);j++){
        g.beginPath();
        for(let x=-910;x<911;x+=6){
          const y=(j-2.5)*25+Math.cos(x*.004)*Math.sin(j*.753+2.7*t)*Math.sin(x*.022+t*4)*22;
          g.lineTo(x,y);
        }
        g.strokeStyle=c+(light ? (j%3===0?'b8':'7d') : (j%3===0?'79':'47'));g.lineWidth=(light?2.12:1.65)-j*.16;g.stroke();
      }

    }else {
      for(let j=0;j<5;j++){
        g.beginPath();
        for(let x=-900;x<900;x+=8){
          const y=68*Math.sin(x*.006+t*.7+j*.32)-x*.21+34*Math.cos(x*.012-t*1.3)+j*21;
          g.lineTo(x,y-38);
        }
        g.strokeStyle=c+(light ? (j===2?'a6':'68') : (j===2?'5a':'26'));g.stroke();
      }
    }
    for(let j=0;j<32;j++){
      const angle=j*2.39997;
      const r=300+(j%8)*41;
      let x=Math.cos(angle)*r,y=Math.sin(angle)*r*.47;
      let glow=.44+.38*Math.cos(t*2.5+j);
      g.globalAlpha=open*(1-away)*(light ? .26+.74*glow : glow);
      if(j%5===1)star(g,x,y,6+glow*6,c);
      else{
        g.fillStyle=j%2===0?c:light?'#cf6837':'#fff';
        g.beginPath();g.arc(x,y+7*Math.sin(t*.9+j),1.25,0,tau);g.fill();
      }
    }
    g.restore();
  }
const IN=EncoreTurn.arrival*1000, OUT=EncoreTurn.departure*1000;
  function update(s,now){
    if(session!==s)return;
    const t=Math.max(0,now*.001);
    const enter=reduced.matches?1:unit(t*1000/IN);
    const exit=s.releasing?(reduced.matches||s.instant)?1:unit((now-s.ending)/OUT):0;
    if(s.releasing && (s.instant||reduced.matches||now>=s.ending) && !s.fadeStarted){
      s.fadeStarted=true;
      s.onCovered?.();
      if(session!==s)return;
      s.fadeSound?.(0,(s.instant||reduced.matches) ? .06 : EncoreTurn.departure);
    }
    if(exit===1){
      const resolve=s.resolve;
      s.resolve=null;
      close(s.id);
      if(!document.getElementById('stage').hidden)document.getElementById('stage').focus({preventScroll:true});
      resolve(true);return;
    }
    // Keep the arrival path even when preparation ends mid-flight.
    // The model and reveal mask share one heading for the whole exit.
    if(exit>0 && s.direction==='auto'){
      const directions=['n','ne','e','se','s','sw','w','nw'];
      s.direction=directions[Math.floor(Math.random()*directions.length)];
    }
    const a=window.innerWidth, b=window.innerHeight;
    if(!a||!b)return;
    // The full stroke on the E string needs clearance above the song title.
    const size=Math.min(b/(s.look.height||800),a/s.look.span);
    const density=window.OrbitStudio.renderDensity(a,b);
    const W=Math.round(a*density),H=Math.round(b*density);
    if(s.canvas.width!==W||s.canvas.height!==H){s.canvas.width=W;s.canvas.height=H}
    const g=s.ctx;
    g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,W,H);
    const visible=s.actor&&s.origin?1:ramp(enter,0,.24);
    s.bg.style.opacity=visible;
    s.frame.style.opacity=ramp(enter,.1,.55);
    s.frame.style.transform='translateY('+((1-ramp(enter,.08,.72))*19)+'px)';
    s.caption.style.opacity=ramp(enter,.425,.712)*(1-ramp(exit,.055,.237));

    const y=s.look.cy??(a/b<.94?.425:.392);
    g.setTransform(density*size,0,0,density*size,W/2,H*y);
    s.paperInk=document.body.dataset.theme==='light'?paperInk[s.variant]:null;
    atmosphere(g,s,reduced.matches?0:t,visible,0);
    if(s.actor) {
      try {
        OrbitStudio.draw(s,reduced.matches?EncoreTurn.arrival+EncoreTurn.coast:t,enter,exit,(s.value||0)/100,a,b,size,y,density);
      } catch (error) {
        if(!web)throw error;
        still(s);
      }
    }
    if(!s.actor) {
      if(s.tap && enter<1) {
        OrbitStudio.ripple(s,enter,a,b,density);
        const remaining=(1-enter)**2.35;
        if(s.art)s.art.style.transform='translate('+((s.origin.x-.5)*a*remaining)+'px,'+
          ((s.origin.y-.345)*b*remaining)+'px) rotate('+(21-215*remaining)+'deg) scale('+(1-.99*remaining)+')';
      } else {
        if(s.art)s.art.style.transform='';
        s.ribbon.hidden=true;
        s.sheet.style.clipPath='inset(0 0 0 '+(100*exit*exit)+'%)';
      }
    }
  }
  // Shuffle each set once, avoiding a repeated instrument at the boundary.
  let deck=[],previous=null;
  function nextInstrument(){
    if(!deck.length){
      deck=Object.keys(looks);
      for(let i=deck.length-1;i>0;i--){
        const j=Math.floor(Math.random()*(i+1));
        [deck[i],deck[j]]=[deck[j],deck[i]];
      }
      if(deck.at(-1)===previous)deck.reverse();
    }
    return previous=deck.pop();
  }
  function still(s){
    s.actor=null;
    s.layer.querySelector('.orbitModel')?.remove();
    if(!hasMic)hasMic=buildMicrophone();
    if(hasMic){
      const art=s.art=microphone();
      art.className='stillArt';
      s.canvas.after(art);
    }
  }
  function create(info){
    const s=mount(info);
    s.origin=info.origin||null;
    s.tap=!!(s.origin && window.NaBisSidebar);
    s.compact=info.ready===true;
    s.variant=typeof info.instrument==='string' && Object.hasOwn(looks,info.instrument)
      ? info.instrument : nextInstrument();
    s.direction='auto';
    s.look=looks[s.variant];s.layer.className='encoreLayer instrumentTransition object-'+s.variant;
    s.layer.style.setProperty('--tone',s.look.color);
    s.bg=s.layer.querySelector('.encoreAtmosphere');
    s.caption=s.frame.querySelector('.encoreHero');
    s.sheet=document.createElement('div');s.sheet.className='loadingView';
    if(s.tap)s.sheet.style.clipPath='inset(50%)';
    s.canvas=surfaces.canvas;s.canvas.className='motionSurface';
    s.ribbon=surfaces.ribbon;s.ribbon.className='trail';s.ribbon.hidden=false;
    s.sheet.append(s.bg,s.canvas,s.frame);
    s.layer.append(s.sheet,s.ribbon);s.ctx=s.canvas.getContext('2d');
    if(!info.silent)s.fadeSound=info.fadeSound ?? window.EncoreSound?.ambience();
    const tick=()=>{
      if(s!==session || s.failed)return;
      update(s,s.clock.step(time()));
      if(s===session && !reduced.matches)s.raf=requestAnimationFrame(tick);
    };
    const start=()=>{
      s.starting=null;
      if(session!==s || s.failed)return;
      if(reduced.matches || !window.OrbitStudio?.attach(s))still(s);
      // A slow browser must not stretch the intro to many seconds.
      s.clock=EncoreTurn.createClock(web ? Infinity : undefined);
      reduced.addEventListener('change',()=>{
        cancelAnimationFrame(s.raf);
        tick();
      },{signal:s.abort.signal});
      tick();
      // Don't charge first-use shader compilation against the tap animation.
      if(web && s===session)s.clock=EncoreTurn.createClock(Infinity);
    };
    if(web && !window.makeDJ && !reduced.matches && !document.hidden){
      // A missing or slow optional asset must not block playback.
      s.starting=Promise.race([prime(),new Promise(resolve=>setTimeout(resolve,900))]).then(start,start);
    }else start();
    return s;
  }
  function begin(info={}){return create(info).id}
  // Keep the open dialog, its backdrop and focus boundary. Freeze the
  // expensive scene immediately, even when the error arrives mid-flight.
  function fail(id,job,onReturn,onRetry) {
    const s=session;
    if (!s || s.id!==id || s.releasing || s.failed) return false;
    s.failed=true;
    cancelAnimationFrame(s.raf);
    s.fadeSound?.(0,.22);
    s.fadeSound=null;
    s.sheet.inert=true;
    s.sheet.style.clipPath='';
    s.bg.style.opacity='1';
    const card=document.createElement('section');
    card.className='failureCard';
    card.innerHTML='<small></small>'+window.NaBisLibrary.failure(job,'stage')+
      '<p class="retryError" role="status" hidden></p>';
    card.querySelector('small').textContent=[job.title,job.artist].filter(Boolean).join(' · ');
    if (flags.host && job.diagnostic) addDiagnostic(card.querySelector('.failureDetails'),job.diagnostic);
    const retry=card.querySelector('[data-act=retry]'), back=card.querySelector('.failureReturn');
    s.layer.append(card);
    s.layer.classList.add('prepFailed');
    s.layer.setAttribute('aria-label',card.querySelector('h2').textContent);
    s.back=async () => {
      if (s!==session || s.returning) return;
      s.returning=true;
      if (!reduced.matches && s.layer.animate && !document.hidden)
        await s.layer.animate([{opacity:1},{opacity:0}],{duration:170,fill:'forwards'}).finished.catch(()=>{});
      if (s!==session) return;
      close(s.id);
      onReturn();
    };
    back.onclick=s.back;
    if (retry) retry.onclick=async () => {
      if (s!==session || s.returning || retry.disabled) return;
      const error=card.querySelector('.retryError');
      error.hidden=true;
      retry.disabled=true;
      retry.textContent=tr('Подготовка…');
      try { await onRetry(); }
      catch (e) {
        error.hidden=false;
        error.textContent=e.message;
      } finally {
        retry.textContent=tr('Попробовать ещё раз');
        retry.disabled=false;
      }
    };
    (retry || back).focus({preventScroll:true});
    return true;
  }
  function reveal(id,onCovered){
    if(id!=null&&session?.id!==id)return Promise.resolve(false);
    if(!session){onCovered?.();return Promise.resolve(true)}
    const s=session;
    if(s.starting)return s.starting.then(()=>session===s && !s.failed ? reveal(id,onCovered) : false);
    if(s.promise)return s.promise;
    progress(100,tr('Можно петь'));
    s.promise=new Promise(resolve=>s.resolve=resolve);
    s.releasing=true;
    s.onCovered=onCovered;
    const clock=s.clock.value;
    s.instant=reduced.matches||document.hidden;
    s.ending=s.instant?clock:Math.max(clock,IN);
    // Visible transitions follow presented frames. A delayed main thread must
    // never make the fallback timer cut away the unshown beginning.
    const finishHidden=()=>{
      if(session!==s)return;
      if(document.hidden||reduced.matches)update(s,s.ending+OUT+1);
      else s.timer=setTimeout(finishHidden,250);
    };
    s.timer=setTimeout(finishHidden,s.ending-clock+OUT+85);
    update(s,clock);
    return s.promise;
  }
  const warmup={prepared:0,fallback:false};
  if(web)return {begin,progress,reveal,close,fail,nextInstrument,prime,active:id=>session?.id===id && !session?.returning};
  prepareSurfaces();
  const graphics=reduced.matches?Promise.resolve({prepared:0,reduced:true}):window.OrbitStudio.prewarm(looks);
  const fonts=document.fonts?document.fonts.load('600 16px Manrope').catch(()=>[]):Promise.resolve([]);
  const audio=Promise.all(Object.values(window.NaBisDesktop?.prepareAudio?.() ?? {}));
  const ready=Promise.all([graphics,fonts,window.EncoreSound?.ready,audio]).then(([status,faces,,modules])=>{
    warmup.sounds=window.EncoreSound?.decoded ?? 0;
    warmup.worklets=modules.filter(Boolean).length;
    warmup.fonts=faces.length;
    Object.assign(warmup,status);return warmup;
  });
  return {begin,progress,reveal,close,fail,nextInstrument,ready,warmup,active:id=>session?.id===id && !session?.returning};
})();
