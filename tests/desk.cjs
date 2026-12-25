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
  const context = {
    $, window:{scrollTo() {}}, document:{body:new Element()}, matchMedia:()=>new Element(),
    main:$('main'), audio:$('sound'), live:false, icons:{}, icon:()=>'', byId:{},
    data:{tracks:[],queue:[]}, render:()=>context.window.NaBisDesk.sync(),
    round:()=>'', empty:()=>'', time:String, name:s=>s.title, esc:String,
    pref:{get:(k,d)=>storage.get(k) ?? d, set:(k,v)=>storage.set(k,v)},
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/motion/desk.js'),'utf8'), context);
  return {
    api:context.window.NaBisDesk,
    view:view=>$('deskNav').events.click({target:{closest:()=>({dataset:{view}})}}),
    heart:item=>context.main.events.click({target:{closest:()=>({
      hasAttribute:()=>false, dataset:{track:JSON.stringify(item)},
    })}}),
    play:item=>{context.song=item;context.audio.events.playing();},
    queries:()=>$('historyTabs').onclick({target:{dataset:{tab:'queries'}}}),
  };
}

const desk = desktop();
desk.api.setLayout('mixer');
desk.heart(track);
desk.api.searched('Сцена');
desk.api.searched('сцена');
desk.play(track);
desk.play(track); // Buffering or resuming the same playback.
assert.equal(storage.get('played').length,1);
assert.equal(storage.get('queries').length,1);
assert.equal(storage.get('layout'),'mixer');

const again = desktop();
again.view('favorites');
assert.match(again.api.libraryRows([]),/data-again="А — Б"/);
const copy = {...track, id:'new'};
assert.match(again.api.libraryRows([copy]),/data-act="play" data-id="new"/);
assert.match(again.api.favoriteButton(copy),/aria-pressed="true"/);
again.heart(copy);
assert.equal(again.api.libraryRows([copy]),'');
again.view('history');
assert.match(again.api.libraryRows([]),/data-again="А — Б"/);
again.queries();
assert.match(again.api.libraryRows([]),/data-again="сцена"/);
console.log('Desktop views, recent searches, favorites and missing recordings OK');
