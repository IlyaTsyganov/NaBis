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
