'use strict';
// Exercise the desktop library independent of search providers and real media.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
  constructor() {
    this.dataset = {};
    this.children = [];
    this.events = {};
  }
  addEventListener(event, callback) { this.events[event] = callback; }
  querySelector() { return new Element(); }
  querySelectorAll() { return []; }
  insertAdjacentHTML() {}
  setAttribute() {}
  append() {}
  before() {}
  focus() {}
  insertBefore() {}
}
const storage = new Map();
const track = {id:'old', artist:'А', title:'Б', duration:120};
function desktop() {
  const elements = {};
  const $ = id => elements[id] ||= new Element();
  for (const id of ['queue','library']) $(id).parentElement = new Element();
  const dark = new Element();
  const context = {
    $, window:{scrollTo() {}}, document:{body:new Element()}, matchMedia:q=>q.includes('color-scheme')?dark:new Element(),
    main:$('main'), audio:$('sound'), live:false, icons:{}, icon:()=>'', byId:{},
    data:{tracks:[],queue:[]}, render:()=>context.window.NaBisDesk.sync(),
    round:()=>'', empty:()=>'', time:String, name:s=>s.title, esc:String,
    pref:{get:(k,d)=>storage.get(k) ?? d, set:(k,v)=>storage.set(k,v)},
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/motion/desk.js'),'utf8'), context);
  return {
    api:context.window.NaBisDesk,
    theme:value=>$('themePicker').onclick({target:{closest:()=>({value})}}),
    system:matches=>{ dark.matches = matches; dark.events.change(); },
    palette:()=>context.document.body.dataset.theme,
    layout:()=>context.document.body.dataset.layout,
    view:view=>$('deskNav').events.click({target:{closest:()=>({dataset:{view}})}}),
    heart:item=>context.main.events.click({target:{closest:()=>({
      hasAttribute:()=>false, dataset:{track:JSON.stringify(item)},
    })}}),
    play:item=>{context.song=item;context.audio.events.playing();},
    queries:()=>$('historyTabs').onclick({target:{dataset:{tab:'queries'}}}),
  };
}

const desk = desktop();
assert.equal(desk.layout(),'gallery');
assert.doesNotMatch(desk.api.libraryRows([track]), /<table/);
const artwork = {...track, cover:'a'.repeat(20)};
assert.match(desk.api.libraryRows([artwork]), /src="\/covers\/a{20}"/);
assert.match(desk.api.tiles({...track, cover:'b'.repeat(32)}), /src="\/covers\/b{32}"/);
assert.doesNotMatch(desk.api.tiles(track), /<img/);
assert.doesNotMatch(desk.api.tiles({...track,cover:'https:\/\/example.org\/image'}), /<img/);
assert.equal(desk.api.image({cover:'a'.repeat(20)+'" onclick="x'}), '');
desk.api.setPresentation('table');
assert.match(desk.api.libraryRows([track]), /<table/);
assert.match(desk.api.libraryRows([artwork]), /src="\/covers\/a{20}"/);
assert.equal(desk.palette(),'light');
desk.system(true);
assert.equal(desk.palette(),'dark');
desk.theme('light');
desk.system(false);
desk.system(true);
assert.equal(desk.palette(),'light');
desk.theme('system');
assert.equal(desk.palette(),'dark');
desk.theme('dark');
desk.heart(track);
desk.api.searched('Сцена');
desk.api.searched('сцена');
desk.play(track);
desk.play(track); // Buffering or resuming the same playback.
assert.equal(storage.get('played').length,1);
assert.equal(storage.get('queries').length,1);
assert.equal(storage.get('presentation'),'table');

const again = desktop();
assert.equal(again.palette(),'dark');
again.theme('system');
assert.equal(again.palette(),'light');
again.view('favorites');
assert.match(again.api.libraryRows([]), /<table/);
assert.match(again.api.libraryRows([]),/data-again="А — Б"/);
const copy = {...track, id:'new'};
assert.match(again.api.libraryRows([copy]),/data-act="play" data-id="new"/);
assert.match(again.api.favoriteButton(copy),/aria-pressed="true"/);
again.heart(copy);
assert.equal(again.api.libraryRows([copy]),'');
again.view('history');
assert.match(again.api.libraryRows([]),/data-again="А — Б"/);
again.queries();
assert.doesNotMatch(again.api.libraryRows([]), /<table/);
assert.match(again.api.libraryRows([]),/data-again="сцена"/);
console.log('Desktop views, recent searches, favorites and missing recordings OK');
