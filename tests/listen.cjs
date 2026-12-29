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
    this.style = {setProperty(key, value) { this[key] = value; }};
    this.currentTime = 0; this.readyState = 0; this.volume = 1;
  }
  addEventListener(event, handler) { this.events[event] = handler; }
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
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
    assert.notEqual(name, 'iframe'); assert.notEqual(name, 'video');
    const node = new NodeStub(name); if (name === 'audio') audios.push(node); return node;
  },
  createElementNS:(_, name) => new NodeStub(name),
  getElementById:name => name === 'query' && query,
  querySelector:() => null,
};
const window = new NodeStub('window');
const source = {url:'/listen/0123456789abcdef0123', statusUrl:'/api/listen/0123456789abcdef0123'};
let fetcher = async () => ({ok:true, json:async () => source});
let timerId = 0;
const scheduled = new Map();
const context = {tr:s=>s, i18n:{message:s=>s}, window, document, AbortController,
  setTimeout(fn, ms) { scheduled.set(++timerId, {fn, ms}); return timerId; },
  clearTimeout(id) { scheduled.delete(id); },
  getComputedStyle:() => ({position:'fixed'}),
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
  assert.equal(audio.src, source.url); assert.equal(audio.played, 1); assert.equal(audio.controls,false);
  assert(media.classList.has('is-playing'));
  const [sing, search] = copy.children[2].children;
  search.click(); assert(query.selected && query.scrolled && api.active());
  sing.click(); sing.click(); api.close();
  assert.deepEqual(events, ['close', 'sing']);
  assert.equal(audio.paused, 1); assert(!audio.src); assert(audio.loaded);
  assert(requests[0].opts.signal.aborted);
  for (const [catalogSeconds, trackSeconds, duration, native, expected, text] of [
    [200, 200, 200.053, 400, 200, '3:20'],
    [201, 201, 200.97, 400, 201, '3:21'],
    [400, 400, 399.98, 400, 400, '6:40'],
    [undefined, undefined, 200, 400, 200, '3:20'],
    [200, 200, 400, 400, 200, '3:20'],
    [400, 200, 200, 200, 200, '3:20'],
    [0, 0, 0, 269, 269, '4:29'],
    [0, 0, 0, Infinity, 0, '–:––'],
  ]) {
    const before = requests.length;
    fetcher = async () => ({ok:true, json:async () => ({...source, duration, trackSeconds})});
    await api.open({...item,catalogSeconds});
    const a = audios.at(-1);
    const bar = document.body.children[0].children[1].children[1];
    const [el, toggle, now, seek, total, mute, volume] = bar.children;
    assert.equal(el, a); assert(!bar.hidden);
    a.readyState = 1; a.duration = native;
    a.events.loadedmetadata(); a.events.durationchange(); a.events.canplay();
    assert.equal(total.textContent, text);
    assert.equal(seek.disabled, !expected);
    const notices = requests.slice(before).filter(r=>r.url.endsWith('/duration'));
    assert(notices.length <= 1);
    if (native === 400 && expected === 200) {
      assert.equal(notices.length,1);
      assert.deepEqual(JSON.parse(notices[0].opts.body), {catalog:catalogSeconds || 0,native:400,shown:200});
    }
    if (catalogSeconds === 400 && native === 400) assert.equal(notices.length,0);
    if (expected) {
      assert.equal(seek.max,expected);
      a.currentTime = 62; a.events.timeupdate();
      assert.equal(now.textContent,'1:02');
      seek.value=expected/2; seek.events.input();
      assert.equal(a.currentTime,expected/2);
      assert.equal(seek.style['--ratio'],'50%');
      toggle.click(); assert.equal(a.paused,1);
      toggle.click(); assert.equal(a.played,2);
      volume.value = '0.45'; volume.events.input();
      assert.equal(a.volume,0.45); mute.click(); assert(a.muted);
      a.ended = true; a.events.ended(); assert.equal(now.textContent, text);
      toggle.click(); assert.equal(a.currentTime,0);
    }
    api.close();
  }
  console.log('Preview duration, 3:20 vs 6:40, real long tracks, seek, replay, volume and logging OK');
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
  const loginLog = 'NaBis 1.6.0 | macOS arm64 | stage=source | reason=LOGIN_REQUIRED';
  fetcher = async () => ({ok:false, json:async () => ({error:'YouTube Music требует входа.', diagnostic:loginLog, loginRequired:true})});
  await api.open({...item,onFile:()=>{}});
  assert.equal(audios.at(-1).played, 0);
  const denied = document.body.children[0].children;
  assert(denied[1].children[1].hidden);
  assert(denied[2].children[2].children[0].hidden);
  assert(!denied[2].children[2].children.at(-1).hidden);
  assert.match(denied[2].children.at(-1).children[0].textContent, /браузере/);
  assert.match(document.body.children[0].children[1].children[2].textContent, /требует входа/);
  const [unavailable, view] = document.body.children[0].children[1].children.at(-1).children;
  await unavailable.click();
  assert(view.open && view.children[1].readOnly && view.children[1].selected);
  assert.equal(view.children[1].value,loginLog);
  api.close();
  const visits = [];
  window.NaBisMusicSite = {signIn:()=>visits.push('login'), open:id=>visits.push(id)};
  await api.open({...item,onFile:()=>{}});
  const macCopy = document.body.children[0].children[2];
  const login = macCopy.children[2].children.at(-1);
  assert.equal(login.textContent, 'Войти в YouTube');
  assert.deepEqual(visits, []);
  login.click();
  assert(api.active());
  const link = macCopy.children.at(-1);
  link.events.click({preventDefault:()=>visits.push('internal')});
  assert(!api.active());
  login.click();
  assert.deepEqual(visits, ['login','internal',item.videoId]);
  delete window.NaBisMusicSite;
  await api.open({...item, saved:true, onFile:()=>{}});
  assert(!document.body.children[0].children[2].children[2].children[0].hidden);
  api.close();
  fetcher = async () => ({ok:true, json:async () => ({...source, url:'https://example.com/audio'})});
  await api.open(item); assert.equal(audios.at(-1).played, 0); api.close();
  fetcher = async () => ({ok:true, json:async () => source});
  await api.open(item);
  fetcher = async () => ({ok:true, json:async () => ({error:'Соединение прервалось.'})});
  await audios.at(-1).events.error();
  assert.match(document.body.children[0].children[1].children[2].textContent, /Соединение прервалось/);
  window.events.pagehide(); assert(!api.active());
  // The byte source can reject the next range after the initial response.
  // WebKit can leave the element at "waiting" with no media error event.
  const recovered = [];
  const blocked = 'Получение AAC, байты 1048576–2097151. HTTP 403';
  const rangeLog = 'NaBis 1.6.0 | macOS arm64 | stage=delivery | reason=HTTP_403';
  let copied;
  context.navigator = {clipboard:{writeText:async line=>{copied=line;}}};
  let status = '';
  fetcher = async url => ({ok:true, json:async () => url === '/api/listen' ? source : {error:status, diagnostic:rangeLog}});
  await api.open({...item, onFile:track => recovered.push(track)});
  const stalled = audios.at(-1), [ , dock, meta] = document.body.children[0].children;
  const file = meta.children[2].children.at(-1);
  assert(file.hidden);
  await stalled.events.waiting();
  assert.equal(dock.children[2].textContent,'Буферизация…');
  assert.equal(requests.at(-1).url, source.statusUrl);
  const pending = requests.length;
  await stalled.events.waiting();
  assert.equal(requests.length, pending, 'only one status watch per stall');
  status = blocked;
  await [...scheduled.values()].find(x=>x.ms===1000).fn();
  assert.equal(dock.children[2].textContent, blocked);
  const copyLog = dock.children.at(-1).children[0];
  assert.equal(copied,undefined);
  await copyLog.click();
  assert.equal(copied,rangeLog);
  assert.equal(copyLog.textContent,'Лог скопирован');
  assert.equal(stalled.src, undefined);
  assert.equal(scheduled.size,0);
  assert(!file.hidden);
  stalled.events.pause();stalled.events.waiting();
  assert.equal(dock.children[2].textContent, blocked);
  file.click();
  assert.equal(recovered[0].title,item.title);assert.equal(recovered[0].artist,item.artist);
  assert(!api.active());
  status = '';
  await api.open(item);
  const interrupted = audios.at(-1);
  const label = document.body.children[0].children[1].children[2];
  await interrupted.events.waiting();interrupted.events.playing();
  assert.equal(scheduled.size,0);
  assert.equal(label.textContent,'Воспроизведение оригинала');
  await interrupted.events.waiting();interrupted.events.pause();
  assert.equal(scheduled.size,0);
  const normal = fetcher;
  let respond;
  fetcher = () => new Promise(resolve=>{respond=resolve;});
  const waiting = interrupted.events.waiting();
  interrupted.events.playing();
  respond({json:async()=>({error:blocked})});await waiting;
  assert.equal(label.textContent,'Воспроизведение оригинала','stale status must be ignored');
  assert.equal(scheduled.size,0);
  fetcher=normal;
  await interrupted.events.waiting();
  [...scheduled.values()].find(x=>x.ms===20000).fn();
  assert.match(label.textContent,/Загрузка аудио остановилась/);
  assert.equal(scheduled.size,0);
  api.close();
  await api.open(item);
  await audios.at(-1).events.waiting();
  api.close();
  assert.equal(scheduled.size,0);
  console.log('Late HTTP 403, recovery file, waiting, pause, resume, timeout and cancellation OK');
  console.log('Native Music audio: source, controls, cancellation, errors and karaoke handoff OK (offline)');
  const messages = [];
  window.webkit = {messageHandlers:{nabisWindow:{postMessage:m=>messages.push(m)}}};
  fetcher=async()=>({ok:true, json:async()=>source});
  for (const direct of [true, false]) {
    const before=audios.length;
    await api.open({...item,embedded:true,direct});
    assert.equal(audios.length,before+1);
    assert.equal(audios.at(-1).played,1);
    assert.equal(requests.at(-1).url,'/api/listen');
    const panel=document.body.children[0];
    assert.equal(panel.children[1].children[0].className,'listen-record');
    assert.equal(panel['aria-label'],'Аудиоплеер YouTube Music');
    api.close();
  }
  assert.equal(api.playerEvent,undefined);
  assert.deepEqual(messages,[]);
  assert.equal(scheduled.size,0);
  console.log('Mac audio preview opens the record with no video view or player messages');
})().catch(error => { console.error(error); process.exitCode = 1; });
