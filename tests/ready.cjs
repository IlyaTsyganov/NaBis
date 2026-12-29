'use strict';
// Ready songs must reuse their files and still own a cancellable instrument transition.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../web/main.js'), 'utf8');
const calls = [];
const context = {tr:s=>s, i18n:{message:s=>s},
  window:{Encore:{begin:info => { calls.push(['begin', info]); return 7; }, close:id => calls.push(['close', id])},
    NaBisListen:{close:() => calls.push(['listen-close'])}},
  data:{tv:null}, display:false, preparation:{id:'old'}, song:null,
  byId:{saved:{title:'Готовая песня', artist:'Локальная библиотека'}},
  connectDesktopSound:() => {}, stopSong:() => { context.song=null; calls.push(['stop']); },
  playSong:async (id,scene) => calls.push(['play',id,scene]),
  command:async (...args) => calls.push(['command',...args]), notify:() => {},
};
vm.runInNewContext(source.slice(source.indexOf('async function choose('), source.indexOf('async function playSong(')), context);
(async () => {
  const fade = () => calls.push(['fade']);
  const origin = {x:.7,y:.4,width:100,height:40};
  await context.choose('saved',null,{origin,fadeSound:fade});
  const info=calls.find(row=>row[0]==='begin')[1];
  assert.equal(info.ready,true); assert.equal(info.title,'Готовая песня');
  assert.equal(info.origin,origin); assert.equal(info.fadeSound,fade);
  assert.equal(context.preparation,null);
  assert.deepEqual(calls.at(-1),['play','saved',7]);
  info.onCancel(); assert.equal(calls.at(-1)[0],'stop');
  calls.length=0;
  await context.choose('saved',42);
  assert(!calls.some(row=>row[0]==='begin')); assert.deepEqual(calls.at(-1),['play','saved',42]);
  context.data.tv={}; calls.length=0;
  await context.choose('saved',null,{fadeSound:fade});
  assert(!calls.some(row=>row[0]==='begin'||row[0]==='play'));
  assert(calls.some(row=>row[0]==='fade'));
  assert.deepEqual(calls.at(-1),['command','play','saved']);
  console.log('Saved song: short instrument transition, existing files, cancellation and remote routing OK');
})().catch(error=>{console.error(error);process.exitCode=1;});

// Exercise the actual scene clock and player. Disable only canvas drawing (zero viewport).
async function coverTest() {
  const script=fs.readFileSync(require.resolve('../web/encore.js'),'utf8');
  const log=[];
  const ctx={tr:s=>s, i18n:{message:s=>s},
    window:{innerWidth:0,innerHeight:0}, document:{hidden:false,getElementById:()=>({hidden:true})},
    reduced:{matches:false},EncoreTurn:{arrival:1.32,departure:1.28},unit:v=>Math.max(0,Math.min(1,v)),
    progress(){},setTimeout(){},close(){ctx.session?.resolve?.(false);ctx.session=null;},
    loadNo:0,clearVocal(){},connectDesktopSound(){},film:{pause(){},removeAttribute(){},load(){}},
    audio:{pause(){},currentTime:0,async play(){log.push('play');}},$:()=>({}),
    api:async()=>({video:[],lines:[[]],notes:[]}),pref:{get:()=>[0,0]},icon(){},esc(){},time(){},
    enterPlayer(){log.push('enter');},updatePlay(){},drawCue(){},showHUD(){},
  };
  vm.runInNewContext(script.slice(script.indexOf('const IN=EncoreTurn.'),script.indexOf('// Shuffle each set'))+
    script.slice(script.indexOf('function reveal('),script.indexOf('const warmup='))+
    source.slice(source.indexOf('async function playSong('),source.indexOf('function updatePlay()')),ctx);
  ctx.window.Encore={active:id=>ctx.session?.id===id,reveal:ctx.reveal,close:ctx.close};
  const scene=()=>ctx.session={id:7,clock:{value:0},compact:true};
  let s=scene(), done=ctx.playSong('saved',7);
  await new Promise(resolve=>setImmediate(resolve));
  ctx.update(s,1319);
  assert.deepEqual(log,[],'keep library behind the first frames');
  ctx.update(s,1320);ctx.update(s,1600);
  assert.deepEqual(log,['enter'],'show the player once, under a complete wave');
  ctx.update(s,2601);await done;
  assert.deepEqual(log,['enter','play'],'only start playback after departure');
  log.length=0;s=scene();done=ctx.playSong('saved',7);
  await new Promise(resolve=>setImmediate(resolve));
  ctx.close();ctx.update(s,2601);await done;
  assert.deepEqual(log,[],'a cancelled scene cannot show the player or play');
  ctx.reduced.matches=true;scene();await ctx.playSong('saved',7);
  assert.deepEqual(log,['enter','play'],'reduced motion is immediate');
  console.log('Library remains through arrival, player behind departure, cancellation and reduced motion OK');
}
coverTest().catch(error=>{console.error(error);process.exitCode=1;});
