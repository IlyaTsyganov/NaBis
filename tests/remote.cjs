'use strict';
// Exercise the real remote controls with independent TV status updates.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const main = fs.readFileSync(require.resolve('../web/main.js'), 'utf8');
const library = fs.readFileSync(require.resolve('../web/motion/library.js'), 'utf8');
const part = (start, end) => main.slice(main.indexOf(start), main.indexOf(end, main.indexOf(start)));
const controls = {}, sent = [], timers = [], applied = [];
const node = () => ({isConnected:true, style:{setProperty(){}}, max:100, value:0});
const fixed = ['remote','remoteTitle','remoteTime','remoteSeek','remoteToggle','remoteNext',
  'startQueue','remoteSettings','display'];
for (const id of fixed) controls[id] = node();
controls.display.click = () => applied.push('display');
controls.remoteSeek.max = 1000;
const $ = id => controls[id];
const ctx = {
  $, window:{}, document:{}, display:false, guest:false, data:{tv:null}, i18n:{lang:'ru'},
  pollSession:{screen:'first'}, audio:{paused:false}, toggle(){applied.push('toggle');},
  stopSong(){applied.push('stop');},advance(){applied.push('next');},
  byId:{a:{duration:100,clip:true,vocal:true},b:{duration:200}},
  tr:String, time:String, icon:String, setIf(){}, guard:fn=>fn,
  click(id,fn){ $(id).onclick=fn; },
  modal(title,html) {
    ctx.dismiss();
    for (const [,id] of html.matchAll(/ id="([^"]+)"/g)) controls[id] = node();
    const shifts = [...html.matchAll(/data-shift="(\w+)" data-by="([^"]+)"/g)]
      .map(([,shift,by])=>({dataset:{shift,by}}));
    controls.content = {querySelectorAll:()=>shifts};
  },
  dismiss() {
    for (const id of Object.keys(controls)) {
      if (fixed.includes(id)) continue;
      controls[id].isConnected = false;
      delete controls[id];
    }
  },
  setTimeout(fn){timers.push(fn);},
  command(op,id,value,extra){sent.push([op,id,value,extra?.playback,extra?.screen]);},
  changeOffset(...args){applied.push(args);},
};
vm.runInNewContext(part('function slider(', 'let toastTimer') +
  part("click('startQueue',", 'let song = null') +
  part('function settings(remote', 'function fullscreen(') +
  part('async function receive(', 'audio.onpause =') +
  library.slice(library.indexOf('function devices()'),library.indexOf('function fileForm(')),ctx);
const status = tv => { ctx.data.tv = tv; ctx.renderRemote(); };
const flush = () => timers.splice(0).forEach(fn=>fn());
const input = (control,value) => {control.value=value;control.oninput();};
const shifts = () => $('content').querySelectorAll('[data-shift]');
const a = {id:'a', screen:'first', playback:11, time:10, volume:.9, vocal:.25};

function songActions(){
  const popup={style:{},setAttribute(){},firstElementChild:{focus(){}}};
  const room={
    guest:true,live:true,display:false,window:{addEventListener(){}},
    document:{createElement:()=>popup,body:{append(){}},addEventListener(){}},
    desk:{isFavorite:()=>false},panel:{current:()=>false},byId:{a:{vocal:true,text:true,temporary:true}},
    $,icon:String,tr:String,guard:fn=>fn,clamp:n=>n,innerWidth:390,innerHeight:840,
  };
  vm.runInNewContext(library.slice(library.indexOf('const popup='),library.indexOf('function chooseFromMenu(')),room);
  const trigger={getBoundingClientRect:()=>({right:100,bottom:100}),focus(){}};
  const open=()=>room.menu('a',trigger,{type:'click'});
  open();
  assert.equal(popup.hidden,false,'a browser without native popovers can open the same menu');
  assert.match(popup.innerHTML,/В очередь.*Сохранить песню.*Подробнее/);
  assert.doesNotMatch(popup.innerHTML,/Сверить с вокалом|Изменить текст|Удалить песню/);
  popup.onkeydown({key:'Escape',stopPropagation(){},preventDefault(){}});
  assert.equal(popup.hidden,true);
  room.display=true;
  open();
  assert.equal(popup.hidden,true,'no library popover on the TV');
  room.display=false;
  room.live=false;
  open();
  assert.equal(popup.hidden,true,'no library popover on the PIN screen');
  room.guest=false;
  room.live=true;
  open();
  assert.match(popup.innerHTML,/Изменить текст.*Сверить с вокалом.*Удалить песню/);
}

async function check() {
  songActions();
  status({id:'', screen:'first', volume:.4});
  ctx.devices();
  const staleScreen = $('manageScreen');
  status(null);
  assert.equal($('manageScreen'),undefined);
  staleScreen.onclick();
  assert.deepEqual(applied,[], 'a stale Devices button cannot start the local TV');
  ctx.devices();
  $('manageScreen').onclick();
  assert.deepEqual(applied.splice(0),['display']);
  ctx.guest=true;
  ctx.devices();
  assert.equal($('manageNetwork'),undefined,'guest cannot configure access');
  status({id:'', screen:'first', volume:.4});
  ctx.devices();
  assert.equal($('manageScreen'),undefined,'guest cannot disconnect another display');
  assert.equal($('remote').hidden,false,'the paired remote is still available');
  $('remoteToggle').onclick();
  assert.deepEqual(sent.splice(0),[['toggle','',true,null,'first']]);
  ctx.settings(true);
  assert.equal($('remoteVol').value,40);
  assert.equal(shifts().length,0);
  for (const id of ['resetShift','stopRemote','remoteVoice','backdrop']) assert.equal($(id),undefined);
  status(a);
  const volume=$('remoteVol'), voice=$('remoteVoice');
  assert.equal(volume.value,90);
  assert.equal(voice.value,25);
  ctx.document.activeElement=volume;
  status({...a,volume:0,vocal:.61});
  assert.equal(volume.value,0,'mute from TV is visible while the slider still has focus');
  assert.equal($('remoteVoicePercent').textContent,'61%');
  volume.onpointerdown();
  input(volume,37);
  status({...a,volume:.55});
  assert.equal(volume.value,37,'poll does not overwrite a drag');
  volume.onpointerup();
  await volume.onchange();
  flush();
  assert.deepEqual(sent.splice(0),[['volume','',.37,undefined,'first']]);
  status({...a,volume:.74});
  assert.equal(volume.value,74);

  const seek = $('remoteSeek');
  for (const finish of ['onpointerup','onpointercancel','onlostpointercapture','onblur','ontouchend']) {
    status(a);
    seek.onpointerdown();
    input(seek,400);
    input(seek,100);
    status({...a,time:12});
    assert.equal(seek.value,100);
    seek[finish]();
    flush();
    assert.equal(seek.value,120,finish+' releases a drag with no change event');
    status({...a,time:14});
    assert.equal(seek.value,140);
  }
  assert.deepEqual(sent,[]);
  seek.onpointerdown();
  input(seek,350);
  seek.onpointerup();
  await seek.onchange();
  flush();
  assert.deepEqual(sent.splice(0),[['seek','a',.35,11,'first']]);

  const plus = shifts().find(b=>b.dataset.shift==='words' && b.dataset.by==='0.1');
  await plus.onclick();
  const [offset] = sent.splice(0);
  assert.equal(offset[0],'offset');
  assert.equal(offset[1],'a');
  assert.equal(offset[3],11);
  ctx.song={id:'a'};
  ctx.loadNo=12;
  await ctx.receive({op:'offset',id:'a',playback:11,value:offset[2],screen:'first'});
  assert.deepEqual(applied,[],'earlier commands in the batch can change playback');
  await ctx.receive({op:'offset',id:'a',playback:12,value:offset[2],screen:'first'});
  assert.deepEqual(applied.splice(0),[['words',.1]]);
  for (const op of ['stop','skip','toggle']) {
    const event = {op,id:'a',playback:12,screen:'first',value:false};
    for (const stale of [{playback:11},{id:'other'},{id:'',playback:null},{screen:'old'}])
      await ctx.receive({...event,...stale});
    assert.deepEqual(applied,[],op+' cannot control a replacement song or TV');
    await ctx.receive(event);
    assert.deepEqual(applied.splice(0),[op==='skip'?'next':op]);
  }
  await ctx.receive({op:'toggle',id:'a',playback:12,screen:'first',value:true});
  assert.deepEqual(applied,[], 'a delayed Play cannot pause a song that already started');
  const oldStop = $('stopRemote');
  seek.onpointerdown();
  input(seek,730);
  status({...a,screen:'second'});
  await seek.onchange();
  await oldStop.onclick();
  assert.deepEqual(sent,[], 'the same song and playback number on a different TV are distinct');
  status({...a,loading:true});
  for (const id of ['remoteToggle','remoteNext','startQueue','remoteSeek']) assert($(id).disabled,id);
  for (const id of ['remoteToggle','remoteNext','startQueue']) $(id).onclick();
  assert.deepEqual(sent,[]);
  assert.equal($('remoteTime').textContent,'Загрузка песни…');
  assert.equal(shifts().length,0);
  assert.equal($('remoteVoice'),undefined);
  assert($('remoteVol'));
  await $('stopRemote').onclick();
  assert.deepEqual(sent.splice(0),[['stop','a',null,11,'first']]);
  ctx.settings(true);
  status(a);
  assert($('remoteVoice'));
  for (const id of ['remoteToggle','remoteNext','startQueue','remoteSeek']) assert(!$(id).disabled,id);
  seek.onpointerdown();
  input(seek,730);
  status({id:'',playback:null});
  status({id:'b',playback:12,time:6});
  assert.equal(seek.value,30);
  await seek.onchange();
  assert.equal($('remoteVoice'),undefined);
  await plus.onclick();
  const old = shifts()[0];
  status(null);
  assert($('remote').hidden);
  assert.equal($('content'),undefined);
  await old.onclick();
  ctx.settings(true);
  assert.equal($('content'),undefined);
  assert.deepEqual(sent,[],'detached controls cannot send stale commands');
  controls.content = {};
  status(null);
  assert($('content'),'other dialogs stay open');
  console.log('Remote waits for songs, mirrors volume, releases gestures and retires stale controls');
}
check().catch(error=>{console.error(error);process.exitCode=1;});
