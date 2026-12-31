'use strict';
// Theme changes must also work on a controller without Three.js or a player.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {EncoreTurn} = require('../web/motion/turn.js');
const source = fs.readFileSync(require.resolve('../web/motion/studio.js'),'utf8');
const root = new EventTarget(), document = new EventTarget(), reduced = new EventTarget();
const window = Object.assign(new EventTarget(), {
  Path2D: class {}, matchMedia: () => reduced, NaBisLyrics: {},
});
let now=0, frame, changes=0, strokes=0, mask='', active=false;
const ribbons = new Set();
const context = {setTransform(){}, clearRect(){}, save(){}, restore(){}, stroke(){strokes++;}};
document.createElement = name => {
  assert.equal(name,'canvas');
  return {setAttribute(){}, getContext:type => type==='2d' && context, remove(){ribbons.delete(this);}};
};
document.documentElement = Object.assign(root, {
  style:{setProperty(_,value){mask=value;},removeProperty(){mask='';}},
  classList:{add(){active=true;},remove(){active=false;}},
  animate: () => ({currentTime:450}),
});
document.body = {append:ribbon => ribbons.add(ribbon)};
const button = {value:'dark',getBoundingClientRect:()=>({x:300,y:0,width:36,height:36}),querySelector:()=>null};
vm.runInNewContext(source, {
  window, document, EncoreTurn, Path2D:window.Path2D, innerWidth:390,innerHeight:844,
  performance:{now:()=>now},getComputedStyle:()=>({getPropertyValue:()=>'#ffac91'}),
  requestAnimationFrame(fn){frame=fn; return fn;},
  cancelAnimationFrame(fn){if(fn===frame) frame=null;},
});
const change = () => window.OrbitStudio.revealTheme(button,()=>changes++);
const clean = () => {
  assert.equal(ribbons.size,0);
  assert(!active && !mask && !frame);
};
async function check() {
  // No snapshot support. Draw just the real moving outline.
  change();
  assert.equal(changes,1);
  now=400;frame();
  assert(strokes>0 && !mask);
  now=1800;frame();
  clean();
  reduced.matches=true;
  change();
  assert.equal(changes,2);
  clean();
  reduced.matches=false;
  // One transition can be replaced before its capture callback even runs.
  let finish;
  document.startViewTransition=update=>{
    const finished=new Promise(resolve=>{finish=resolve;});
    return {ready:Promise.resolve().then(update),finished,skipTransition:finish};
  };
  change();change();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(ribbons.size,1);
  assert(active && mask.startsWith('path('));
  window.dispatchEvent(new Event('resize'));
  clean();
  change();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(ribbons.size,1);
  reduced.dispatchEvent(new Event('change'));
  clean();
  change();
  await new Promise(resolve=>setImmediate(resolve));
  finish();
  await new Promise(resolve=>setImmediate(resolve));
  clean();
  console.log('Theme wave, light fallback, interruption, resize and reduced motion OK');
}
check().catch(error=>{console.error(error);process.exitCode=1;});
