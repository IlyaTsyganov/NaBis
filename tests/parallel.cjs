// Test the real renderers against a small layout stub. No media or external services.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '../web', file), 'utf8');
class Element {
  constructor() {
    this.dataset = {};
    this.style = {setProperty(name, value) { this[name] = value; }};
    this.classes = new Set();
    this.classList = {
      add: s=>this.classes.add(s), remove: s=>this.classes.delete(s),
      toggle: (s, enabled)=>enabled ? this.classes.add(s) : this.classes.delete(s)
    };
    this.children = [];
  }
  get firstElementChild() {return this.children[0];}
  cloneNode() {return new Element();}
  removeAttribute() {}
  setAttribute() {}
  remove() {this.parentNode.children.pop();}
  append(child) {
    if (typeof child !== 'string') {
      child.parentNode = this;
      this.children.push(child);
    }
  }
  replaceChildren() {this.children=[];}
  getBoundingClientRect() {return {left:0, right:80, width:80};}
}
const ids = Object.fromEntries('current upcoming cue counter countText wordLine countArc songProgress'
  .split(' ').map(id=>[id,new Element()]));
for (const id of ['current','upcoming']) ids.cue.append(ids[id]);
for (const id of ['wordLine','songProgress']) ids[id].append(new Element());
const env = {window:{}, $:id=>ids[id], tr:x=>x, document:{
  getElementById:id=>ids[id], createElement:()=>new Element(), documentElement:new Element()
}, innerWidth:900, getComputedStyle:()=>({fontSize:'42px'}), lyricsShift:0, lineIndex:-1,
  clamp:(v,min,max)=>Math.max(min,Math.min(v,max)), spans:[], totalWidth:1,widths:[]};
const main = read('main.js');
vm.createContext(env);
vm.runInContext(main.slice(main.indexOf('function renderLyricRow('),main.indexOf('function syncClip(')),env);
vm.runInContext(read('desktop.js'), env);
const pairs = [[['你',1,2,'nǐ'],['好',2,3,'hǎo']],[['東',3,4,'tou'],['京',4,5,'kyou']]];
const song = {duration:6,lines:pairs.map(row=>row.map(w=>w.slice(0,3))),playback_lines:pairs};
function verifyPair(el, original, reading, rest) {
  assert.equal(el.className,'lyricPair');
  assert.equal(el.children.length,2);
  assert.deepEqual(el.children.map(s=>s.dataset.word),[original,reading]);
  assert.equal(el.style['--rest'],rest);
  assert.ok(el.children.every(s=>!('--rest' in s.style)));
}
for (const desktop of [true,false]) {
  if (!desktop) delete env.window.NaBisDesktop;
  env.song = song;
  env.lineIndex = -1;
  env.drawCue(1.25);
  assert.ok(ids.cue.classes.has('parallel'));
  verifyPair(ids.current.children[0], '你','nǐ','75%');
  assert.deepEqual(ids.upcoming.children[1].children.map(x=>x.textContent),['京','kyou']);
  env.drawCue(3.5);
  verifyPair((desktop?ids.upcoming:ids.current).children[0],'東','tou','50%');
  env.drawCue(1.75);
  verifyPair(ids.current.children[0],'你','nǐ','25%');
  verifyPair(ids.current.children[1],'好','hǎo','100%');
  env.song = {duration:6,lines:[[['Test',1,2]]]};
  env.lineIndex = -1;
  env.drawCue(1.5);
  assert.ok(!ids.cue.classes.has('parallel'));
  assert.equal(ids.current.children[0].dataset.word,'Test');
  assert.equal(ids.current.children[0].children.length,0);
}
const css=read('style.css');
assert.match(css, /\.lyricPair > span::after\s*\{[^}]*clip-path: inset\(0 var\(--rest,/);
assert.match(css, /#cue\.parallel \.lyricPair\s*\{[^}]*display: inline-grid/);
console.log('Paired lyrics use the same fill on desktop and second screens, seek and track switch OK');

// Syllable width and timing are independent. The four lines must freeze
// across a real rest and return to exactly the same state on a backward seek.
for (const desktop of [true, false]) {
  if (desktop) vm.runInContext(read('desktop.js'), env);
  else delete env.window.NaBisDesktop;
  const timed = [[['나무',1,3,'namu',[[1,1.3,1,2],[1.7,3,2,4]]]], pairs[1]];
  env.song = {duration:6, playback_lines:timed, lines:timed.map(row=>row.map(w=>w.slice(0,3)))};
  env.lineIndex = -1;
  for (const [t, rest] of [[1.45,50],[1.61,50],[2.35,25],[1.15,75],[.8,100]]) {
    env.drawCue(t);
    const word = ids.current.children[0];
    for (const part of word.children)
      assert.ok(Math.abs(parseFloat(part.style['--rest'])-rest)<.001);
  }
  const glyph = [['海',1,3,'umi',[[1,1.3,.5,1],[1.3,3,1,3]]]];
  env.song = {duration:6, playback_lines:[glyph,pairs[1]], lines:[[['海',1,3]]]};
  env.lineIndex=-1;
  env.drawCue(1.3);
  const [kanji, latin] = ids.current.children[0].children;
  assert.equal(kanji.style['--rest'],'50%');
  assert.ok(Math.abs(parseFloat(latin.style['--rest'])-100*2/3)<.001);
}
console.log('Unequal syllables, fractional kanji, rests and reverse seeks OK');

// A timed Latin word stays a single span. Only the paired scripts get a second row.
for (const desktop of [true,false]) {
  if (desktop) vm.runInContext(read('desktop.js'), env);
  else delete env.window.NaBisDesktop;
  const lines = [[['luna',1,3]], [['casa',3.3,4]]];
  const timed_lines = [[['luna',1,3,null,[[1,2.1,2],[2.4,3,4]]]],lines[1]];
  env.song = {duration:5, lines, timed_lines};
  env.lineIndex=-1;
  for (const [t, rest] of [[2.3,50],[2.7,25],[1.55,75],[.9,100]]) {
    env.drawCue(t);
    const word=ids.current.children[0];
    assert.equal(word.dataset.word,'luna');
    assert.equal(word.children.length,0);
    assert.ok(!ids.cue.classes.has('parallel'));
    assert.ok(Math.abs(parseFloat(word.style['--rest'])-rest)<.001);
  }
}
console.log('Single-line syllables, pauses and seeking OK');

// The compact desktop stage scrolls one whole row. It must not change the
// font, the slot, the active word or the fill when the drawer opens.
{
  let resize, glyphWidth=160;
  env.ResizeObserver=class {constructor(fn){resize=fn;} observe(){}};
  Object.defineProperties(Element.prototype,{
    offsetWidth:{get(){return glyphWidth;}},
    offsetLeft:{get(){return this.parentNode.children.indexOf(this)*(glyphWidth+5);}},
  });
  env.window.NaBisSidebar={};
  vm.runInContext(read('desktop.js'),env);
  ids.current.style.fontSize=ids.upcoming.style.fontSize='';
  ids.current.clientWidth=ids.upcoming.clientWidth=195;
  env.song=song;
  env.lineIndex=-1;
  env.drawCue(1.05);
  assert.equal(ids.current.scrollLeft,0);
  assert(ids.current.classes.has('moreRight'));
  env.drawCue(2.5);
  const second=ids.current.children[1];
  assert.equal(ids.current.scrollLeft,130);
  verifyPair(second,'好','hǎo','50%');
  resize([{target:ids.current,contentRect:{width:520}}]);
  env.drawCue(2.5);
  assert.equal(ids.current.scrollLeft,0);
  assert.equal(ids.current.style.fontSize,'');
  assert.equal(ids.current.children[1],second);
  verifyPair(second,'好','hǎo','50%');
  resize([{target:ids.current,contentRect:{width:195}}]);
  env.drawCue(2.5);
  assert.equal(ids.current.scrollLeft,130);
  env.drawCue(1.05);
  assert.equal(ids.current.scrollLeft,0);
  assert.equal(ids.upcoming.scrollLeft,0);
  // A phone rotation can change line height and glyph widths in one pass.
  glyphWidth=80;
  ids.current.clientHeight=56;
  resize([{target:ids.current,contentRect:{width:195}}]);
  env.drawCue(2.5);
  assert.equal(ids.current.scrollLeft,0);
  assert(!ids.current.classes.has('moreRight') && !ids.current.classes.has('moreLeft'));
  verifyPair(second,'好','hǎo','50%');
  glyphWidth=160;
}
console.log('Fixed-size lyrics, drawer resize, reading alignment and reverse seeks OK');

// In an open drawer the compositor can keep the mask in motion across
// delayed input events. It must still follow every measured glyph edge.
{
  env.window.NaBisSidebar.open=()=>true;
  env.audio={paired:true,paused:false};
  const timeline=env.document.timeline={currentTime:8000};
  Element.prototype.animate=function(frames, options){
    return {frames, options, cancel(){this.cancelled=true;}};
  };
  const phrase=[['海',1,3,'umi',[[1,1.3,.5,1],[1.7,3,1,3]]]];
  env.song={duration:6, playback_lines:[phrase,pairs[1]], lines:[[['海',1,3]]]};
  env.lineIndex=-1;
  env.drawCue(.9);
  const el=ids.current.children[0];
  const sweep=el._sweep;
  assert.equal(sweep.origin,8100);
  assert.equal(sweep.layers.length,2);
  for (const {part, mask, animations:[outer,inner]} of sweep.layers){
    assert.equal(outer.options.duration,2000);
    assert.equal(outer.startTime,inner.startTime);
    assert.equal(outer.startTime,8100);
    assert.equal(mask.firstElementChild.dataset.ink,part.dataset.word);
    assert.deepEqual(Array.from(outer.frames,f=>Math.round(f.offset*100)),[0,15,35,100]);
    assert.equal(outer.frames[1].transform,outer.frames[2].transform);
    const value=f=>parseFloat(f.transform.slice(11));
    assert(Math.abs(value(outer.frames[1])+(part.dataset.word==='海'?50:200/3))<1e-5);
    for(let i=0;i<4;i++)assert.equal(value(outer.frames[i])+value(inner.frames[i]),0);
  }
  timeline.currentTime=8550;
  env.drawCue(1.45);
  assert.equal(el._sweep,sweep);
  env.drawCue(2.4);
  assert.notEqual(el._sweep,sweep);
  assert(sweep.layers.every(layer=>layer.animations.every(a=>a.cancelled)));
  env.audio.paused=true;
  env.drawCue(2.4);
  assert.equal(el._sweep,null);
  assert(el.children.every(part=>!part.classes.has('movingInk') && !part.children.length));
  env.audio.paused=false;
  env.window.NaBisSidebar.open=()=>false;
  env.drawCue(1.15);
  assert.equal(el._sweep,null);
  env.window.NaBisSidebar.open=()=>true;
  Element.prototype.animate=()=>{throw Error('disabled')};
  env.drawCue(1.45);
  assert.equal(el._sweep,null);
  assert.equal(el.children[0].style['--rest'],'50%');
  assert(el.children.every(part=>!part.classes.has('movingInk') && !part.children.length));
}
console.log('Drawer masks, measured syllables, rests, audio resync, pause and fallback OK');

// Two independent parts still occupy the same two lyric slots, each with a reading.
for (const lan of [false,true]) {
  env.document.body={dataset:lan?{lan:''}:{}};
  delete env.window.NaBisDesktop;
  delete env.window.NaBisLyrics;
  vm.runInContext(read('desktop.js'),env);
  env.song={duration:14,lines:[],playback_lines:[
    [['春',1,2,'haru']],
    [['空',2,5,'sora']],
    [['海',5.2,6,'umi']],
    [['花',2.5,3.5,'hana']],
    [['風',4,5.5,'kaze']],
    [['星',6.1,7,'hoshi']]
  ], voice_sections:[[1,2,2]]};
  env.lineIndex=-1;
  for (const [t, upper, lower] of [[3,'花','空'],[4.9,'風','空'],[5.4,'風','海'],
                                  [6.2,'星',null],[3,'花','空']]) {
    env.drawCue(t);
    for(const [element,expected] of [[ids.current,upper],[ids.upcoming,lower]]){
      if(!expected) continue;
      const word=element.children[0];
      assert.equal(word.children[0].dataset.word,expected);
      assert.equal(word.children.length,2);
      assert(!element.classes.has('preview'));
      const value=parseFloat(word.style['--rest']);
      assert(value>0 && value<100);
    }
    assert(ids.cue.classes.has('parallel'));
  }
}
console.log('Overlapping vocals on desktop and LAN, four-line layout and reverse seeks OK');
