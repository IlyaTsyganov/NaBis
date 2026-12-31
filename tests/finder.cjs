'use strict';
// Exercise the shared finder through its DOM events and public action/sync API.
// The fake transport deliberately delivers responses even after cancellation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const finder = fs.readFileSync(require.resolve('../web/motion/finder.js'), 'utf8');

function page({hints=true, onStage=false}={}) {
  const nodes = {}, timers = new Set(), calls = [];
  const frames=new Set();
  function flush() {
    for (const fn of [...frames]) {frames.delete(fn);fn();}
  }
  let observed, signal;
  class IntersectionObserver {
    constructor(cb){signal=target=>cb([{target,isIntersecting:true}]);}
    observe(target){observed=target;}
    unobserve(target){if (observed===target) observed=null;}
  }
  function createElement(tag) {
    if (tag!=='template') return {};
    return {content:{},set innerHTML(html) {
      this.content.firstElementChild={
        dataset:{hit:html.match(/data-hit="([^"]+)"/)[1]},html,
        contains(node){return node===this;},
        remove(){
          const list=this.parentElement;
          list.children.splice(list.children.indexOf(this),1);
          list.writes++;
        }
      };
    }};
  }
  const $ = id => nodes[id] ??= {
    value:'', innerHTML:'', writes:0, events:{}, classList:{toggle(){}},
    setAttribute(k,v) {this[k]=v;}, removeAttribute(k) {delete this[k];},
    querySelector(selector) {return $(id+selector);},
    addEventListener(event,handler) {this.events[event]=handler;},
    append(child) {child.parentElement=this;}, before(child) {child.parentElement=this.parentElement;},
    focus(){}, blur(){}, replaceChildren(){},
  };
  $('results').hidden=true;
  for (const id of ['savedHits','tempHits','onlineHits']) {
    const list=$(id);
    list.children=[];
    Object.defineProperties(list,{
      firstElementChild:{get:()=>list.children[0]||null},
      lastElementChild:{get:()=>list.children.at(-1)||null},
      innerHTML:{get:()=>list.children.map(n=>n.html).join('')},
    });
    list.replaceChildren=()=>{list.children.length=0;list.writes++;};
    list.insertBefore=(child,before)=>{
      if (child.parentElement) child.remove();
      child.parentElement=list;
      list.children.splice(before?list.children.indexOf(before):list.children.length,0,child);
      list.writes++;
    };
  }
  $('search').querySelector('.tools').append($('upload'));
  const tracks = [
    {id:'kept', artist:'Nena', title:'99 Luftballons',source:'YouTube Music'},
    {id:'live', artist:'Nena', title:'99 Luftballons · Live', temporary:true},
    {id:'other',artist:'IU',title:'Good Day'},
  ];
  const data = {tracks, jobs:[], queue:[]};
  const byId = Object.fromEntries(tracks.map(s=>[s.id,s]));
  const services = {yt:'YouTube Music', youtube:'YouTube', sc:'SoundCloud', auto:'Все источники'};
  const forbidden = () => assert.fail('A background preparation took over the stage');
  const scope = {
    $, data, byId, main:$('main'), icons:{}, flags:{services}, options:{queue:false}, live:true,
    loadNo:1,display:false,preparation:null,document:{createElement,addEventListener(){}}, i18n:{onChange(){},message:String}, IntersectionObserver,
    requestAnimationFrame:fn=>{frames.add(fn);return fn;},cancelAnimationFrame:fn=>frames.delete(fn),
    tr:String, esc:String, time:String, round:()=>'', icon:()=>'', keepButton:()=>'', notify(){},
    pref:{get:(k,fallback)=>k==='onlineHints'?hints:fallback, set(){}},
    click:(id,fn)=>$(id).addEventListener('click',fn),
    setIf(id,html) {
      if ($(id).innerHTML===html) return false;
      $(id).innerHTML=html;
      $(id).writes++;
      return true;
    },
    setTimeout(fn) {timers.add(fn);return fn;},
    clearTimeout:fn=>timers.delete(fn), AbortController,
    window:{
      NaBisDesk:{view:'search',searched(){},sourceKey:r=>r.videoId||r.recording||'',
        recording:r=>r,tiles:()=>'',favoriteButton:()=>''},
      NaBisSidebar:{syncEscape(){},open:()=>onStage,playing:()=>onStage,inSettings:()=>false,
        currentTrack:r=>onStage && r.id===tracks[2].id ? tracks[2] : null},
      NaBisLibrary:{markCurrent(){}}, Encore:{begin:forbidden,close:forbidden},
    },
    song:onStage?tracks[2]:null, audio:{paused:false,currentTime:84,pause:forbidden,play:forbidden},
    choose:forbidden, stopSong:forbidden, openPreparation:forbidden, enterPlayer:forbidden,
    startLocalPreparation:forbidden,
    api(path,body) {
      return new Promise((resolve,reject)=>calls.push({path,body,resolve,reject}));
    },
    poll:async()=>scope.window.NaBisFinder.sync(),
  };
  vm.runInNewContext(finder,scope);
  const ui=scope.window.NaBisFinder;
  ui.sync();
  function submit(query) {
    $('query').value=query;
    $('search').events.submit({preventDefault(){}});
  }
  function type(query) {
    $('query').value=query;
    $('query').events.input();
    for (const fn of timers) {timers.delete(fn);fn();}
  }
  function action(act,id,origin) {
    const buttons=$('onlineHits').innerHTML.match(/<button\b[^>]*>/g)||[];
    const button=buttons.find(b=>b.includes('data-act="'+act+'"')&&b.includes('data-id="'+id+'"'));
    assert(button && !button.includes('disabled'), 'Expected an enabled '+act+' button for '+id);
    return ui.action({dataset:{act,id}},origin);
  }
  return {$,data,byId,scope,ui,submit,type,action,calls,path:p=>calls.filter(c=>c.path===p),
    flush,frames,tail:()=>observed,approach:node=>signal(node)};
}

const settle=()=>new Promise(resolve=>setImmediate(resolve));
const names={yt:'YouTube Music',youtube:'YouTube',sc:'SoundCloud'};
const remote=(id,service='yt')=>({id,service,title:id,artist:'Nena',source:names[service],videoId:id});

async function independentGroups() {
  const {$,submit,path,byId}=page();
  submit('Nena');
  const local=path('library-search')[0], [yt,youtube,sc]=path('search');
  assert.deepEqual(path('search').map(c=>c.body.service),['yt','youtube','sc']);
  assert(path('search').every(c=>c.body.serviceOnly));
  // The original local request must still contribute a lyric match that
  // cannot be found by title, independent of the parallel online requests.
  assert.equal(path('library-search').length,1);
  local.resolve([byId.kept,byId.live,{...byId.other,why:'words'}]);
  await settle();
  assert.equal($('savedGroup').hidden,false);
  assert.equal($('tempGroup').hidden,false);
  assert.match($('savedHits').innerHTML,/99 Luftballons/);
  assert.doesNotMatch($('savedHits').innerHTML,/hitProvider/);
  assert.match($('savedHits').innerHTML,/Good Day/);
  assert.doesNotMatch($('savedHits').innerHTML,/Live/);
  assert.match($('tempHits').innerHTML,/Live/);
  const writes=()=>[$('savedHits').writes,$('tempHits').writes];
  const before=writes();
  sc.resolve([remote('Remix','sc')]);
  await settle();
  assert.match($('onlineHits').innerHTML,/Remix/);
  assert.doesNotMatch($('onlineHits').innerHTML,/Original/);
  yt.resolve([remote('Original')]);
  youtube.reject(new Error('offline'));
  await settle();
  assert.deepEqual($('onlineHits').children.map(n=>n.dataset.hit),['Original','Remix']);
  assert.match($('onlineStatus').innerHTML,/Часть источников недоступна/);
  $('matches').events.click({target:{closest:()=>true}});
  assert.deepEqual(path('search').map(c=>c.body.service),['yt','youtube','sc','youtube']);
  path('search').at(-1).resolve([remote('Second','youtube')]);
  await settle();
  assert.deepEqual($('onlineHits').children.map(n=>n.dataset.hit),['Original','Second','Remix']);
  assert.equal(path('library-search').length,1);
  assert.deepEqual(writes(),before,'A retry should not replace focused local rows');
}

async function providerPriority(onStage) {
  const {$,submit,path,flush}=page({onStage});
  submit('Nena Song');
  const [yt,youtube,sc,resolver]=path('search');
  assert.equal(resolver.body.service,'auto');
  const artist='Extremely long name '.repeat(8);
  sc.resolve([remote('sc','sc')]);
  resolver.resolve([remote('also-sc','sc'),remote('also-yt','yt'),remote('also-youtube','youtube')]);
  await settle();flush();
  const list=$('onlineHits');
  assert.deepEqual(list.children.map(n=>n.dataset.hit),['also-yt','also-youtube','sc','also-sc']);
  youtube.resolve([{...remote('video','youtube'),artist}]);
  yt.resolve([remote('music'),{...remote('other-id'),videoId:'also-yt'}]);
  await settle();flush();
  assert.deepEqual(list.children.map(n=>n.dataset.hit),['music','other-id','video','also-youtube','sc','also-sc']);
  assert(list.children[2].html.includes(artist+'</bdi>'));
  assert.doesNotMatch(list.innerHTML,/hitProvider|YouTube|SoundCloud/);
  assert.doesNotMatch(list.innerHTML,/Звук подберём/);
}

async function supersededSearch() {
  const {$,submit,path,byId}=page();
  submit('Nena');
  submit('IU');
  const [oldLocal,local]=path('library-search'), [oldRemote,current]=path('search').filter(c=>c.body.service==='yt');
  local.resolve([byId.other]);
  current.resolve([{...remote('Blueming'),artist:'IU'}]);
  await settle();
  oldLocal.resolve([byId.kept,byId.live]);
  oldRemote.resolve([remote('Late')]);
  await settle();
  assert.match($('savedHits').innerHTML,/Good Day/);
  assert.equal($('tempGroup').hidden,true);
  assert.match($('onlineHits').innerHTML,/Blueming/);
  assert.doesNotMatch($('savedHits').innerHTML+$('onlineHits').innerHTML,/Late|Nena/);
}

async function repeatSearch(onStage) {
  const {$,submit,path,byId,data,ui,flush}=page({onStage});
  const words={...byId.other,why:'words'};
  submit('marker');
  path('library-search')[0].resolve([words]);
  path('search')[0].resolve([remote('different')]);
  await settle();flush();
  assert.match($('savedHits').innerHTML,/По словам/);
  ui.lyricsChanged();
  path('library-search')[1].resolve([]);
  await settle();flush();
  assert.equal($('savedGroup').hidden,true);
  submit('marker');
  submit('marker');
  const [, ,late,current]=path('library-search');
  current.resolve([]);
  await settle();flush();
  late.resolve([words]);
  await settle();flush();
  assert.equal($('savedGroup').hidden,true,'late replies cannot restore the removed words');
  assert.equal(path('search').length,3,'keep usable and pending provider results');

  const link='https://youtu.be/vTEST000001';
  submit(link);
  const ready={...byId.kept,ready:true};
  path('library-search').at(-1).resolve([ready]);
  path('search').at(-1).resolve([ready]);
  await settle();flush();
  assert.equal($('onlineGroup').hidden,true);
  if (onStage) {
    // Repeat immediately after deleting, while the old poll is still visible.
    submit(link);
    assert.equal(path('search').length,5);
    path('search').at(-1).resolve([remote('fresh','youtube')]);
    path('library-search').at(-1).resolve([]);
    await settle();flush();
  }
  delete byId.kept;
  data.tracks=data.tracks.filter(t=>t.id!==ready.id);
  ui.sync();
  path('library-search').at(-1).resolve([]);
  await settle();flush();
  assert.equal(path('search').length,onStage?5:4,'a poll never starts a network search');
  if (!onStage) {
    submit(link);
    path('library-search').at(-1).resolve([]);
    path('search').at(-1).resolve([remote('fresh','youtube')]);
    await settle();flush();
  }
  assert.equal(path('search').length,5);
  assert(path('search').slice(3).every(c=>c.body.service==='auto'),'a link has only one resolver');
  assert.match($('onlineHits').innerHTML,/fresh/);
  assert.doesNotMatch($('onlineHits').innerHTML,/Звук подберём/);
  assert.equal($('savedGroup').hidden,true);
}

async function privateTyping() {
  const {type,submit,path,$,byId}=page({hints:false});
  type('Nena');
  path('library-search')[0].resolve([byId.kept]);
  await settle();
  assert.match($('savedHits').innerHTML,/Luftballons/);
  assert.equal(path('search').length,0);
  submit('Nena');
  assert.deepEqual(path('search').map(c=>c.body.service),['yt','youtube','sc']);
  for (const batch of path('search')) batch.resolve([]);
  await settle();
}

async function mergedResults(onStage) {
  const {$,submit,path,flush}=page({onStage});
  submit('A song');
  const [yt,youtube,sc]=path('search');
  assert(yt.body.searchId && yt.body.searchId===sc.body.searchId);
  sc.resolve([{...remote('group','yt'),title:'Merged',aliases:['yt:one','sc:two']}]);
  await settle();flush();
  yt.resolve([{...remote('group','sc'),title:'Stale',aliases:['sc:two']}]);
  youtube.resolve([remote('another','youtube')]);
  await settle();flush();
  assert.deepEqual($('onlineHits').children.map(n=>n.dataset.hit),['group','another']);
  assert.match($('onlineHits').innerHTML,/Merged/);
  assert.doesNotMatch($('onlineHits').innerHTML,/Stale|hitProvider/);
  assert.doesNotMatch($('matches').innerHTML,/onlineFilter/);
}

async function singOnline(onStage) {
  const {$,scope,submit,path,action,flush}=page({onStage});
  const opened=[];
  scope.startLocalPreparation=(...args)=>opened.push(args);
  scope.options.queue=true;
  submit('Example');
  path('search')[0].resolve([remote('Slow'),remote('Sing'),remote('Queue'),remote('Late')]);
  await settle();flush();
  assert.match($('onlineHits').innerHTML,/class="accent" data-act="prepare"[^>]*>Спеть</);
  const origin={x:.4,y:.7}, one=action('prepare','Slow'), two=action('prepare','Sing',origin);
  const queue=action('enqueue','Queue');
  const [old,job,queued]=path('prepare');
  assert.equal(job.body.queue,false);
  assert.equal(queued.body.queue,true);
  old.resolve({id:'first'});queued.resolve({id:'next'});
  await Promise.all([one,queue]);
  assert.equal(opened.length,0,'only the latest explicit selection may launch');
  job.resolve({id:'second'});
  await two;
  assert.equal(opened.length,1);
  assert.equal(opened[0][0],'second');
  assert.equal(opened[0][1].title,'Sing');
  assert.equal(opened[0][1].origin,origin);
  const late=action('prepare','Late');
  scope.loadNo++;
  path('prepare').at(-1).resolve({id:'late'});
  await late;
  assert.equal(opened.length,1,'a new player owns the stage');
}

async function backgroundActions(paused) {
  const {$,submit,action,data,byId,scope,path,ui,flush}=page({onStage:true});
  scope.audio.paused=paused;
  // An occupied remote screen must not be interrupted by new requests.
  data.tv={id:'other',screen:'busy'};
  submit('Nena');
  path('library-search')[0].resolve([byId.kept,byId.live]);
  path('search')[0].resolve([remote('First'),remote('Next')]);
  await settle();
  flush();
  for (const [act,id,queue] of [['prepare','First',false],['enqueue','Next',true]]) {
    const done=action(act,id);
    const job=path('prepare').at(-1);
    assert.equal(job.body.id,id);
    assert.equal(job.body.queue,queue);
    const uid='job-'+id;
    data.jobs.push({id:uid,state:'working'});
    if (queue) data.queue.push(uid);
    job.resolve({id:uid});
    await done;
    data.jobs.at(-1).state='done';
    byId[uid]={id:uid,title:id,artist:'Nena',temporary:true};
    data.tracks.push(byId[uid]);
    ui.sync();
    path('library-search').at(-1).resolve(data.tracks.filter(t=>t.artist==='Nena'));
    await settle();
    assert($('tempHits').innerHTML.includes(uid));
    assert(!$('onlineHits').innerHTML.includes(id));
    assert.equal(scope.song,byId.other);
    assert.equal(scope.audio.currentTime,84);
    assert.equal(scope.audio.paused,paused);
    assert.equal($('results').hidden,false);
  }
  assert.equal(path('prepare').length,2);
}

async function queueToggle() {
  const {$,submit,path,data,byId,ui,scope}=page({onStage:true});
  const notices=[];
  scope.notify=msg=>notices.push(msg);
  submit('Nena');
  path('library-search')[0].resolve([byId.kept]);
  path('search')[0].resolve([]);
  await settle();
  for (const outcome of ['advanced','duplicate','gone']) {
    const shown=outcome==='duplicate'?['live','kept','kept']:['live','kept','other'];
    data.queue=shown.slice();
    ui.sync();
    const [,i]=$('savedHits').innerHTML.match(/data-act="remove" data-id="kept" data-i="(\d+)"/);
    const button={dataset:{act:'remove',id:'kept',i}};
    scope.control=async(act,id,value,{index,order,unique})=>{
      assert.equal(act,'remove');
      assert.equal(id,'kept');
      assert.equal(index,1);
      assert.deepEqual(order,shown);
      assert.equal(unique,true);
      data.queue=outcome==='duplicate'?['live','kept']:['other'];
      if (outcome==='gone') throw {sourceMessage:'Очередь уже изменилась. Повтори действие.'};
      await scope.poll();
    };
    if (outcome==='gone') {
      await assert.rejects(ui.action(button),{sourceMessage:'Очередь уже изменилась. Повтори действие.'});
      assert.deepEqual(notices,[],'no confirmation when a different client removed the recording');
    } else {
      await ui.action(button);
      assert.deepEqual(notices.splice(0),[outcome==='duplicate'
        ?'Убрана одна копия. Песня осталась в очереди.':'Убрано из очереди']);
    }
    assert.equal(button.disabled,false);
    assert.equal($('savedHits').innerHTML.includes('data-act="remove"'),outcome==='duplicate');
  }
}

async function failedSubmission() {
  const {$,submit,action,path,scope,flush}=page({onStage:true});
  scope.window.NaBisLibrary.failure=job=>job.msg;
  submit('Nena');
  path('library-search')[0].resolve([]);
  path('search')[0].resolve([remote('First')]);
  await settle();
  flush();
  $('keepTrack').checked=true;
  const first=action('enqueue','First');
  path('prepare')[0].reject({sourceMessage:'В очереди уже 80 треков.'});
  await first;
  assert.match($('onlineHits').innerHTML,/Попробовать ещё раз/);
  const repeat=action('enqueue','First');
  assert.equal(path('prepare')[1].body.queue,true);
  path('prepare')[1].reject({sourceMessage:'Выполни поиск ещё раз.'});
  await repeat;
  assert.match($('onlineHits').innerHTML,/Повторить поиск/);
  await action('enqueue','First');
  assert.equal(path('prepare').length,2,'never substitute an expired ID');
  assert.equal(path('search').length,6,'request fresh results even for the same query');
  assert.equal($('keepTrack').checked,true);
  path('search')[3].resolve([remote('Fresh')]);
  await settle();flush();
  let opened;
  scope.startLocalPreparation=id=>opened=id;
  const fresh=action('prepare','Fresh');
  assert.equal(path('prepare')[2].body.save,true,'the fresh recording uses the original save choice');
  path('prepare')[2].resolve({id:'job'});
  await fresh;
  assert.equal(opened,'job');
  assert.equal($('keepTrack').checked,false,'a successful submission clears the save choice');
  $('keepTrack').checked=true;
  submit('Other');
  assert.equal($('keepTrack').checked,false,'a different query starts with its own choice');
  assert.equal(scope.audio.currentTime,84);
  assert.equal(scope.audio.paused,false);
}

async function progressiveList() {
  const {$,submit,path,tail,approach,flush,frames,ui}=page({onStage:true});
  const list=$('onlineHits');
  submit('Nena');
  const yt=path('search').find(c=>c.body.service==='yt');
  const sc=path('search').find(c=>c.body.service==='sc');
  const rows=Array.from({length:34},(_,i)=>remote('mix'+i,'sc'));
  sc.resolve(rows);
  path('library-search')[0].resolve([]);
  await settle();
  assert.equal(frames.size,1);
  flush();
  const first=list.firstElementChild;
  assert(list.children.length<rows.length);
  const stale=tail();
  yt.resolve([remote('top')]);
  await settle();flush();
  assert.equal(list.children[1],first,'Loading a higher ranked batch keeps the mounted cover');
  assert.notEqual(stale,tail());
  approach(stale);
  assert.equal(frames.size,0);
  list.events.focusin({target:tail()});
  flush();
  assert(list.children.length>8);
  for(let i=0;i<6 && tail();i++) {approach(tail());flush();}
  assert.equal(list.children.length,35);
  assert.equal(tail(),null);
  const writes=list.writes;
  ui.refresh();flush();
  assert.equal(list.writes,writes,'No reattachment for unchanged results');
  ui.refresh();
  submit('IU');
  approach(stale);flush();
  assert.equal(list.children.length,0);
  assert.equal(tail(),null);
}

function keyboardResults() {
  const {$,type,submit}=page({onStage:true});
  type('Nena');
  let focus='input';
  const actions=[0,1].map(i=>({matches:()=>true,focus(){focus=i;}}));
  $('matches').querySelector=()=>actions[0];
  $('matches').querySelectorAll=()=>actions;
  $('query').focus=()=>{focus='input';};
  $('query').blur=()=>{focus='page';};
  submit('Nena');
  assert.equal(focus,'input','Enter keeps the search ready for ArrowDown');
  for (const modifier of ['altKey','ctrlKey','metaKey','shiftKey','isComposing']) {
    $('query').events.keydown({key:'ArrowDown',[modifier]:true,preventDefault:()=>assert.fail(modifier)});
    assert.equal(focus,'input');
  }
  function press(key) {
    let consumed=false;
    const handler=$(focus==='input'?'query':'matches').events.keydown;
    handler({target:actions[focus],key,preventDefault(){consumed=true;}});
    assert(consumed);
  }
  press('ArrowDown'); assert.equal(focus,0);
  press('ArrowDown'); assert.equal(focus,1);
  press('ArrowDown'); assert.equal(focus,1);
  press('ArrowUp'); assert.equal(focus,0);
  press('ArrowUp'); assert.equal(focus,'input');
}

function refreshedResultFocus() {
  const {$,scope,submit,data,ui}=page({onStage:true});
  submit('Nena');
  const {document}=scope;
  document.body={};
  scope.CSS={escape:String};
  const cards=$('savedHits');
  const original=cards.firstElementChild;
  const heart={closest:()=>original,matches:s=>s==='.favorite'};
  document.activeElement=heart;
  const remove=original.remove;
  original.remove=function() {remove.call(this);document.activeElement=document.body;};
  const replacement={focus(){document.activeElement=this;}};
  $('matches').querySelector=selector=>{
    assert.equal(selector,'[data-hit="kept"]');
    assert.notEqual(cards.firstElementChild,original);
    return {querySelector:s=>s.startsWith('.favorite') && replacement};
  };
  data.queue=['kept'];
  ui.sync();
  assert.equal(document.activeElement,replacement,'a new card restores the same focused heart');
}

(async()=>{
  keyboardResults();
  refreshedResultFocus();
  await progressiveList();
  await independentGroups();
  await providerPriority(false);
  await providerPriority(true);
  await supersededSearch();
  await repeatSearch(false);
  await repeatSearch(true);
  await privateTyping();
  for (const stage of [false,true]) {await mergedResults(stage);await singOnline(stage);}
  await backgroundActions(false);
  await backgroundActions(true);
  await queueToggle();
  await failedSubmission();
  console.log('Finder: automatic provider priority, stale replies, local-only typing, unified results, Sing and background jobs OK');
})().catch(error=>{console.error(error);process.exitCode=1;});
