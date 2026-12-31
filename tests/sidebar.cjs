'use strict';
// Run the actual sidebar lifecycle with a small DOM stand-in. No media or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
  constructor() {
    this.handlers = {};
    this.children = new Map();
    this.classes = new Set();
    this.dataset = {};
    this.style = {setProperty() {}, removeProperty() {}};
    this.value = '';
    this.scrollTop = 0;
    this.classList = {
      add: key => this.classes.add(key),
      remove: (...keys) => keys.forEach(key=>this.classes.delete(key)),
      contains: key => this.classes.has(key),
      toggle: (key,on) => on ? this.classes.add(key) : this.classes.delete(key),
    };
  }
  querySelector(key) {
    if (!this.children.has(key)) this.children.set(key,new Element());
    return this.children.get(key);
  }
  querySelectorAll() {return [];}
  insertAdjacentHTML() {}
  append() {}
  setAttribute(attr,val) {this[attr]=val;}
  removeAttribute(attr) {delete this[attr];}
  replaceChildren(...items) {this.innerHTML=items.join('');}
  addEventListener(name,fn) { this.handlers[name]=fn; }
  removeEventListener(name) {delete this.handlers[name];}
  get firstElementChild() {return this.querySelector(':first-child');}
  get lastElementChild() {return this.querySelector(':last-child');}
  closest() {return null;}
  contains() {return false;}
  getClientRects() {return [this.getBoundingClientRect()];}
  getBoundingClientRect() {return {left:20,top:32,right:122,bottom:72};}
  scrollIntoView() {}
  focus() {}
  select() {}
  matches() {return false;}
}
const document=new Element(), main=new Element(), player=new Element();
document.body=new Element();
const $=key=>document.querySelector(key);
$('sideJobs').hidden=true;
$('preferences').hidden=true;
const desk={view:'history',presentation:'grid',sync(){},navigate(key){this.view=key; panel.sync();},
  rememberView(){const saved=this.view;return ()=>this.navigate(saved);}};
const context={
  document, main, player, $, window:{NaBisDesk:desk,addEventListener(){}},
  icons:{}, icon:key=>key, tr:k=>k, data:{jobs:[],queue:[],tracks:[]},
  display:false, showHUD(){}, guard:f=>f, handleTrackAction(){},
  matchMedia:()=>({matches:true}), ResizeObserver:class {observe(){}}
};
vm.runInNewContext(fs.readFileSync(require.resolve('../web/motion/sidebar.js'),'utf8'),context);
const panel=context.window.NaBisSidebar;
$('shade').hidden=true;
const messages=[];
context.window.webkit={messageHandlers:{nabisWindow:{postMessage:value=>messages.push(value)}}};
const key=(key,extra={})=>panel.key({key,preventDefault(){},...extra});
let selected=0;
$('query').select=()=>selected++;
for(const song of [null,{id:'mini'}]) {
  context.song=song;
  desk.navigate('mine');
  assert.equal(key('k',{code:'KeyK',metaKey:true}),true);
  assert.equal(desk.view,'search');
  assert.equal(panel.open(),false);
}
assert.equal(selected,2);
context.song=null;
desk.navigate('history');
panel.enter();
assert.equal(panel.open(),false);
assert.equal(main.inert,true);
assert.equal(panel.keepVisible(),false);
assert(!document.children.has('sideSwitch'));
assert(!document.children.has('prefsBack'));
assert.ok(!$('body > header').inert);
$('library').scrollTop=160;
panel.show('mine');
assert.equal($('library').scrollTop,0);
assert.equal(main.inert,false);
assert.equal(panel.keepVisible(),true);
assert.equal($('collection').dataset.presentation,'compact');
assert.equal(key('k',{code:'KeyK',metaKey:true}),true);
assert.equal(main.dataset.side,'search');
const result=new Element();
main.contains=target=>target===result;
document.documentElement=new Element();
for (const arrow of ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown']) {
  for (const target of [document.body,document.documentElement,result])
    assert.equal(key(arrow,{target}),true,'the drawer owns arrows even after a result loses focus');
  for (const target of [player,$('seek'),$('vocal')])
    assert.equal(key(arrow,{target}),false,'stage controls retain their native keyboard handling');
}
assert.equal(key('MediaPlayPause',{target:document.body}),false);
assert.equal(key('ArrowRight',{target:result}),true);
assert.equal(key('ArrowDown',{target:result}),true);
assert.equal(key('ArrowDown',{target:player}),false);
assert.equal(key('MediaPlayPause',{target:result}),false);
delete main.contains;
context.data.jobs=[{state:'working',progress:72}];
panel.sync();
assert.match($('deskTasks').title,/72%/);
panel.showJobs();
assert.equal(key('Escape'),true);
assert.equal($('sideJobs').hidden,true);
assert.equal(panel.open(),true);
assert.equal(key('Escape'),true);
assert.equal(panel.open(),false);
assert.equal(key('ArrowRight',{target:document.body}),false,'stage shortcuts return when the drawer closes');
assert.equal($('library').scrollTop,160);
assert.equal(desk.view,'history');
assert.equal($('collection').dataset.presentation,'grid');
panel.show('search');
assert.equal(messages.at(-1),'sidebar:open');
panel.nativeEscape();
assert.equal(messages.at(-1),'sidebar:closed');
assert.equal(panel.open(),false);
assert.equal(panel.playing(),true);
for(const view of ['queue','search','mine','favorites','history']) {
  panel.select(view);
  assert.equal(panel.open(),true);
  panel.select(view);
  assert.equal(panel.open(),false,'a second click folds the active drawer');
  panel.show(view);
  assert.equal(panel.open(),true);
  panel.enter(); // A direct selection or the queue advances.
  assert.equal(panel.open(),false);
  assert.equal(panel.keepVisible(),false);
}
context.song={id:'one',music_id:'studio',youtube_id:'video',youtube_audio_id:'audio'};
const item={act:'play',id:'one'};
panel.show('mine');
assert.equal(panel.returnToSong({act:'play',id:'other',videoId:'video',service:'youtube'}),false);
assert.equal(panel.open(),true);
assert.equal(panel.returnToSong(item),true);
assert.equal(panel.open(),false);
assert.equal(panel.current({service:'yt',videoId:'studio'}),true);
assert.equal(panel.current({service:'yt',videoId:'video'}),false);
assert.equal(panel.current({service:'youtube',videoId:'video'}),true);
assert.equal(panel.current({service:'youtube',videoId:'audio'}),true);
assert.equal(panel.current({service:'yt',videoId:'audio'}),false);
assert.equal(panel.current({videoId:'video'}),true);
assert.equal(panel.current({service:'youtube',videoId:'studio'}),false);
assert.equal(panel.current({ready:true,id:'one'}),true);
assert.equal(panel.current({ready:true,id:'two'}),false);
// Connecting a TV must not turn a local return into a new TV command.
context.data.tv={id:''};
panel.show('mine');
assert.equal(panel.returnToSong(item),true);
assert.equal(panel.open(),false);
context.byId={two:{id:'two',music_id:'remote',youtube_id:'live'}};
context.data.tv={id:'two',playing:false,time:17};
let remoteFocus=0;
$('remoteToggle').focus=()=>remoteFocus++;
assert.equal(panel.currentTrack(item),context.song);
assert.equal(panel.currentTrack({service:'yt',videoId:'remote'}),context.byId.two);
assert.equal(panel.current({ready:true,id:'other',videoId:'live'}),false);
assert.equal(panel.returnToSong(item),true);
assert.equal(remoteFocus,0);
panel.leave();
assert.equal(panel.returnToSong({ready:true,id:'two'}),true);
assert.equal(remoteFocus,1);
assert.equal(context.data.tv.time,17);
assert.equal(context.data.tv.playing,false);
assert.equal(context.song.id,'one');
context.data.tv=null;
panel.leave();
let restored=0;
context.enterPlayer=()=>restored++;
assert.equal(panel.returnToSong(item),true);
assert.equal(restored,1);
let clicks=[], prevented=0;
const row={querySelector:q=>q.includes('info')?{click:()=>clicks.push('details')}:
  {dataset:item,click:()=>clicks.push('play')}};
const event={button:0,target:{closest:q=>q==='.track'?row:null},preventDefault:()=>prevented++};
main.handlers.click(event);
main.handlers.click({...event,button:2});
main.handlers.click({...event,target:{closest:()=>({})}}); // a separate control
main.handlers.contextmenu(event);
assert.deepEqual(clicks,['play','details']);
assert.equal(prevented,1);
const right={...event,button:2,pointerId:1};
main.handlers.pointerdown(right);
main.handlers.contextmenu(right);
assert.deepEqual(clicks,['play','details']);
document.handlers.pointerup({...right,type:'pointerup'});
assert.deepEqual(clicks,['play','details','details']);
main.handlers.pointerdown(right);
main.handlers.contextmenu(right);
document.handlers.pointercancel({...right,type:'pointercancel'});
assert.equal(clicks.length,3);
assert.equal(main.inert,false);
assert(!document.children.has('sideSwitch'));
context.display=true;
panel.enter();
panel.show('mine');
assert.equal(panel.open(),false);
assert.equal(panel.playing(),false);
console.log('Sidebar: clear stage on every song, on-demand views, jobs, Esc, restoration and TV OK');

// Run the actual tour against the same panel. With reduced motion all
// navigation is synchronous except for the brief completion greeting.
context.display=false;
let done;
Object.assign($('help'),{getBoundingClientRect:()=>({left:725,top:15,bottom:55,width:40,height:40})});
Object.assign($('guideHint'),{offsetWidth:275,hidden:true});
context.window.innerWidth=800;
Object.assign(context,{
  flags:{separators:{fast:'Fast'}}, slider(el,n){el.value=n;},
  matchMedia:()=>({matches:true,addEventListener(){}}),
  ResizeObserver:class {observe(){} disconnect(){}},
  getComputedStyle:()=>({visibility:'visible'}),
  cancelAnimationFrame(){}, setTimeout(cb){done=cb;}, clearTimeout(){},
  clamp:(n,min,max)=>Math.max(min,Math.min(n,max)),
});
Object.assign(context.window,{
  removeEventListener(){},
  NaBisLibrary:{settingsContent:()=>'<select name="karaokeModel"></select>'},
});
document.createElement=()=>new Element();
$('guideGreeting').children[Symbol.iterator]=Map.prototype.values;
document.querySelectorAll=selector=>{
  if(selector.includes('header .captionSlot'))return [];
  if(selector==='#deskTasks:not(.noTasks)' && $('deskTasks').disabled)return [];
  return [$(selector)];
};
Object.assign($('guide'),{
  clientWidth:800,clientHeight:600,showModal(){this.open=true;},close(){this.open=false;},
});
vm.runInNewContext(fs.readFileSync(require.resolve('../web/motion/guide.js'),'utf8'),context);
const guide=context.window.NaBisGuide, next=$('guideNext').onclick, back=$('guidePrev').onclick;
const title=()=>$('guideTitle').textContent;
const stepTo=name=>{
  for(let n=0;guide.active() && title()!==name && n<28;n++)next();
  assert.equal(title(),name);
};
context.song=null;
player.hidden=true;
context.data.jobs=[];
panel.sync();
$('results').hidden=true;
$('query').value='an existing query';
panel.settingsPage('Настройки','<form data-unsaved></form>');
$('preferences').scrollTop=72;
guide.start();
assert.equal(title(),'Поиск');
assert.equal(desk.view,'search');
assert.equal(panel.inSettings(),false);
const visited=[];
while(guide.active() && visited.length<26){
  visited.push(title());
  if(['История и избранное','Очередь'].includes(title()))
    assert.equal(desk.view,{'История и избранное':'history','Очередь':'queue'}[title()]);
  if(title()==='Настройки'){
    assert.equal(panel.inSettings(),true);
    $('preferences').scrollTop=0;
  }
  if(title()==='Караоке'){
    assert.equal(document.body.classList.contains('guidePreview'),true);
    assert.equal(player.hidden,true);
    back();
    assert.equal(panel.inSettings(),true);
    next();
  }
  next();
  if(done)done();
}
assert.deepEqual(visited,['Поиск','Свой файл','Мои песни','История и избранное',
  'Очередь','Устройства','Настройки','Караоке']);
assert.equal($('guideHint').hidden,false);
assert.equal($('guideHint').textContent,'Нажми сюда, чтобы снова пройти гид по приложению.');
assert.equal($('guideHint').style.left,'515px');
assert.equal(panel.inSettings(),true);
assert.equal($('prefsContent').innerHTML,'<form data-unsaved></form>');
assert.equal($('preferences').scrollTop,72);
assert.equal($('query').value,'an existing query');
assert.equal(document.body.classList.contains('guidePreview'),false);
assert.equal(player.hidden,true);

context.song={id:'one'};
context.data.tracks=[context.song];
context.data.jobs=[{state:'working',progress:72}];
$('results').hidden=false;

player.hidden=false;
panel.enter();
panel.show('search');
$('matches').scrollTop=210;
guide.start();
assert.equal($('guideHint').hidden,true);
next();
next();
context.data.jobs=[];
panel.sync();
assert.equal(title(),'Мои песни');
assert.equal($('guideStep').textContent,'3 / 8');
stepTo('Караоке');
assert.equal($('guideStep').textContent,'8 / 8');
assert.equal(document.body.classList.contains('guidePreview'),false);
assert.equal(player.hidden,false);
assert.equal(main.inert,true);
$('matches').scrollTop=0;
panel.nativeEscape();
assert.equal(guide.active(),false);
assert.equal(main.dataset.side,'search');
assert.equal($('matches').scrollTop,210);
assert.equal(panel.playing(),true);
assert.equal(main.inert,false);
assert.equal(context.song.id,'one');
guide.start();
stepTo('Настройки');
panel.enter(); // A queue advance takes precedence over the guide.
assert.equal(guide.active(),false);
assert.equal(panel.playing(),true);
assert.equal(panel.inSettings(),false);
assert.equal(panel.open(),false);
assert.equal(main.inert,true);

panel.leave();
player.hidden=true;
context.song.duration=100;
let tick;
Object.assign(context,{
  audio:{currentTime:12},time:String,
  setInterval(cb){tick=cb; return 1;},clearInterval(){tick=null;},
});
guide.start();
stepTo('Караоке');
assert.equal($('seek').value,120);
context.audio.currentTime=14;
tick();
assert.equal($('seek').value,140);
assert.equal(player.hidden,true);
guide.skip();
assert.equal($('guideHint').hidden,true);
assert.equal(tick,null);
assert.equal(panel.playing(),false);
assert.equal(player.hidden,true);
assert.equal(context.audio.currentTime,14);
console.log('Guide: whole route, empty and live stages, reverse, completion, dynamic steps, Escape and queue advance OK');
