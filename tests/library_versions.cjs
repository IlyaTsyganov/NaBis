'use strict';
// Exercise the real Sidebar library with fresh DOMs and serialized preferences.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../web/motion/desk.js'), 'utf8');
const library = fs.readFileSync(require.resolve('../web/motion/library.js'), 'utf8');

class Element {
  dataset = {};
  children = [];
  events = {};
  addEventListener(name, fn) { this.events[name] = fn; }
  querySelector() { return new Element(); }
  querySelectorAll() { return []; }
  insertAdjacentHTML() {}
  setAttribute(name, val) { this[name] = val; }
  append() {}
  focus() {}
}

function sidebar(storage, tracks, guest=false) {
  const elements = {};
  const $ = id => elements[id] ||= new Element();
  for (const id of ['library', 'queue']) $(id).parentElement = new Element();
  $('body').dataset.sidebar = '';
  if (guest) {
    $('body').dataset.lan = '';
    $('body').classList = {toggle() {}};
  }
  const ctx = {
    $, document: {body:$('body'), documentElement:new Element(),
      querySelector:query=>query==='meta[name="theme-color"]' ? $('themeColor') : null},
    getComputedStyle:node=>({getPropertyValue:key=>key==='--paper' ?
      (node.dataset.theme==='dark'?' #111115 ':' #f9f6f0 '):''}),
    window: {scrollTo() {}, NaBisSidebar:{open:()=>false, playing:()=>false, inSettings:()=>false}},
    icons:{}, icon:()=>'', empty:()=>'', round:()=>'', keepButton:()=>'', name:s=>s.title,
    esc:v=>String(v).replaceAll('"','&quot;'), time:String, tr:String, i18n:{lang:'ru'},
    main:$('main'), audio:$('sound'), matchMedia:()=>new Element(), display:false, song:null,
    changeSearchTitle() {}, live:false, render:()=>ctx.window.NaBisDesk.sync(),
    byId:Object.fromEntries(tracks.map(track=>[track.id,track])), data:{tracks,queue:[]},
    pref:{
      get:(k,fallback)=>storage.has(k) ? JSON.parse(storage.get(k)) : fallback,
      set:(k,v)=>storage.set(k,JSON.stringify(v)),
    },
  };
  vm.runInNewContext(source,ctx);
  const desk=ctx.window.NaBisDesk;
  if (guest) assert.equal($('themeColor').content,$('body').dataset.theme==='dark'?'#111115':'#f9f6f0');
  const rows=view=>{ desk.navigate(view); return desk.libraryRows(tracks); };
  return {
    rows, desk,
    poll(tv) {
      ctx.live=true;
      ctx.data.tv=tv;
      const body=desk.libraryRows(tracks);
      desk.sync();
      return body;
    },
    failCover() {
      const parentElement={};
      const target={classList:{contains:name=>name==='albumCover'},parentElement,dataset:{fallback:'vinyl'},
        remove(){this.parentElement=null;}};
      $('body').events.error({target});
      assert.equal(target.parentElement,null);
      return parentElement.innerHTML;
    },
    count:()=>Number($('size').textContent),
    refresh(next) {
      ctx.data.tracks=tracks=next;
      ctx.byId=Object.fromEntries(next.map(track=>[track.id,track]));
      desk.sync();
    },
    menu(id) {
      const popup=$('songActions');
      if (!ctx.window.NaBisLibrary) {
        Object.assign(popup,{style:{},firstElementChild:new Element(),showPopover(){},hidePopover(){}});
        Object.assign(ctx.document,{addEventListener(){},createElement:()=>popup});
        ctx.window.addEventListener=()=>{};
        ctx.window.NaBisSidebar.current=()=>false;
        Object.assign(ctx,{click(){},guard:f=>f,innerWidth:1000,innerHeight:800,clamp:n=>n});
        vm.runInNewContext(library,ctx);
      }
      const trigger={getBoundingClientRect:()=>({right:100,bottom:100})};
      ctx.window.NaBisLibrary.menu(id,trigger,{type:'click'});
      const choice=popup.innerHTML.match(/data-choice="(\d+)">(?:В избранное|Убрать из избранного)<\/button>/);
      assert(choice);
      return ()=>popup.onclick({target:{closest:()=>({dataset:{choice:choice[1]}})}});
    },
    ids:view=>Array.from(rows(view).matchAll(/data-act="play" data-id="([^"]+)"/g),m=>m[1]),
    favorite:track=>desk.favoriteButton(track).includes('aria-pressed="true"'),
    heart(track) {
      // Only fields serialized onto the actual button survive the click.
      const payload=desk.favoriteButton(track).match(/data-track="([^"]+)"/)[1].replaceAll('&quot;','"');
      const button={dataset:{track:payload},hasAttribute:()=>false};
      ctx.main.events.click({target:{closest:()=>button}});
    },
    play(track) { ctx.song=track; ctx.audio.events.playing(); },
  };
}

const common={artist:'Группа',title:'Песня',duration:180};
const studio={...common,id:'studio',music_id:'recording01'};
const live={...common,id:'live',music_id:'recording02'};
const otherMix={...studio,id:'otherMix'};
// Only show the fallback when the album image is missing or fails. The
// controller starts with a compact list but remembers an explicit view.
{
  const storage=new Map(), cover={...studio,cover:'a'.repeat(20)};
  const page=sidebar(storage,[cover,live],true), desk=page.desk;
  const idle={screen:'room',playback:null,id:''};
  assert.match(page.poll(idle),/<table/);
  assert.equal(desk.view,'mine');
  assert.match(desk.remoteArt(cover),/src="\/covers\/a{20}"/);
  assert.doesNotMatch(desk.remoteArt(cover),/remoteVinyl/);
  assert.doesNotMatch(desk.remoteArt(live),/<img/);
  assert.match(desk.remoteArt(live),/remoteVinyl/);
  assert.match(page.failCover(),/remoteVinyl/);
  assert(!storage.has('presentation'));
  desk.navigate('search');
  desk.setPresentation('grid');
  page.poll(null);
  assert.doesNotMatch(page.poll(idle),/<table/);
  assert.equal(desk.view,'search');
  assert.doesNotMatch(sidebar(storage,[live],true).poll(idle),/<table/);
  // Joining a room, a failed load or a different screen is not a play.
  const playing={...idle,id:'live',playback:1,playing:true};
  page.poll(playing);
  assert(!storage.has('played'));
  desk.sentToScreen('studio');
  page.poll({...playing,id:'studio',playback:2,loading:true});
  assert(!storage.has('played'));
  page.poll({...playing,id:'studio',playback:2});
  assert.deepEqual(page.ids('history'),['studio']);
  desk.sentToScreen('live');
  page.poll({...playing,screen:'another'});
  page.poll(playing);
  assert.deepEqual(page.ids('history'),['studio']);
}
// Two separate provider bookmarks may be satisfied by one prepared track.
// Retain the source bookmarks on disk until the user actually removes them.
for (const reverse of [false,true]) {
  const storage=new Map();
  const music={...common,id:'release',service:'yt',videoId:studio.music_id};
  const video={...common,id:'video',service:'youtube',videoId:'clip01'};
  const prepared={...studio,youtube_id:video.videoId};
  const page=sidebar(storage,[]);
  for (const hit of reverse?[video,music]:[music,video]) page.heart(hit);
  assert.equal((page.rows('favorites').match(/class="row track"/g)||[]).length,2);
  assert.equal(page.count(),2);
  page.refresh([prepared]);
  assert.deepEqual(page.ids('favorites'),[prepared.id]);
  assert.equal(page.count(),1);
  assert(page.favorite(prepared));
  assert(page.favorite(music));
  assert(page.favorite(video));
  assert.deepEqual(sidebar(storage,[prepared]).ids('favorites'),[prepared.id]);
  page.refresh([]);
  assert.equal(page.count(),2,'removing a file must not lose either original source');
  // A new mix can claim the studio source while the video stays separate.
  page.refresh([otherMix,prepared]);
  assert.deepEqual(page.ids('favorites'),reverse?[otherMix.id,prepared.id]:[prepared.id,otherMix.id]);
  assert.equal(page.count(),2);
  page.refresh([prepared,otherMix]);
  page.heart(otherMix);
  assert.deepEqual(page.ids('favorites'),[otherMix.id,prepared.id]);
  page.heart(prepared);
  assert.deepEqual(page.ids('favorites'),[otherMix.id]);
  assert.equal(page.count(),1);
  assert(!page.favorite(music));
  assert(!page.favorite(video));
  assert.deepEqual(JSON.parse(storage.get('favorites')).map(s=>s.id),[otherMix.id]);
}
// A card refresh must not invalidate an open menu or let it toggle a different
// recording. Use the current metadata even if the song itself was just saved.
{
  const storage=new Map();
  const page=sidebar(storage,[{...studio,temporary:true},live]);
  const add=page.menu(studio.id);
  page.refresh([live,studio]);
  add();
  assert.deepEqual(page.ids('favorites'),[studio.id]);
  assert.equal(JSON.parse(storage.get('favorites'))[0].ephemeral,false);
  const remove=page.menu(studio.id);
  page.refresh([studio,otherMix]);
  remove();
  assert.equal(page.rows('favorites'),'');
  const stale=page.menu(studio.id);
  page.refresh([otherMix]);
  stale();
  assert.equal(page.rows('favorites'),'');
}
{
  const storage=new Map();
  const page=sidebar(storage,[studio,live,otherMix]);
  page.heart(studio);
  assert(page.favorite(studio));
  assert(!page.favorite(live));
  assert(!page.favorite(otherMix),'separate mixes have their own favorites');
  page.heart(live);
  page.play(studio);
  page.play(live);
  page.play(live);
  page.play(otherMix);
  const reopened=sidebar(storage,[otherMix,live,studio]);
  assert.deepEqual(reopened.ids('history'),['otherMix','live','studio']);
  assert.deepEqual(reopened.ids('favorites'),['live','studio']);
  reopened.heart(live);
  assert.deepEqual(reopened.ids('favorites'),['studio']);
  reopened.play({...studio});
  assert.deepEqual(reopened.ids('history'),['studio','otherMix','live']);
}

// Result IDs are transient. Source identifiers must link one result to its
// prepared recording, without merging another source with the same title.
for (const [result,prepared] of [
  [{service:'yt',videoId:'recording01'}, {music_id:'recording01'}],
  [{service:'youtube',videoId:'recording01'}, {youtube_id:'recording01'}],
  [{service:'youtube',videoId:'recording01'}, {youtube_id:'clip01',youtube_audio_id:'recording01'}],
  [{service:'youtube',videoId:'clip01'}, {youtube_id:'clip01',music_id:'recording01'}],
  [{service:'yt',videoId:'recording01'}, {youtube_id:'clip01',music_id:'recording01'}],
  [{service:'sc',recording:'123'}, {recording:'123'}],
  [{externalUrl:'https://example.test/track/1'}, {external_url:'https://example.test/track/1'}],
]) {
  const storage=new Map();
  const hit={...common,id:'query1',...result};
  const repeat={...hit,id:'query2'};
  const saved={...common,id:'prepared',...prepared};
  sidebar(storage,[]).heart(hit);
  const before=sidebar(storage,[]);
  assert(before.favorite(repeat));
  assert.match(before.rows('favorites'),/data-again=/);
  const after=sidebar(storage,[live,saved]);
  assert.deepEqual(after.ids('favorites'),[saved.id]);
  assert(after.favorite(saved));
  assert(!after.favorite(live));
  after.heart(saved);
  assert(!after.favorite(repeat));
  after.heart(repeat);
  assert.deepEqual(sidebar(storage,[saved,live]).ids('favorites'),[saved.id]);
}

{
  const storage=new Map();
  const page=sidebar(storage,[]);
  const hit={...common,id:'music',service:'yt',videoId:'recording01'};
  page.heart(hit);
  assert(!page.favorite({...hit,id:'video',service:'youtube'}),'video and studio sources differ');
  page.heart({...hit,id:'fresh'});
  assert.equal(page.rows('favorites'),'');
}

// The favorite follows the selected video even when another version shares
// its backing. An identical ID on a different provider is not that video.
{
  const storage=new Map();
  const hit={...common,id:'online',service:'youtube',videoId:'clip01'};
  const prepared={...studio,youtube_id:'clip01'};
  const sibling={...otherMix,youtube_id:'clip02'};
  sidebar(storage,[]).heart(hit);
  const page=sidebar(storage,[sibling,prepared]);
  assert.deepEqual(page.ids('favorites'),[prepared.id]);
  assert(page.favorite(prepared));
  assert(!page.favorite(sibling));
  assert(!page.favorite({...hit,id:'another',service:'yt'}));
  page.heart(prepared);
  assert(!page.favorite(hit));
  assert.equal(page.rows('favorites'),'');
}

// Older versions only stored the recording ID plus display metadata. Never
// silently substitute an unrelated recording for a missing legacy ID.
{
  const old={...common,id:studio.id};
  const storage=new Map([
    ['favorites',JSON.stringify([old])],
    ['played',JSON.stringify([{...old,at:1}])],
  ]);
  const restored=sidebar(storage,[live,studio]);
  assert(restored.favorite(studio));
  assert(!restored.favorite(live));
  for(const view of ['history','favorites']) {
    assert.deepEqual(restored.ids(view),[studio.id]);
    const missing=sidebar(storage,[live]);
    assert.deepEqual(missing.ids(view),[]);
    assert.match(missing.rows(view),/data-again=/);
  }
}

// Removing a mix must never make two distinct rows point at its sibling.
{
  const storage=new Map();
  const page=sidebar(storage,[studio,otherMix]);
  for (const track of [studio,otherMix]) {
    page.heart(track);
    page.play(track);
  }
  const remaining=sidebar(storage,[otherMix]);
  assert.deepEqual(remaining.ids('history'),[otherMix.id]);
  assert.deepEqual(remaining.ids('favorites'),[otherMix.id]);
  remaining.heart(otherMix);
  assert(!remaining.favorite(otherMix),'one click clears the remaining favorite');
}
// A favorite can be found online after its temporary file has expired.
{
  const storage=new Map();
  const temp={...studio,temporary:true};
  sidebar(storage,[temp]).heart(temp);
  const reopened=sidebar(storage,[]);
  const hit={...common,id:'newHit',service:'yt',videoId:studio.music_id};
  assert(reopened.favorite(hit));
  assert(!reopened.favorite({...hit,videoId:live.music_id}));
  assert(!sidebar(storage,[otherMix]).favorite(otherMix));
  reopened.heart(hit);
  assert.equal(reopened.rows('favorites'),'');
}
console.log('Sidebar recording IDs, favorites, history, source matching and legacy records OK');
