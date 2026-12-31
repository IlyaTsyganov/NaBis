'use strict';
// Startup must absorb first-use work, with no deferred compile on song clicks.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {EncoreTurn}=require('../web/motion/turn.js');
const source=fs.readFileSync(require.resolve('../web/motion/studio.js'),'utf8');
const events=[],actors=new Map();
class Object3D {
  constructor(){this.children=[];this.position={set(){}};this.rotation={set(){}};this.scale={setScalar(){}};this.color={set(){}};}
  add(child){this.children.push(child);}
  clear(){this.children=[];}
  lookAt(){}
}
class Disposable {dispose(){}}
class Renderer {
  constructor(){this.domElement={setAttribute(){}};this.capabilities={getMaxAnisotropy:()=>16};}
  setClearColor(){} setSize(){}
  async compileAsync(scene){events.push(['compile',scene.children[0].children[0].name]);}
  render(scene){events.push(['render',scene.children[0].children[0].name]);}
  getContext(){return {finish:()=>events.push(['finish'])};}
}
class Mesh extends Object3D {
  constructor(geometry,material){super();this.geometry=geometry;this.material=material;}
}
const T={WebGLRenderer:Renderer,Scene:Object3D,Group:Object3D,Mesh,Color:Disposable,
  PlaneGeometry:Disposable,MeshBasicMaterial:Disposable,DirectionalLight:Object3D,HemisphereLight:Object3D,
  PerspectiveCamera:class extends Object3D {setViewOffset(){}},
  PMREMGenerator:class {fromScene(){return {texture:{}};}dispose(){}}};
const window={THREE:T,devicePixelRatio:1};
for(const name of Object.keys(EncoreTurn.tracks)){
  const maker={dj:'DJ',keys:'Keys',mic:'Mic'}[name]||name[0].toUpperCase()+name.slice(1);
  window['make'+maker]=()=>{
    events.push(['make',name]);
    const root=new Object3D();root.name=name;root.traverse=fn=>fn({material:{map:{anisotropy:1}}});
    const actor={root,animate:()=>events.push(['pose',name])};actors.set(name,actor);return actor;
  };
}
const context={window,EncoreTurn,CSS:{supports:()=>true},performance:{now:()=>0},
  innerWidth:1280,innerHeight:800,setTimeout:fn=>{fn();},console};
vm.runInNewContext(source,context);
const studio=window.OrbitStudio;
const looks=Object.fromEntries(Object.keys(EncoreTurn.tracks).map(name=>[name,{span:900,ink:'#ffffff'}]));

async function startupOrder(){
  let release,booted=false,shown=false,removed=false,polled=false;
  const main=fs.readFileSync(require.resolve('../web/main.js'),'utf8');
  const ready=new Promise(resolve=>release=resolve);
  const ctx={window:{Encore:{ready}},resize(){},requestAnimationFrame(){},frame(){},
    location:{hash:''},live:false,boot:async()=>{booted=true;},poll:async()=>{polled=true;},
    preparation:null,pollSession:{},display:false,data:{tv:null,jobs:[]},setTimeout(){},
    document:{documentElement:{classList:{add:name=>{assert.equal(name,'motion-ready');shown=true;}}},
      getElementById:()=>({remove:()=>{removed=true;}})}};
  vm.runInNewContext(main.slice(main.indexOf('async function init()'),main.indexOf('// Bind the static controls')),ctx);
  const initializing=ctx.init();
  await Promise.resolve();
  assert(!booted&&!shown&&!polled,'buttons remain unavailable before resources are ready');
  release();await initializing;
  assert(booted&&shown&&removed&&polled,'working UI appears after warmup and library boot');
}
(async()=>{
  const warming=studio.prewarm(looks);
  assert.equal(studio.prewarm(looks),warming,'warmup is shared');
  const result=await warming;
  assert.equal(result.prepared,10);assert.equal(result.fallback,false);
  assert.equal(events.filter(row=>row[0]==='compile').length,10);
  assert.equal(events.filter(row=>row[0]==='render').length,10);
  assert.equal(events.at(-1)[0],'finish');
  const count=events.length;
  for(const name of Object.keys(looks)){
    const s={variant:name,look:looks[name],layer:{append(){}}};
    assert(studio.attach(s));assert.equal(s.actor,actors.get(name));
  }
  assert.equal(events.length,count,'first attachment uses the cache without construction or compile');
  await startupOrder();
  console.log('Startup: all ten instruments compiled/rendered once, click cache ready, UI readiness gate OK');
})().catch(error=>{console.error(error);process.exitCode=1;});
