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
  part('async function receive(', 'audio.onpause ='),ctx);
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

async function fullController() {
  const source=fs.readFileSync(require.resolve('../web/motion/remote.js'),'utf8');
  const make=()=>{
    const names=new Set();
    return {...node(),hidden:false,firstElementChild:{},
      append(child){child.parentNode=this;},prepend(){},replaceChildren(){this.innerHTML='';},
      classList:{toggle(name,on){if(on)names.add(name);else names.delete(name);},contains:name=>names.has(name)},
      addEventListener(event,listener){this['on'+event]=listener;},
      setAttribute(){},removeAttribute(){},querySelector:()=>controls.summary};
  };
  for(const id of ['summary','mini','miniStop','remote','remoteSeek','remoteNext','remoteToggle','remoteVoice','remoteVol',
      'remoteVoiceMute','remoteVolMute','remoteVoicePercent','remoteVolPercent','remoteVoiceRow',
      'shade','sideJobs',...[...source.matchAll(/ id="(\w+)"/g)].map(m=>m[1])]) controls[id]=make();
  $('remoteSeek').max=1000;
  $('shade').hidden=$('sideJobs').hidden=$('remote').hidden=true;
  let assignments=0;
  const toasts=[];
  Object.assign(ctx,{
    live:true,song:null,document:{body:make(),addEventListener(){}},main:make(),
    window:{addEventListener(){},NaBisDesk:{guest:true,remoteArt(t){assignments++;return t.cover?'image':'vinyl';}}},
    clearTimeout(){},performance:{now:()=>0},notify:message=>toasts.push(message),
  });
  ctx.byId.a={id:'a',duration:211,artist:'Artist',title:'A',cover:'one',vocal:true};
  ctx.byId.b={id:'b',duration:200,artist:'Singer',title:'B'};
  vm.runInNewContext(source,ctx);
  const remote=ctx.window.NaBisRemote, panel=$('remote');
  const full=()=>panel.classList.contains('isFull');
  const swipe=(bar,dx,dy=0,finish='pointerup',change=()=>{})=>{
    bar.offsetWidth=360;
    bar.setPointerCapture=()=>{};
    const start={pointerType:'touch',pointerId:1,isPrimary:true,clientX:180,clientY:100};
    const end={...start,clientX:180+dx,clientY:100+dy};
    bar.onpointerdown(start);
    bar.onpointermove(end);
    change();
    bar['on'+finish]({...end,type:finish,target:bar});
  };
  $('stopRemote').click=()=>$('stopRemote').onclick();
  const previous={...a,time:65,playing:true,host:true};
  status(previous);
  assert(full()&&panel.parentNode===ctx.document.body);
  assert.equal($('remoteScreen').textContent,'Караоке на основном компьютере');
  assert.equal($('remoteArt').innerHTML,'image');
  assert.equal($('remoteTime').textContent,'65','clock uses seconds, not a rounded slider step');
  const pause=$('remoteToggle').onclick();
  status(previous); // Poll still reports playing, as it did before pause.
  const resume=$('remoteToggle').onclick();
  await Promise.all([pause,resume]);
  assert.deepEqual(sent.splice(0),[['toggle','a',false,11,'first'],['toggle','a',true,11,'first']]);
  status(previous);
  assert.equal($('remoteVoicePercent').textContent,'25%');
  await $('remoteVoiceMute').onclick();
  assert.equal($('remoteVoicePercent').textContent,'0%');
  status(previous);
  assert.equal($('remoteVoicePercent').textContent,'0%','a delayed poll must not undo mute');
  status({...previous,vocal:0});
  await $('remoteVoiceMute').onclick();
  assert.deepEqual(sent.splice(0),[['vocal','a',0,11,'first'],['vocal','a',.25,11,'first']]);
  assert($('remotePrev').disabled);
  status({...previous,hasPrevious:true});
  await $('remotePrev').onclick();
  assert.deepEqual(sent.splice(0),[['previous','a',null,11,'first']]);
  for(const [mode,name] of [['shuffle','Вперемешку'],['repeat','Повтор песни'],
      ['stop','Остановиться после песни'],['order','По порядку']]) {
    await $('remoteMode').onclick();
    assert.deepEqual(sent.splice(0),[['mode','a',mode,11,'first']]);
    assert.equal($('remoteModeHint').textContent,name);
    status({...previous,mode});
    assert.equal($('remoteModeHint').textContent,name);
  }
  assert.deepEqual(toasts,[],'mode feedback never covers the remote buttons');
  $('remoteFold').onclick();
  assert.equal($('remoteModeHint').textContent,'');
  status(previous);
  assert(!full()&&panel.parentNode===ctx.main,'poll must not expand a minimized remote');
  swipe(panel,38);
  swipe(panel,-138,0,'pointercancel');
  swipe(panel,132,165);
  swipe(panel,136,0,'pointerup',()=>status({...previous,playback:12}));
  assert.deepEqual(sent,[],'short, cancelled, diagonal and stale gestures cannot stop a song');
  status(previous);
  swipe(panel,-138);
  assert.deepEqual(sent.splice(0),[['stop','a',null,11,'first']]);
  $('summary').onclick();
  assert(full());
  swipe(panel,150);
  assert.equal(assignments,1,'same cover survives polls and expand/minimize');
  assert.deepEqual(sent,[],'opening a controller must not replay the song');
  remote.request('b');
  assert.equal($('remoteArt').innerHTML,'vinyl');
  assert($('remoteToggle').disabled&&$('stopRemote').disabled);
  await $('stopRemote').onclick();
  assert.deepEqual(sent,[],'a pending request cannot stop the previous playback');
  remote.minimize();
  swipe(panel,135);
  assert.deepEqual(sent,[],'swiping a pending selection cannot stop the prior song');
  status({...a,id:'b',playback:12,loading:true});
  assert(!full());
  assert($('remoteVoiceRow').hidden);
  assert($('remoteToggle').disabled&&!$('stopRemote').disabled);
  status({...a,id:'b',playback:12});
  assert(!full()&&!$('remoteToggle').disabled);
  remote.open();
  await Promise.all([$('remoteForward').onclick(),$('remoteForward').onclick(),$('remoteBack').onclick()]);
  assert.deepEqual(sent.splice(0),[10,10,-10].map(delta=>['jump','b',delta,12,'first']));
  status(null);
  assert(!full()&&panel.hidden&&!ctx.document.body.classList.contains('remoteExpanded'));
  assert.equal($('remoteArt').innerHTML,'');
  ctx.song=ctx.byId.a;
  $('miniStop').click=()=>sent.push('stop');
  swipe($('mini'),132,0,'pointerup',()=>{ctx.loadNo++;});
  assert.deepEqual(sent,[],'a different local playback must survive');
  swipe($('mini'),132);
  assert.deepEqual(sent.splice(0),['stop']);
}

async function check() {
  songActions();
  // Pairing and stale device rows are exercised separately in devices.cjs.
  ctx.guest=true;
  status({id:'', screen:'first', volume:.4});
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

  assert.equal(shifts().length,0,'a ready song never exposes timing adjustments on the remote');
  assert.equal($('resetShift'),undefined);
  // An old client can still have an earlier command in the same batch.
  const offset = ['words',.1];
  ctx.song={id:'a'};
  ctx.loadNo=12;
  await ctx.receive({op:'offset',id:'a',playback:11,value:offset,screen:'first'});
  assert.deepEqual(applied,[],'earlier commands in the batch can change playback');
  await ctx.receive({op:'offset',id:'a',playback:12,value:offset,screen:'first'});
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
  const old = $('stopRemote');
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
  await fullController();
  console.log('Remote waits for songs, mirrors volume, releases gestures and retires stale controls');
}
check().catch(error=>{console.error(error);process.exitCode=1;});
