'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = name => fs.readFileSync(require.resolve('../web/'+name+'.js'), 'utf8');
const reduced = {matches:false};
const scope = {window:{},devicePixelRatio:2,matchMedia:()=>reduced};
vm.runInNewContext(source('sky'),scope);

const frames = [];
let time, light;
const gl = {
  createProgram(){}, createShader(){}, shaderSource(){}, compileShader(){}, attachShader(){},
  deleteShader(){}, linkProgram(){}, getProgramParameter(){return true;}, useProgram(){},
  getUniformLocation(_,name){return name;}, viewport(){}, uniform2f(){}, uniform3f(){},
  uniform1f(name,val){ if (name==='t') time=val; else if (name==='light') light=val; },
  drawArrays(){ frames.push([time,light]); },
};
function surface(context) {
  const events={}, colors={};
  return {
    events, colors, hidden:false, getContext:()=>context,
    parentElement:{style:{setProperty(name,value){colors[name]=value;}}},
    addEventListener(name,fn){events[name]=fn;},
  };
}
const canvas=surface(gl), sky=scope.window.NaBisSky.create(canvas);
let previous;
for (let round=0;round<3;round++) {
  const bag=new Set();
  for (let i=0;i<10;i++) {
    const song={};
    sky.select(song);
    const color=canvas.colors['--sky-0'];
    assert.notEqual(color,previous);
    bag.add(color);
    sky.select(song); // restoring the mini player
    assert.equal(canvas.colors['--sky-0'],color);
    previous=color;
  }
  assert.equal(bag.size,10);
}
sky.resize(3840,2160);
assert.ok(canvas.width<=2048 && canvas.height<=1536 && canvas.width*canvas.height<1502000);
const ui={clock:{},seek:{valueAsNumber:0}};
const main=source('main');
const player={
  audio:{},film:{hidden:true},song:{duration:200},document:{body:{dataset:{theme:'light'}}},
  active:()=>true,requestAnimationFrame(){},syncClip(){},drawCue(){},time:String,
  $:id=>ui[id],slider(el,val){el.valueAsNumber=val;},backdropSky:sky,
};
vm.runInNewContext(main.slice(main.indexOf('function frame(ms)'),main.indexOf('function resize()')),player);
for (let i=0;i<120;i++) {
  player.audio.currentTime=i/120;
  player.frame(i*1000/120);
  assert.deepEqual(frames[i],[i/120,1]);
}
player.frame(1000); // paused
player.film.hidden=false;
player.audio.currentTime=1;
player.frame(1010);
player.film.hidden=true;
player.active=()=>false;
player.frame(1020);
assert.equal(frames.length,120);
reduced.matches=true;
sky.paint(10,'light');
sky.paint(11,'light');
sky.paint(12,'dark');
assert.equal(frames.length,122);
assert.deepEqual(frames.at(-1),[0,0]);
canvas.events.webglcontextlost({preventDefault(){}});
assert.ok(canvas.hidden);
sky.paint(13,'dark');
assert.equal(frames.length,122);
canvas.events.webglcontextrestored();
sky.paint(13,'dark');
assert.equal(frames.length,123);
assert.ok(!canvas.hidden);
const fallback=surface(null);
const still=scope.window.NaBisSky.create(fallback);
still.select(null);
still.paint(12,'light');
assert.ok(fallback.hidden);
assert.equal(Object.keys(fallback.colors).length,3);
// The Mac live resize margin must not become part of the drawing buffer.
for (const sidebar of [true,false]) {
  const handlers={}, sizes=[];
  const env={document:{body:{dataset:sidebar?{sidebar:''}:{}}},
    window:{NaBisSidebar:sidebar, addEventListener:(name,fn)=>handlers[name]=fn},
    backdropSky:{resize:(...args)=>sizes.push(args)}, active:()=>true,
    innerWidth:1180,innerHeight:755,lineIndex:0};
  vm.runInNewContext(main.slice(main.indexOf('function resize()'),main.indexOf('document.fonts?.ready',main.indexOf('function resize()'))),env);
  env.resize();
  for (const width of [776,1070,960,680,1180]) {
    env.innerWidth=width; handlers.resize?.();
  }
  assert.equal(sizes.length,sidebar?1:6);
  if(sidebar) assert.equal(sizes[0][0]/sizes[0][1],1.6);
  else assert.deepEqual(sizes.at(-1),[1180,755]);
}
console.log('Stage palettes, simulated 120 Hz, pause, clip, reduced motion and WebGL fallback OK');
