'use strict';
// Offline audio lifecycle: no browser, network, media or speakers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
class NodeStub {
  constructor(name) {
    this.tagName = name.toUpperCase(); this.children = []; this.events = {};
    this.classList = new Set(); this.classList.remove = this.classList.delete;
    this.played = 0; this.paused = 0;
  }
  addEventListener(event, handler) { this.events[event] = handler; }
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
  append(...items) { this.children.push(...items); }
  get lastElementChild() { return this.children.at(-1); }
  click() { return this.events.click(); }
  focus() { document.activeElement = this; }
  select() { this.selected = true; }
  remove() { document.body.children = document.body.children.filter(item => item !== this); }
  insertBefore(child) { this.children.unshift(child); }
  scrollIntoView() { this.scrolled = true; }
  getBoundingClientRect() { return {left:0, top:0, right:480, bottom:270, width:480, height:270}; }
  async play() { ++this.played; this.events.playing?.(); }
  pause() { ++this.paused; this.events.pause?.(); }
  load() { this.loaded = true; }
}
const query = new NodeStub('input'), trigger = new NodeStub('button');
trigger.isConnected = true;
const audios = [], requests = [];
const document = {
  body:new NodeStub('body'), activeElement:trigger, hidden:false,
  createElement(name) {
    assert.notEqual(name, 'iframe');
    const node = new NodeStub(name); if (name === 'audio') audios.push(node); return node;
  },
  createElementNS:(_, name) => new NodeStub(name),
  getElementById:name => name === 'query' && query,
  querySelector:() => null,
};
const window = new NodeStub('window');
const source = {url:'/listen/0123456789abcdef0123', statusUrl:'/api/listen/0123456789abcdef0123'};
let fetcher = async () => ({ok:true, json:async () => source});
const context = {window, document, AbortController, setTimeout, getComputedStyle:() => ({position:'fixed'}),
  fetch:async (url, opts) => { requests.push({url, opts}); return fetcher(url, opts); }};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/listen.js'), 'utf8'), context);
const api = window.NaBisListen;
const events = [];
const item = {videoId:'TEST0000001', artist:'Локальная проверка', title:'<script>untrusted</script>',
  onClose:() => events.push('close'), onSing:() => { assert(!api.active()); events.push('sing'); }};
(async () => {
  assert(!api.active()); assert.equal(audios.length, 0);
  for (const videoId of ['bad#id', 'TEST0000001?', 'ТEST0000001', 'TEST0000001\n', '../etc', []])
    assert.throws(() => api.open({videoId}));
  assert.equal(requests.length, 0);
  await api.open(item);
  const [head, media, copy] = document.body.children[0].children;
  const audio = audios.at(-1);
  assert.equal(document.activeElement, head.lastElementChild);
  assert.equal(copy.children[0].textContent, item.title);
  assert.equal(copy.children.at(-1).href, 'https://music.youtube.com/watch?v=TEST0000001');
  assert.equal(requests[0].url, '/api/listen');
  assert.equal(requests[0].opts.method, 'POST');
  assert.equal(JSON.parse(requests[0].opts.body).videoId, item.videoId);
  assert.equal(audio.src, source.url); assert.equal(audio.played, 1); assert(audio.controls);
  assert(media.classList.has('is-playing'));
  const [sing, search] = copy.children[2].children;
  search.click(); assert(query.selected && query.scrolled && api.active());
  sing.click(); sing.click(); api.close();
  assert.deepEqual(events, ['close', 'sing']);
  assert.equal(audio.paused, 1); assert(!audio.src); assert(audio.loaded);
  assert(requests[0].opts.signal.aborted);
  let release;
  fetcher = () => new Promise(resolve => { release = resolve; });
  const old = api.open(item), staleAudio = audios.at(-1);
  fetcher = async () => ({ok:true, json:async () => source});
  await api.open({...item, videoId:'TEST0000002', onSing:null});
  release({ok:true, json:async () => source}); await old;
  assert.equal(staleAudio.played, 0); assert.equal(staleAudio.paused, 1);
  assert.equal(document.body.children.length, 1);
  const esc = {key:'Escape', target:query, preventDefault() { this.defaultPrevented = true; }};
  window.events.keydown(esc); assert(api.active());
  window.events.keydown({...esc, target:document.body}); assert(!api.active());
  fetcher = async () => ({ok:false, json:async () => ({error:'YouTube Music требует входа.'})});
  await api.open(item);
  assert.equal(audios.at(-1).played, 0);
  assert.match(document.body.children[0].children[1].children[2].textContent, /требует входа/);
  api.close();
  fetcher = async () => ({ok:true, json:async () => ({...source, url:'https://example.com/audio'})});
  await api.open(item); assert.equal(audios.at(-1).played, 0); api.close();
  fetcher = async () => ({ok:true, json:async () => source});
  await api.open(item);
  fetcher = async () => ({ok:true, json:async () => ({error:'Соединение прервалось.'})});
  await audios.at(-1).events.error();
  assert.match(document.body.children[0].children[1].children[2].textContent, /Соединение прервалось/);
  window.events.pagehide(); assert(!api.active());
  console.log('Native Music audio: source, controls, cancellation, errors and karaoke handoff OK (offline)');
})().catch(error => { console.error(error); process.exitCode = 1; });
