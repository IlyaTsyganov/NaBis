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
  $('source').value='yt';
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
  $('picker').append($('source'));
  $('search').querySelector('.tools').append($('upload'));
  const tracks = [
    {id:'kept', artist:'Nena', title:'99 Luftballons'},
    {id:'live', artist:'Nena', title:'99 Luftballons · Live', temporary:true},
    {id:'other',artist:'IU',title:'Good Day'},
  ];
  const data = {tracks, jobs:[], queue:[]};
  const byId = Object.fromEntries(tracks.map(s=>[s.id,s]));
  const services = {yt:'YouTube Music', youtube:'YouTube', sc:'SoundCloud', auto:'Все источники'};
  const forbidden = () => assert.fail('A background preparation took over the stage');
  const scope = {
    $, data, byId, main:$('main'), icons:{}, flags:{services}, options:{queue:false}, live:true,
    document:{createElement}, i18n:{onChange(){},message:String}, IntersectionObserver,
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
      NaBisSidebar:{open:()=>onStage,playing:()=>onStage,inSettings:()=>false,
        current:r=>onStage && r.id===tracks[2].id},
      NaBisLibrary:{markCurrent(){}}, Encore:{begin:forbidden,close:forbidden},
    },
    song:onStage?tracks[2]:null, audio:{paused:false,currentTime:84,pause:forbidden,play:forbidden},
    choose:forbidden, stopSong:forbidden, openPreparation:forbidden, enterPlayer:forbidden,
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
  function select(source) {
    $('source').value=source;
    $('source').onchange();
  }
  function type(query) {
    $('query').value=query;
    $('query').events.input();
    for (const fn of timers) {timers.delete(fn);fn();}
  }
  function action(act,id) {
    const buttons=$('onlineHits').innerHTML.match(/<button\b[^>]*>/g)||[];
    const button=buttons.find(b=>b.includes('data-act="'+act+'"')&&b.includes('data-id="'+id+'"'));
    assert(button && !button.includes('disabled'), 'Expected an enabled '+act+' button for '+id);
    return ui.action({dataset:{act,id}});
  }
  return {$,data,byId,scope,ui,submit,select,type,action,calls,path:p=>calls.filter(c=>c.path===p),
    flush,frames,tail:()=>observed,approach:node=>signal(node)};
}

const settle=()=>new Promise(resolve=>setImmediate(resolve));
const remote=(id,service='yt')=>({id,service,title:id,artist:'Nena',source:service,videoId:id});

async function independentGroups() {
  const {$,submit,select,path,byId}=page();
  submit('Nena');
  const local=path('library-search')[0], first=path('search')[0];
  assert.equal(first.body.service,'yt');
  // Change the provider before either response. The original local request
  // must still contribute a lyric match that cannot be found by title.
  select('sc');
  assert.equal(path('library-search').length,1);
  const second=path('search')[1];
  assert.equal(second.body.service,'sc');
  local.resolve([byId.kept,byId.live,{...byId.other,why:'words'}]);
  await settle();
  assert.equal($('savedGroup').hidden,false);
  assert.equal($('tempGroup').hidden,false);
  assert.match($('savedHits').innerHTML,/99 Luftballons/);
  assert.match($('savedHits').innerHTML,/Good Day/);
  assert.doesNotMatch($('savedHits').innerHTML,/Live/);
  assert.match($('tempHits').innerHTML,/Live/);
  const writes=()=>[$('savedHits').writes,$('tempHits').writes];
  const before=writes();
  second.resolve([remote('Remix','sc')]);
  await settle();
  first.resolve([remote('Original')]);
  await settle();
  assert.match($('onlineHits').innerHTML,/Remix/);
  assert.doesNotMatch($('onlineHits').innerHTML,/Original/);
  select('yt');
  assert.match($('onlineHits').innerHTML,/Original/);
  assert.doesNotMatch($('onlineHits').innerHTML,/Remix/);
  select('auto');
  assert.equal(path('search').length,3,'Only the missing provider should be requested');
  path('search')[2].reject(new Error('offline'));
  await settle();
  assert.match($('onlineHits').innerHTML,/Original/);
  assert.match($('onlineHits').innerHTML,/Remix/);
  assert.equal(path('library-search').length,1);
  assert.deepEqual(writes(),before,'Switching providers should not replace focused local rows');
}

async function supersededSearch() {
  const {$,submit,path,byId}=page();
  submit('Nena');
  submit('IU');
  const [oldLocal,local]=path('library-search'), [oldRemote,current]=path('search');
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

async function privateTyping() {
  const {type,submit,select,path,$,byId}=page({hints:false});
  type('Nena');
  path('library-search')[0].resolve([byId.kept]);
  await settle();
  assert.match($('savedHits').innerHTML,/Luftballons/);
  select('sc');
  assert.equal(path('search').length,0);
  submit('Nena');
  assert.equal(path('search').length,1);
  assert.equal(path('search')[0].body.service,'sc');
  path('search')[0].resolve([]);
  await settle();
}

async function backgroundActions(paused) {
  const {$,submit,action,data,byId,scope,path,ui,flush}=page({onStage:true});
  scope.audio.paused=paused;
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

async function failedSubmission() {
  const {$,submit,action,path,scope,flush}=page({onStage:true});
  scope.window.NaBisLibrary.failure=job=>job.msg;
  submit('Nena');
  path('library-search')[0].resolve([]);
  path('search')[0].resolve([remote('First')]);
  await settle();
  flush();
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
  assert.equal(path('search').length,2,'request fresh results even for the same query');
  assert.equal(scope.audio.currentTime,84);
  assert.equal(scope.audio.paused,false);
}

async function progressiveList() {
  const {$,submit,path,select,tail,approach,flush,frames,ui}=page({onStage:true});
  const list=$('onlineHits');
  select('auto');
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

(async()=>{
  await progressiveList();
  await independentGroups();
  await supersededSearch();
  await privateTyping();
  await backgroundActions(false);
  await backgroundActions(true);
  await failedSubmission();
  console.log('Finder: independent sources, stale replies, local-only typing and background jobs OK');
})().catch(error=>{console.error(error);process.exitCode=1;});
