'use strict';
// Ready songs must reuse their files and still own a cancellable instrument transition.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../web/main.js'), 'utf8');
const calls = [];
const context = {
  window:{Encore:{begin:info => { calls.push(['begin', info]); return 7; }, close:id => calls.push(['close', id])},
    NaBisListen:{close:() => calls.push(['listen-close'])}},
  data:{tv:null}, display:false, preparation:{id:'old'}, song:null,
  byId:{saved:{title:'Готовая песня', artist:'Локальная библиотека'}},
  connectWindowsSound:() => {}, stopSong:() => { context.song=null; calls.push(['stop']); },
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
