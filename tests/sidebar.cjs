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
const desk={view:'history',presentation:'grid',sync(){},navigate(key){this.view=key; panel.sync();}};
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
context.data.jobs=[{state:'working',progress:72}];
panel.sync();
assert.match($('deskTasks').title,/72%/);
panel.showJobs();
assert.equal(key('Escape'),true);
assert.equal($('sideJobs').hidden,true);
assert.equal(panel.open(),true);
assert.equal(key('Escape'),true);
assert.equal(panel.open(),false);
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
context.song={id:'one',music_id:'studio',youtube_id:'video'};
const item={act:'play',id:'one'};
panel.show('mine');
assert.equal(panel.returnToSong({act:'play',id:'other',videoId:'video',service:'youtube'}),false);
assert.equal(panel.open(),true);
assert.equal(panel.returnToSong(item),true);
assert.equal(panel.open(),false);
assert.equal(panel.current({service:'yt',videoId:'studio'}),true);
assert.equal(panel.current({service:'yt',videoId:'video'}),false);
assert.equal(panel.current({service:'youtube',videoId:'video'}),true);
assert.equal(panel.current({videoId:'video'}),true);
assert.equal(panel.current({service:'youtube',videoId:'studio'}),false);
assert.equal(panel.current({ready:true,id:'one'}),true);
assert.equal(panel.current({ready:true,id:'two'}),false);
context.data.tv={};
assert.equal(panel.returnToSong(item),false);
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
  if(['История','Избранное','Очередь'].includes(title()))
    assert.equal(desk.view,{'История':'history','Избранное':'favorites','Очередь':'queue'}[title()]);
  if(title()==='Подавление вокала'){
    assert.equal(panel.inSettings(),true);
    $('preferences').scrollTop=0;
  }
  if(title()==='Громкость вокала'){
    assert.equal(document.body.classList.contains('guidePreview'),true);
    assert.equal(player.hidden,true);
    back();
    assert.equal(panel.inSettings(),true);
    next();
  }
  next();
  if(done)done();
}
assert.deepEqual(visited,['Поиск','Найти','Выбрать файл','Мои песни','Искать в моих песнях',
  'Сетка или таблица','История','Избранное','Очередь','Тема','Устройства','Настройки',
  'Подавление вокала','Громкость вокала','Перемотка','Пауза или воспроизведение','Мои песни','Свернуть']);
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
$('source').parentElement=new Element();
player.hidden=false;
panel.enter();
panel.show('search');
$('matches').scrollTop=210;
guide.start();
next();
next();
assert.equal(title(),'Источник');
next();
context.data.jobs=[]; // The task completes before we get there.
panel.sync();
next();
assert.equal(title(),'Мои песни');
assert.equal($('guideStep').textContent,'5 / 22');
stepTo('Спеть');
next();
assert.equal(title(),'Действия с песней');
next();
assert.equal(title(),'В очередь');
stepTo('Перемотка');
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
stepTo('Перемотка');
assert.equal($('seek').value,120);
context.audio.currentTime=14;
tick();
assert.equal($('seek').value,140);
assert.equal(player.hidden,true);
guide.skip();
assert.equal(tick,null);
assert.equal(panel.playing(),false);
assert.equal(player.hidden,true);
assert.equal(context.audio.currentTime,14);
console.log('Guide: whole route, empty and live stages, reverse, completion, dynamic steps, Escape and queue advance OK');
