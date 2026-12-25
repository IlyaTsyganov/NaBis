'use strict';
// No browser, network or audio. A DOM stub records the iframe target as text.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class NodeStub {
  constructor(name) {
    this.tagName = name.toUpperCase();
    this.children = [];
    this.classList = new Set();
    this.classList.remove = this.classList.delete;
    this.events = {};
  }
  addEventListener(event, handler) { this.events[event] = handler; }
  setAttribute(name, value) { this[name] = value; }
  append(...items) { this.children.push(...items); }
  get lastElementChild() { return this.children.at(-1); }
  click() { this.events.click(); }
  focus() { document.activeElement = this; }
  select() { this.selected = true; }
  remove() { document.body.children = document.body.children.filter(item => item !== this); }
  insertBefore(child) { this.children.unshift(child); }
  scrollIntoView() { this.scrolled = true; }
  getBoundingClientRect() { return {left:0, top:0, right:480, bottom:270, width:480, height:270}; }
}

const query = new NodeStub('input');
const trigger = new NodeStub('button');
trigger.isConnected = true;
let frames = 0;
const document = {
  body: new NodeStub('body'), activeElement: trigger, hidden: false,
  createElement: name => {
    if (name === 'iframe') ++frames;
    return new NodeStub(name);
  },
  createElementNS: (_, name) => new NodeStub(name),
  getElementById: name => name === 'query' && query,
  querySelector: () => null,
};
const window = new NodeStub('window');
const context = {window, document, innerWidth: 1300, innerHeight: 830,
  getComputedStyle: () => ({position: 'fixed'})};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/listen.js'), 'utf8'), context);
const api = window.NaBisListen;
assert.equal(api.active(), false);
assert.equal(frames, 0);
for (const videoId of ['bad#id', 'TEST0000001?', 'ТEST0000001', 'TEST0000001\n', '../etc', []])
  assert.throws(() => api.open({videoId}));
assert.equal(frames, 0);
const events = [];
const item = {
  videoId: 'TEST0000001', artist: 'Локальная проверка', title: '<script>untrusted</script>',
  onClose: () => events.push('close'),
  onSing: () => { assert.equal(api.active(), false); events.push('sing'); },
};
api.open(item);
assert(api.active());
const [head, frame, copy] = document.body.children[0].children;
assert.equal(document.activeElement, head.lastElementChild);
assert.equal(copy.children[0].textContent, item.title);
assert.equal(frame.src, 'https://www.youtube-nocookie.com/embed/TEST0000001?playsinline=1&controls=1&autoplay=1');
assert.equal(frame.referrerPolicy, 'strict-origin-when-cross-origin');
assert.equal(copy.children.at(-1).href, 'https://www.youtube.com/watch?v=TEST0000001');
const [sing, search] = copy.children[2].children;
search.click();
assert(query.selected && query.scrolled && api.active());
sing.click();
sing.click();
api.close();
assert.deepEqual(events, ['close', 'sing']);
assert.equal(document.body.children.length, 0);
assert(!document.body.classList.has('listen-open'));
trigger.focus();
document.hidden = true;
api.open(item);
api.open({...item, videoId:'TEST0000002', onSing:null});
assert.equal(document.body.children.length, 1);
const [, second, meta] = document.body.children[0].children;
assert.match(second.src, /TEST0000002\?.*autoplay=0$/);
assert.equal(meta.children[2].children.length, 1);
const esc = {key:'Escape', target: query, preventDefault() { this.defaultPrevented = true; }};
window.events.keydown(esc);
assert(api.active());
window.events.keydown({...esc, target: document.body});
assert(!api.active());
assert.deepEqual(events, ['close', 'sing', 'close', 'close']);
api.open(item);
window.events.pagehide();
assert(!api.active());
console.log('YouTube preview lifecycle and handoff OK (mock DOM, offline)');
