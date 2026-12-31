'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = name => fs.readFileSync(require.resolve('../web/' + name), 'utf8');
const storage = new Map();
const localStorage = {
  getItem:key => storage.get(key) ?? null,
  setItem:(key, value) => storage.set(key, value),
};

function page(store = localStorage) {
  const title = {firstChild:{}, lastElementChild:{}, dataset:{}};
  const pref = {
    get:(key, fallback) => JSON.parse(localStorage.getItem('nabis.' + key)) ?? fallback,
    set:(key, value) => localStorage.setItem('nabis.' + key, JSON.stringify(value)),
  };
  const ctx = {localStorage:store, pref, $:id => id === 'searchTitle' && title};
  vm.runInNewContext(source('i18n.js') + '\nthis.ui = i18n; this.next = changeSearchTitle; this.translate = tr;',ctx);
  const draw = () => {
    ctx.next();
    return title.firstChild.nodeValue + title.lastElementChild.textContent;
  };
  return {...ctx, draw};
}

const expected = {
  ru: ['Что споём?', 'Что напеваешь?', 'Хором или соло?', 'Берём повыше?', 'Кому посвятим?',
    'Микрофон твой!', 'Твой выход!', 'Дадим жару?', 'Споём на бис?', 'Кот подпоёт?', 'Слова подскажем!', 'Ещё одну?'],
  en: ['What do you wanna sing?', 'What’s that song?', 'Wanna sing solo or together?',
    'Wanna try a higher key?', 'Who are we singing this one for?', 'The mic’s all yours!',
    'You’re up!', 'Let’s get loud!', 'Got one more in you?', 'Can the cat sing backup?',
    'We’ve got the lyrics right here!', 'Wanna sing another one?'],
};
let p = page();
assert.equal(p.ui.lang, 'ru');
p.pref.set('opts', {lang:'ja', video:true});
for (const language of ['ru', 'en']) p.pref.set('seenTitles.' + language, [null,'outdated']);
const last = {};
for (let cycle=0; cycle<3; cycle++) {
  const titles = {ru:new Set(), en:new Set()};
  for (let i=0; i<12; i++) {
    for (const language of ['ru','en']) {
      p.ui.set(language);
      if (i===6) p = page();
      assert.equal(p.ui.lang, language);
      const result = p.draw();
      assert.notEqual(result, last[language]);
      titles[language].add(result);
      last[language] = result;
    }
  }
  for (const language of ['ru','en']) assert.deepEqual(titles[language], new Set(expected[language]));
}
assert.deepEqual(p.pref.get('opts'), {lang:'ja', video:true});
p.ui.set('unknown');
assert.equal(p.ui.lang, 'en');
const message = p.ui.message;
assert.equal(message('Готово · до закрытия программы'), 'Ready · temporary');
assert.equal(message('Минус · Kim Vocal 2'), 'Instrumental · Kim Vocal 2');
assert.equal(message('Отделяю голос · Kim Vocal 2'), 'Separating vocals · Kim Vocal 2');
assert.equal(message('Повтор 1 из 3 · YouTube Music'), 'Retry 1 of 3 · YouTube Music');
assert.match(message('Временный сбой YouTube Music. Повтор 2 из 3 через 2,10 с.'), /2 of 3 in 2\.10 s/);
assert.match(message('Получение AAC, байты 123–456. YouTube Music отказал в доступе к аудиопотоку (HTTP 403). По оценке NaBis, до истечения ссылки оставалось 80 с.'), /^Fetching AAC, bytes 123–456\. YouTube Music denied .*HTTP 403.*80 s\.$/);
assert.equal(message('NaBis | reason=LOGIN_REQUIRED | hint=HUMAN_CHECK'),'NaBis | reason=LOGIN_REQUIRED | hint=HUMAN_CHECK');
for (const file of ['main.js','search.js','motion/desk.js','motion/library.js','motion/finder.js','motion/remote.js','motion/remote-prep.js','motion/guide.js','window.js','encore.js','desktop.js']) {
  for (const [,label] of source(file).matchAll(/\btr\('([^']+)'\)/g))
    assert.notEqual(p.translate(label),label, file + ' missing translation: ' + label);
}
const main = source('main.js');
const ctx = {tr:p.translate, i18n:p.ui, options:{lang:'ja'}, flags:{}, esc:String};
vm.runInNewContext(main.slice(main.indexOf('const languages ='),main.indexOf('const time =')),ctx);
assert.match(ctx.languagesHTML(), /Song language.*name="lang".*value="ja" selected>Japanese/);
assert.match(main, /name="uiLanguage"/);
// Exercise the real options handler, including changing language with
// a dialog open. No submit, dismiss or reload should be necessary.
{
  const elements = {}, handlers = {};
  const prefs = new Map(), writes = [];
  let html, heading, focused;
  const $ = id => elements[id] ||= {};
  const settings = {
    $, window:{
      NaBisDesk:{viewSetting:()=>'',setPresentation:value=>settings.pref.set('presentation',value)},
    },
    i18n:p.ui, tr:p.translate, esc:String, song:null,
    flags:{host:true,separators:{kim:'Kim Vocal 2',fast:'Fast'}},
    pref:{
      get:(k,d)=>prefs.get(k)??d,
      set:(k,v)=>{writes.push(k);prefs.set(k,structuredClone(v));},
    },
    click:(id,fn)=>handlers[id]=fn,
    modal(name,body) {
      heading=name;
      html=body;
      $('popup').scrollTop=0;
      elements.opts={querySelector:q=>({focus:()=>{focused=q;}})};
    },
  };
  vm.runInNewContext(main.slice(main.indexOf('let options = pref.get'),main.indexOf('const time ='))+
    main.slice(main.indexOf('function check('),main.indexOf('function empty('))+
    main.slice(main.indexOf("click('options', function showOptions("),main.indexOf('function fileInput(')),settings);
  const change = (name,value) => $('opts').onchange({target:{name,value,checked:value}});
  handlers.options();
  assert.equal(heading,'Settings');
  assert.doesNotMatch(html,/>Save<|type="submit"|<form/);
  change('karaokeModel','fast');
  assert.equal($('modelChoice').value,'fast');
  assert.equal(prefs.get('karaokeModel'),'fast');
  change('presentation','table');
  change('onlineHints',false);
  assert.deepEqual(writes,['karaokeModel','presentation','onlineHints']);
  assert.equal(prefs.get('presentation'),'table');
  assert.equal(prefs.get('onlineHints'),false);
  for (const name of ['studio','minus','fallback','video','queue']) {
    for (const value of [true,false]) {
      change(name,value);
      assert.equal(prefs.get('opts')[name],value);
    }
  }
  change('lang','ja');
  const before = writes.length;
  $('popup').scrollTop=17;
  change('uiLanguage','ru');
  assert.equal(writes.length,before);
  assert.equal(page().ui.lang,'ru');
  assert.equal(heading,'Настройки');
  assert.equal(focused,'[name=uiLanguage]');
  assert.equal($('popup').scrollTop,17);
  assert.doesNotMatch(html,/>Сохранить</);
  assert.match(html,/value="ja" selected>Японский/);
  assert.match(html,/value="fast" selected>Fast/);
  assert.doesNotMatch(html,/listenMode|musicLogin|musicHome/);
  change('uiLanguage','en');
  assert.equal(page().ui.lang,'en');
  assert.equal(heading,'Settings');
  assert.equal(prefs.get('opts').lang,'ja');
  assert.equal(writes.length,before);
  console.log('Settings auto-save independently and keep the translated dialog open OK');
}
const blocked = page({getItem(){throw Error();},setItem(){throw Error();}});
assert.equal(blocked.ui.lang, 'ru');
blocked.ui.set('en');
assert.equal(blocked.translate('Настройки'),'Settings');
console.log('Language persistence, independent speech language, both title cycles and diagnostics OK');

// Simulate a fresh document after saving English. Static labels include
// nested text nodes (the optional device suffix) and cloned navigation ink.
function openUI() {
  const elements = {};
  const $ = id => elements[id] ||= {
    value:'', dataset:{}, events:{}, classList:{add(){},remove(){}},
    addEventListener(type, fn) { this.events[type]=fn; },
    setAttribute(name, value) { this[name]=value; },
    getAttribute(name) { return this[name]; },
    removeAttribute(){}, replaceChildren(){}, blur(){},
    querySelector(selector) { return selector === 'span' ? $('submitLabel') : null; },
  };
  const labels = ['Подключить',' устройство','Поиск','Поиск','Поиск','Тема'].map(nodeValue =>
    ({nodeValue,parentElement:{closest:()=>false}}));
  const document = {
    createTreeWalker() {
      const queue=labels.slice();
      return { nextNode:()=>queue.shift() };
    },
    documentElement:{}, addEventListener(){},
    body:{querySelectorAll:selector=>selector==='[placeholder]' ? [$('query')] : []},
  };
  $('query').placeholder = 'Песня, исполнитель, слова или ссылка';
  const calls = [];
  const ctx = {
    localStorage, document, $, window:{Encore:{},NaBisDesktop:{}}, NodeFilter:{SHOW_TEXT:4},
    main:$('main'), clearTimeout, AbortController, guard:f=>f, click(){}, options:{lang:'ja'},
    byId:{}, flags:{services:{yt:'YouTube Music'}}, esc:String, icon:()=>'', round:()=>'', time:String,
    api:async endpoint=>{
      calls.push(endpoint);
      return endpoint === 'library-search' ? [] : [{
        id:'recording', title:'Поиск', artist:'История', source:'YouTube Music', videoId:'ABCDEFGHIJK',
      }];
    },
  };
  vm.runInNewContext(source('i18n.js') + '\ni18n.bind(document.body); this.ui=i18n;',ctx);
  vm.runInNewContext(source('search.js'),ctx);
  return {...ctx, labels:()=>labels.map(x=>x.nodeValue),calls};
}
async function liveSwitch() {
  p.ui.set('en');
  const app = openUI(), $ = app.$;
  assert.equal(app.document.documentElement.lang,'en');
  assert.equal(app.document.title, 'NaBis · Karaoke');
  assert.deepEqual(app.labels(), ['Connect',' device','Search','Search','Search','Theme']);
  assert.equal($('query').placeholder, 'Song, artist, lyrics or link');
  $('query').value='Любимка';
  $('source').value='yt';
  await $('search').events.submit({preventDefault(){}});
  assert.doesNotMatch($('matches').innerHTML,/data-act="listen"|>Listen<|watch-video/);
  assert.match($('matches').innerHTML,/>Sing</);
  assert.match($('matches').innerHTML,/>Поиск</);
  assert.match($('matches').innerHTML,/>История</);
  $('keepTrack').checked = true;
  app.ui.set('ru');
  assert.equal(app.document.documentElement.lang,'ru');
  assert.deepEqual(app.labels(), ['Подключить',' устройство','Поиск','Поиск','Поиск','Тема']);
  assert.equal($('query').placeholder, 'Песня, исполнитель, слова или ссылка');
  assert.doesNotMatch($('matches').innerHTML,/data-act="listen"|>Слушать<|watch-video/);
  assert.match($('matches').innerHTML,/>Спеть</);
  assert.equal($('query').value,'Любимка');
  assert.equal($('source').value,'yt');
  assert.equal($('keepTrack').checked,true);
  assert.equal(app.options.lang,'ja');
  assert.deepEqual(app.calls,['library-search','search']);
  const guest = openUI();
  assert.equal(guest.document.documentElement.lang,'ru');
  delete guest.window.NaBisDesktop;
  delete guest.window.Encore;
  guest.$('query').value='Любимка';
  guest.$('source').value='yt';
  await guest.$('search').events.submit({preventDefault(){}});
  assert.match(guest.$('matches').innerHTML,/class="watch-video"/);
  assert.match(guest.$('matches').innerHTML,/data-act="prepare".*>Подготовить</);
  assert.doesNotMatch(guest.$('matches').innerHTML,/data-act="listen"/);
  console.log('Reopened UI, cloned captions and live results switch languages without a second search OK');
}
liveSwitch().catch(error=>{console.error(error);process.exitCode=1;});
