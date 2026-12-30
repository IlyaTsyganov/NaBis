'use strict';

// A separate shuffle bag keeps the background independent of the instrument.
// Each entry describes the three lights of a single scene in sRGB.
window.NaBisSky = (() => {
  const palettes = [
    ['#f66047','#ff9d6c','#ea4681'], ['#246be9','#40ceda','#7254ee'],
    ['#088e77','#28caa6','#84c542'], ['#974ee6','#fc6696','#5256e9'],
    ['#ea852c','#f8c059','#d9572b'], ['#235a82','#32cabe','#067da7'],
    ['#df306b','#f488b8','#ab47bd'], ['#7d69f6','#8bc2fc','#7140c5'],
    ['#7d9d38','#e3c553','#00a78d'], ['#be4d24','#ef8d5a','#784e9a'],
  ];
  let bag = [], last = -1;
  function next() {
    if (!bag.length) {
      bag = palettes.map((_,i)=>i);
      for (let i=bag.length-1;i>0;i--) {
        const j = Math.floor(Math.random()*(i+1));
        [bag[i],bag[j]] = [bag[j],bag[i]];
      }
      if (bag.at(-1)===last) bag.reverse();
    }
    last=bag.pop();
    return palettes[last];
  }
  const vertex = `#version 300 es
    void main() {
      vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position = vec4(p*2.-1.,0.,1.);
    }`;
  const fragment = `#version 300 es
    precision highp float;
    uniform vec2 size;
    uniform float t, light;
    uniform vec3 a,b,c;
    out vec4 pixel;
    float glow(vec2 p) { return exp2(-4.2*dot(p,p)); }
    // A soft edge and a fan of fine threads share the same moving centre.
    float fold(float y, float k) {
      float d = y*k;
      float ridge = exp2(-abs(d)*17.);
      float threads = pow(.5+.5*cos(d*320.),8.)*exp2(-abs(d)*10.);
      return ridge*.32 + threads*.45 + .22*exp2(-abs(d)*4.);
    }
    void main(){
      vec2 uv=gl_FragCoord.xy/size;
      vec2 p=uv-.5;
      float u=uv.x;
      float m=sin(t*.27+u*3.1), n=cos(t*.19-u*4.8);
      float y1=p.y+.17+.16*sin(u*5.7+t*.36)+.083*n;
      float y2=p.y-.28+.14*cos(u*5.4-t*.25)-.09*m;
      float y3=p.y+.24+.19*sin(u*4.9-t*.31)-.07*cos(u*7.+t*.32);
      float s1=glow(p-vec2(-.37+.12*m,.18*n));
      float s2=glow(p-vec2(.34+.10*n,-.08-.18*m));
      float s3=glow(p-vec2(.12*m,.40*n));
      vec3 glowColor=a*s1+b*s2+c*.54*s3;
      vec3 threads=mix(a,b,u)*fold(y1,1.1+.44*n)
                   + mix(c,a,u)*fold(y2,1.1+.36*m)
                   + mix(a,c,u)*fold(y3,.9+.2*m);
      float density=.64*s1+.64*s2+.35*s3;
      vec3 base=mix(vec3(.067,.067,.082),vec3(.976,.965,.941),light);
      vec3 dark=base+glowColor*.44+threads*.68;
      vec3 bright=base-(vec3(1.)*density-glowColor*.64)*.58
                       -(vec3(1.)*dot(threads,vec3(.52))-threads)*.39;
      // Preserve contrast behind the words, the title and the transport.
      float centre=glow(p*vec2(1.22,2.25));
      float edge=smoothstep(.31,.52,abs(p.y));
      float strength=(1.-.86*centre)*(1.-.78*edge);
      vec3 col=mix(base,mix(dark,bright,light),strength);
      float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
      pixel=vec4(col+(grain-.5)/255.,1.);
    }`;
  function renderer(gl) {
    const program=gl.createProgram();
    function attach(type,src) {
      const shader=gl.createShader(type);
      gl.shaderSource(shader,src);
      gl.compileShader(shader);
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    attach(gl.VERTEX_SHADER,vertex);
    attach(gl.FRAGMENT_SHADER,fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    gl.useProgram(program);
    const loc=name=>gl.getUniformLocation(program,name);
    const colors=['a','b','c'].map(loc), size=loc('size'), time=loc('t'), light=loc('light');
    let previous;
    return (w,h,t,theme,palette)=>{
      if (palette!==previous) {
        palette.forEach((value,i)=>{
          const rgb=parseInt(value.slice(1),16);
          gl.uniform3f(colors[i],(rgb>>16)/255,((rgb>>8)&255)/255,(rgb&255)/255);
        });
        previous=palette;
      }
      gl.viewport(0,0,w,h);
      gl.uniform2f(size,w,h);
      gl.uniform1f(time,t);
      gl.uniform1f(light,theme==='light'?1:0);
      gl.drawArrays(gl.TRIANGLES,0,3);
    };
  }
  function create(canvas, prewarm = false) {
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let draw, palette, previousSong, previousTime, previousTheme, opened=false, dirty=true;
    function open() {
      opened=true;
      const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false});
      draw=gl && renderer(gl);
      canvas.hidden=!draw;
      dirty=true;
    }
    canvas.addEventListener('webglcontextlost',event=>{
      event.preventDefault();
      canvas.hidden=true;
      draw=null;
    });
    canvas.addEventListener('webglcontextrestored',open);
    // Desktop startup already prepares the instruments. Compile this small
    // program there too, before the first transition to the player.
    if (prewarm) open();
    function select(playback) {
      if (playback===previousSong && palette) return;
      previousSong=playback;
      if (playback!=null || !palette) palette=next();
      const stage = canvas.closest?.('#stage') || canvas.parentElement;
      palette.forEach((color,i)=>stage.style.setProperty('--sky-'+i,color));
      if (!opened) open();
      dirty=true;
    }
    // The lyrics retain native resolution. Cap only the fragment budget.
    function resize(width,height) {
      const ratio=Math.min(devicePixelRatio||1,Math.sqrt(1500000/Math.max(1,width*height)),2048/width,1536/height);
      const w=Math.max(1,Math.round(width*ratio)), h=Math.max(1,Math.round(height*ratio));
      if (canvas.width!==w) canvas.width=w;
      if (canvas.height!==h) canvas.height=h;
      dirty=true;
    }
    function paint(seconds,theme) {
      if (!draw) return;
      const t=reduced.matches?0:seconds;
      if (!dirty && t===previousTime && previousTheme===theme) return;
      draw(canvas.width,canvas.height,t,theme,palette);
      previousTime=t;
      previousTheme=theme;
      dirty=false;
    }
    return {select,resize,paint};
  }
  return {create};
})();
