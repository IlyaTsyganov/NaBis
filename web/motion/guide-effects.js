'use strict';

// CSS pixels, in the same coordinate system as the real controls and guideRoute.
// Join the orbit and the first highlight with matching incoming/outgoing tangents.
function guideLaunch(cx,cy,help,rect) {
  const x = help.left + help.width/2, y = help.bottom;
  const contour = guideContour(rect,7,.4);
  const p = contour.start;
  const reach = Math.min(160,(p.x-3)/p.dx,(2*cy-3-p.y)/-p.dy);
  const launch = `M${x} ${y} C${x-138} ${y} ${cx+303} ${cy+30.46} ${cx} ${cy+85}`;
  const orbit = ` C${cx-133} ${cy+108.94} ${cx-199} ${cy+91} ${cx-199} ${cy+36}
    C${cx-199} ${cy-19} ${cx-133} ${cy-61.06} ${cx} ${cy-85}
    C${cx+133} ${cy-108.94} ${cx+199} ${cy-91} ${cx+199} ${cy-36}
    C${cx+199} ${cy+19} ${cx+133} ${cy+61.06} ${cx} ${cy+85}`;
  const arrival = ` C${cx-190} ${cy+119.2} ${p.x-p.dx*reach} ${p.y-p.dy*reach} ${p.x} ${p.y}`;
  return {launch,orbit,arrival,contour};
}

// On an icon-only tab the perimeter can be shorter than the comet itself.
// Wind all of the trail onto the outline before handing it to the static spot.
function guideTrailStart(head,join,perimeter,orbit,landing) {
  const length = 252+640*orbit-Math.max(0,252-perimeter*.8)*landing;
  return Math.min(join,Math.max(0,head-length));
}

// The transparent canvas carries only the moving artwork. The live dialog
// supplies the spotlight, text and controls, without capturing any song/video.
function createGuideEffect(kind,{canvas,width,height,spot,card,greeting,focus,help,skip,landing}) {
  const scale = Math.min(window.devicePixelRatio || 1,2,Math.sqrt(3200000/(width*height)));
  canvas.width = Math.ceil(width*scale);
  canvas.height = Math.ceil(height*scale);
  const c = canvas.getContext('2d');
  c.scale(canvas.width/width,canvas.height/height);
  c.lineCap = c.lineJoin = 'round';
  const cx = width/2, cy = height/2;
  const peach = '#ffa387', gold = '#ffcf91', cream = '#fff2dc', iris = '#c2abff';
  const tau = 2*Math.PI;
  const unit = t => Math.max(0,Math.min(1,t));
  const mix = (a,b,t) => a+(b-a)*t;
  function fade(t,a,b) {
    const u = unit((t-a)/(b-a));
    return u*u*(3-2*u);
  }
  const span = (t,a,b,d,e) => fade(t,a,b)*(1-fade(t,d,e));
  function paint(alpha,draw) {
    if (alpha < .001) return;
    c.save();
    c.globalAlpha *= unit(alpha);
    draw();
    c.restore();
  }
  function shade(amount,hole,depth = 0) {
    spot.style.opacity = amount;
    spot.style.backgroundColor = 'rgba(6,6,13,'+.70*(1-hole)+')';
    if (depth <= 0) return;
    paint(depth,()=>{
      c.fillStyle = '#080812';
      c.fillRect(0,0,width,height);
      const veil = c.createRadialGradient(cx,cy,130,cx,cy,436);
      veil.addColorStop(0,'#090911ee');
      veil.addColorStop(.47,'#090911c0');
      veil.addColorStop(1,'#09091100');
      c.fillStyle = veil;
      c.fillRect(0,0,width,height);
    });
  }
  function showCard(opacity,dy) {
    card.style.opacity = opacity;
    card.style.transform = 'translateY('+dy+'px)';
    card.style.pointerEvents = opacity && kind==='intro' ? '' : 'none';
  }
  function halo(x,y,r,col,a) {
    paint(a,()=>{
      const g = c.createRadialGradient(x,y,0,x,y,r);
      g.addColorStop(0,col+'c8');
      g.addColorStop(.4,col+'58');
      g.addColorStop(1,col+'00');
      c.fillStyle = g;
      c.fillRect(x-r,y-r,2*r,2*r);
    });
  }
  function dot(x,y,r,col) {
    c.beginPath();
    c.arc(x,y,r,0,tau);
    c.fillStyle = col;
    c.fill();
  }
  function stroke(col,w) {
    c.strokeStyle = col;
    c.lineWidth = w;
    c.stroke();
  }
  function ring(x,y,r,col,w,a) {
    paint(a,()=>{
      c.beginPath();
      c.arc(x,y,r,0,tau);
      stroke(col,w);
    });
  }
  function segment(x,y,toX,toY,w,col) {
    c.beginPath();
    c.moveTo(x,y);
    c.lineTo(toX,toY);
    stroke(col,w);
  }
  function star(x,y,r,col,alpha,angle) {
    if (r < .1) return;
    paint(alpha,()=>{
      c.translate(x,y);
      c.rotate(angle);
      c.scale(r*.78,r);
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(0,-1);
      c.bezierCurveTo(.12,-.22,.16,-.13,1,0);
      c.bezierCurveTo(.16,.13,.12,.22,0,1);
      c.bezierCurveTo(-.12,.22,-.16,.13,-1,0);
      c.bezierCurveTo(-.16,-.13,-.12,-.22,0,-1);
      c.fill();
    });
  }
  function light({x,y},alpha) {
    paint(alpha,()=>{
      halo(x,y,26,'#ff8157',.61);
      dot(x,y,7,'#ff966230');
      dot(x,y,4.3,cream);
      dot(x,y,2.4,'white');
    });
  }
  function burst(x,y,t) {
    if (t<0 || t>=1) return;
    const alpha = 1-t*t, q = 1-(1-t)**3;
    ring(x,y,15+24*q,peach,1.9-1.4*t,alpha*.8);
    ring(x,y,16+42*q,peach,1,alpha*.34);
    halo(x,y,58,peach,alpha*.55);
    paint(alpha,()=>{
      for (let i=0;i<8;i++) {
        const a = i*tau/8+Math.PI/8, dx = Math.cos(a), dy = Math.sin(a);
        const u = 13+(i%2 ? 20 : 29)*q, v = u+12*(1-t);
        segment(x+dx*u,y+dy*u,x+dx*v,y+dy*v,1.7,i%2 ? cream : peach);
      }
    });
  }

  // Parse each path once. Distances are shared by the glowing tip, the
  // leading edge and the trail. The same geometry is reused at every frame.
  function path(d) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','path');
    svg.setAttribute('d',d);
    const length = svg.getTotalLength(), shape = new Path2D(d);
    if (!(length>0)) throw new Error('Empty guide path');
    function trace(start,end,color,w) {
      if (end-start < .01) return;
      c.save();
      c.setLineDash([end-start,length+1]);
      c.lineDashOffset = -start;
      c.lineWidth = w;
      c.strokeStyle = color;
      c.stroke(shape);
      c.restore();
    }
    function brush(start,end,glow) {
      trace(start,end,'#ff956715',12.4);
      trace(start,end,'#ff96632c',5.7);
      trace(start,end,peach,2.4);
      paint(glow,()=>{
        trace(Math.max(start,end-72),end,'#ffd7af',3.45);
        light(svg.getPointAtLength(end),1);
      });
    }
    return {length,trace,brush,at:d=>svg.getPointAtLength(d)};
  }
  function signal(t) {
    const bloom = span(t,.26,.7,1.07,1.51);
    if (bloom < .001) return;
    halo(cx,cy,239,'#ff7850',.24*bloom);
    for (const side of [-1,1]) for (let i=0;i<22;i++) {
      const x = cx+side*(73+10*i), phase = tau*t*2.35-i*.54+.2*side;
      const wave = (.5+.5*Math.sin(phase))**2;
      const h = 2+Math.exp(-i*.112)*(23*wave+6*Math.cos(.4*i+t*3)**2);
      const level = span(t-i*.006,.34,.65,1.06,1.31);
      paint(bloom*(1-i/22)*.69*level,()=>segment(x+h*.16,cy-h,x-h*.16,cy+h,3.8,i<7 ? gold : peach));
    }
    // Five bars follow the stroke lengths, offsets and slant of logo.svg.
    for (let i=0;i<5;i++) {
      const p = t-(4-i)*.047;
      const bounce = 1+.22*Math.sin(20*(p-.48))*Math.exp(-Math.max(0,p-.48)*6.5);
      const amp = span(p,.31,.59,1.04,1.31)*bounce;
      const h = [9.4,29.7,43.7,26.6,7.8][i]*amp;
      const offset = [6.25,4.7,0,-4.7,-4.7][i]*amp;
      paint(span(p,.31,.52,1.04,1.31),()=>{
        c.translate(cx+22*(i-2)-.19*offset,cy+offset);
        const g = c.createLinearGradient(0,-h,0,h);
        g.addColorStop(0,'#ffddaf');
        g.addColorStop(.48,'#ffad8b');
        g.addColorStop(1,'#ff805e');
        c.shadowColor = '#ff91626b';
        c.shadowBlur = 22;
        segment(.19*h,-h,-.19*h,h,13.4,g);
      });
    }
    const sparks = [[-130,-89,12,.54],[-100,55,6,.68],[101,49,8,.60],[154,-122,8,.88],
      [-218,-36,5,.65],[223,38,11,.75],[83,-68,4,.45],[-152,104,5,.87]];
    for (const [j,[x,y,r,delay]] of sparks.entries()) {
      const a = span(t-delay,0,.18,.24,.55);
      star(cx+x,cy+y-20*a,r*a,j%2 ? cream : gold,a,(t-delay)*.55-.2);
    }
  }
  function opening() {
    const {launch,orbit,arrival,contour} = guideLaunch(cx,cy,help,focus);
    const route = path(launch+orbit+arrival+contour.path);
    const a = path(launch).length, b = path(launch+orbit).length;
    const join = route.length-contour.length;
    const helpIcon = new Path2D(icons.help);
    // Keep velocity continuous through all three joins, even for a
    // short first control like the collapsed library button.
    const speeds = [a/.462,(b-a)/.544,(join-b)/.32,contour.length/.646];
    const v1 = Math.min(1640,speeds[0]*1.4,speeds[1]*1.4);
    const v2 = Math.min(1690,speeds[1]*1.4,speeds[2]*1.4);
    const v3 = Math.min(2020,speeds[2]*1.4,speeds[3]*1.85);
    function glide(t,start,end,from,to,u,v) {
      const p = unit((t-from)/(to-from)), q = 1-p;
      return mix(start,end,p*p*(3-2*p))+(to-from)*p*q*(q*u-p*v);
    }
    return t=>{
      const launch = fade(t,0,.35), into = fade(t,1.32,1.79);
      shade(launch,into,.63*launch*(1-fade(t,1.19,1.73)));
      const hx = help.left+help.width/2, hy = help.top+help.height/2;
      paint(span(t,0,.08,.19,.44),()=>{
        dot(hx,hy,17,peach);
        c.translate(hx-10,hy-10);
        c.scale(20/24,20/24);
        c.strokeStyle = '#111115';
        c.lineWidth = 1.8;
        c.stroke(helpIcon);
      });
      burst(hx,hy,t/.44);
      signal(t);
      const head = t<.53 ? glide(t,0,a,.068,.53,40,v1) :
        t<1.074 ? glide(t,a,b,.53,1.074,v1,v2) :
        t<1.394 ? glide(t,b,join,1.074,1.394,v2,v3) :
        glide(t,join,route.length,1.394,2.04,v3,0);
      const tail = guideTrailStart(head,join,contour.length,span(t,.53,1.10,1.14,1.58),fade(t,1.39,1.83));
      const echo = span(t,.22,.52,1.18,1.57);
      for (let k=1;k<=2;k++) paint(echo*(k===1 ? .58 : .26),()=>{
        const spread = k*span(t,.38,.67,1.21,1.52);
        c.translate(cx,cy);
        c.rotate(-spread*.052);
        c.scale(1+spread*.042,1+spread*.13);
        c.translate(-cx,-cy);
        route.trace(Math.max(0,tail-k*60),head-k*86,k===2 ? iris : gold,1.2);
      });
      paint(span(t,.15,.45,1.3,1.58),()=>{
        for (let i=0;i<24;i++) {
          const fraction = (i+1)/25, d = head-179*fraction;
          if (d<0) break;
          const {x,y} = route.at(d), r = fraction*27;
          paint((1-fraction)*.91,()=>dot(x+r*Math.cos(23*i),y+r*Math.sin(8*i),
            1.6-.9*fraction,[cream,peach,iris][i%3]));
        }
      });
      route.brush(tail,head,span(t,.04,.12,1.84,2.04));
      const alpha = fade(t,1.674,2.04);
      showCard(alpha,10*(1-alpha));
    };
  }

  function skipping() {
    const rect = card.getBoundingClientRect();
    const x = skip.left+skip.width/2, y = skip.top+skip.height/2;
    const surface = getComputedStyle(card).backgroundColor;
    // The text fades at its real size. Only an empty shape shrinks.
    function shrink(box,progress,kick,radius) {
      const w = mix(box.width*kick,8,progress), h = mix(box.height*kick,8,progress);
      const left = mix(box.left+box.width/2,x,progress)-w/2;
      const top = mix(box.top+box.height/2,y,progress)-h/2;
      c.beginPath();
      c.roundRect(left,top,w,h,Math.min(radius,w/2,h/2));
    }
    return t=>{
      shade(1-fade(t,.035,.23),1-fade(t,0,.064));
      const kick = 1+.026*Math.sin(Math.PI*fade(t,0,.065));
      paint(1-fade(t,.157,.21),()=>{
        shrink(focus,fade(t,.001,.205),kick,14);
        stroke(peach,2.4);
      });
      paint(1-fade(t,.158,.22),()=>{
        shrink(rect,fade(t,.055,.199),kick,20);
        c.fillStyle = surface;
        c.fill();
        stroke('#ffffff23',1);
        c.fillStyle = peach;
        c.globalAlpha *= fade(t,.08,.19);
        c.fill();
      });
      showCard(1-fade(t,0,.071),0);
      const puff = unit((t-.155)/.245);
      if (!puff) return;
      const e = 1-(1-puff)**3;
      paint(1-fade(puff,.23,1),()=>{
        halo(x,y,48,peach,.48*(1-puff));
        star(x,y,16*(1-puff),cream,1,puff*.54);
        for (let i=0;i<7;i++) {
          const a = tau*i/7+.22, dx = Math.cos(a), dy = Math.sin(a);
          const d = 9+(24+11*Math.cos(1.6*i))*e, front = d+(1-puff)*9;
          segment(x+dx*d,y+dy*d,x+dx*front,y+dy*front,2.7*(1-puff)+.15,i%3 ? peach : cream);
        }
      });
    };
  }

  const notes = [[-145,-19,-.24,1.10,peach,.68,true],[131,-51,.27,1.12,gold,.78,false],
    [208,48,-.17,.77,iris,.92,true],[-224,75,.22,.85,gold,.83,false]];
  const flares = [[-235,-42,10],[-82,-87,12],[88,28,12],[225,-21,7],[-112,71,7],
    [104,96,6],[-167,108,5],[163,124,11],[46,-108,7],[-176,-83,5]];
  function note(color,pair) {
    function eighth(x,y) {
      c.beginPath();
      c.ellipse(x-5,y,7.3,5.1,-.38,0,tau);
      c.fillStyle = color;
      c.fill();
      segment(x+1.1,y-1,x+1.1,y-23,3.8,color);
    }
    eighth(0,0);
    if (pair) {
      eighth(18,-4);
      segment(1,-23,19,-27,5,color);
    } else {
      c.beginPath();
      c.moveTo(1,-22);
      c.bezierCurveTo(2,-16,15,-18,11,-8);
      stroke(color,4);
    }
  }
  function celebrate(t) {
    const alpha = span(t,.5,.88,2.18,2.66);
    if (alpha < .001) return;
    halo(0,0,182,'#ff8457',alpha*.18);
    const r = unit((t-.51)/.68), o = 1-(1-r)**3;
    ring(0,0,37+93*o,peach,1.3,alpha*(1-r)*.58);
    ring(0,0,27+159*o,gold,1,alpha*(1-r)*.39);
    for (let i=0;i<26;i++) {
      const p = unit((t-.51-.057*(i%4))/.64);
      if (p===0 || p===1) continue;
      const a = i*tau/26+.012, dx = Math.cos(a), dy = Math.sin(a);
      const d = 52+(46+Math.sin(65*i)*21)*(1-(1-p)**3);
      const head = d+(i%3===0 ? 36 : 20)*Math.sin(Math.PI*p);
      paint(Math.sin(Math.PI*p),()=>segment(dx*d,dy*d,dx*head,dy*head,1.6+i%2,[peach,cream,iris,gold][i%4]));
    }
    for (const [x,y,angle,size,col,delay,pair] of notes) {
      const u = t-delay, p = 1-(1-unit(u/.5))**3;
      const rise = 15*Math.sin(1.2*u)+17*fade(u,1.22,1.7);
      paint(.88*span(u,0,.25,1.23,1.63),()=>{
        c.translate(x*(.4+p*.6),y*p+15-rise);
        c.rotate(angle+.24*Math.cos(4*u));
        const s = size*(1+.07*Math.sin(9*u));
        c.scale(s,s);
        note(col,pair);
      });
    }
    for (const [i,[x,y,radius]] of flares.entries()) {
      const a = t-.62-.083*(i%6), up = fade(a,0,.39);
      const z = span(a,0,.25,1.18,1.54);
      const k = z*(.72+.28*Math.sin(a*6.8+1.4*i));
      star(x*(.57+.43*up),y*up-14*a,radius*k,[gold,cream,peach][i%3],z,.3*Math.sin(a*4));
    }
    for (let i=0;i<39;i++) {
      const a = i*2.39, b = t-.57-.06*(i%6), u = 1-(1-unit(b/.91))**3;
      const x = Math.cos(a)*(42+((i*149)%201+52)*u);
      const y = Math.sin(a)*(51+((i*71)%80+28)*u)+32*b*b;
      const edge = 1-(1-fade(Math.abs(x),134,156))*fade(y,50,78);
      paint(edge*span(b,0,.14,.67,1.59)*.8,()=>dot(x,y,1.2+.65*(i%3),[iris,cream,gold,peach][i%4]));
    }
  }
  function completion() {
    const angle = .435, my = cy-78;
    const stem = h => (cx-h*Math.sin(angle))+' '+(my+h*Math.cos(angle));
    const {start:p,path:outline,length} = guideContour(focus,4,.34);
    const cable = path(`M${p.x} ${p.y}${outline}
      C${Math.max(4,p.x-160)} ${p.y} ${cx-182} ${cy-197} ${cx-148} ${cy-71}
      C${cx-128} ${cy+3} ${stem(123)} ${stem(59)}`);
    const x = landing.left+landing.width/2, y = landing.top+landing.height/2;
    const release = path(`M${stem(59)} C${stem(126)} ${cx+138} ${cy+43} ${x} ${y}`);
    const bowl = path('M-39 -8 V8 A39 39 0 0 0 39 8 V-8');
    const capsule = path('M0 31 A24 24 0 0 1 -24 7 V-23 A24 24 0 0 1 24 -23 V7 A24 24 0 0 1 0 31');
    function microphone(t) {
      const u = span(t,.42,.71,2.31,2.51), v = span(t,.49,.79,2.28,2.50);
      c.rotate(angle);
      const g = c.createLinearGradient(0,-50,0,60);
      g.addColorStop(0,'#ffdea2');
      g.addColorStop(.52,'#ffa682');
      g.addColorStop(1,'#ff826d');
      paint(span(t,.404,.46,2.46,2.54),()=>segment(0,59,0,59-12*fade(t,.405,.479),6.6,peach));
      paint(span(t,.54,.87,2.24,2.49),()=>{
        c.beginPath();
        c.roundRect(-24,-47,48,78,24);
        c.fillStyle = '#fe955920';
        c.fill();
      });
      bowl.trace(.5*bowl.length*(1-u),.5*bowl.length*(1+u),g,6.6);
      capsule.trace(0,v*capsule.length,g,7);
      light(capsule.at(v*capsule.length),span(t,.5,.56,.74,.83));
      for (let i=0;i<3;i++) {
        const k = span(t-.035*i,.61,.725,2.15,2.30);
        if (k>.02) segment(-22,-20+i*11,-22+(i===1 ? 17 : 11)*k,-20+i*11,4.1,cream);
      }
    }
    function caption(node,t,start,end,leave,stop) {
      const level = span(t,start,end,leave,stop);
      node.style.opacity = level;
      node.style.transform = 'translateY('+(16*(1-level)-24*fade(t,leave,stop))+'px)';
    }
    return t=>{
      const out = 1-fade(t,0,.205);
      shade(1-fade(t,2.48,2.96),out,.78*span(t,.01,.42,2.37,2.89));
      showCard(out,10*(1-out));
      if (t<.69) {
        const bridge = cable.length-length;
        const tail = length*fade(t,.015,.25)+bridge*fade(t,.29,.69);
        const end = length+bridge*fade(t,.01,.425);
        cable.brush(tail,end,span(t,0,.078,.40,.48));
      }
      c.save();
      c.translate(cx,my);
      celebrate(t);
      microphone(t);
      c.restore();
      caption(greeting.firstElementChild,t,.72,1.03,2.33,2.60);
      caption(greeting.lastElementChild,t,.90,1.19,2.38,2.65);
      if (t>2.42) {
        release.brush(release.length*fade(t,2.55,2.94),release.length*fade(t,2.42,2.90),
          span(t,2.42,2.55,2.86,2.95));
        burst(x,y,(t-2.86)/.355);
      }
    };
  }
  const render = kind==='intro' ? opening() : kind==='skip' ? skipping() : completion();
  return {
    duration:{intro:2.04,skip:.40,complete:3.215}[kind],
    draw(t) {
      c.clearRect(0,0,width,height);
      render(t);
    },
  };
}
