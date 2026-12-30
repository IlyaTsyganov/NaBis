'use strict';
// Exercise the real Sidebar library with fresh DOMs and serialized preferences.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../web/motion/desk.js'), 'utf8');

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

function sidebar(storage, tracks) {
  const elements = {};
  const $ = id => elements[id] ||= new Element();
  for (const id of ['library', 'queue']) $(id).parentElement = new Element();
  $('body').dataset.sidebar = '';
  const ctx = {
    $, document: {body:$('body'), documentElement:new Element()},
    window: {scrollTo() {}, NaBisSidebar:{open:()=>false, playing:()=>false, inSettings:()=>false}},
    icons:{}, icon:()=>'', empty:()=>'', round:()=>'', keepButton:()=>'', name:s=>s.title,
    esc:v=>String(v).replaceAll('"','&quot;'), time:String, tr:String, i18n:{lang:'ru'},
    main:$('main'), audio:$('sound'), matchMedia:()=>new Element(),
    changeSearchTitle() {}, live:false, render:()=>ctx.window.NaBisDesk.sync(),
    byId:Object.fromEntries(tracks.map(track=>[track.id,track])), data:{tracks,queue:[]},
    pref:{
      get:(k,fallback)=>storage.has(k) ? JSON.parse(storage.get(k)) : fallback,
      set:(k,v)=>storage.set(k,JSON.stringify(v)),
    },
  };
  vm.runInNewContext(source,ctx);
  const desk=ctx.window.NaBisDesk;
  const rows=view=>{ desk.navigate(view); return desk.libraryRows(tracks); };
  return {
    rows,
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
