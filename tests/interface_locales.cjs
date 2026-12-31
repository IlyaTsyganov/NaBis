'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(require.resolve('../' + file), 'utf8');
const source = read('web/i18n.js');
const languages = read('song_languages.py').match(/LANGUAGES = frozenset\("([^"]+)"/)[1].split(' ');
const key = 'nabis.uiLanguage';

async function launch(languages, storage = new Map(), native, fail = false) {
  const title = {firstChild:{}, lastElementChild:{}, dataset:{}};
  const page = {
    navigator:{languages}, NaBisLocale:native,
    localStorage:{getItem:k => storage.get(k) ?? null, setItem:(k,v) => storage.set(k,v)},
    pref:{get:() => [], set() {}}, $:() => title,
    async fetch(path) {
      assert.match(path, /^\/locales\/[a-z]{2}\.json$/);
      return {ok:!fail, json:async () => JSON.parse(read('web' + path))};
    },
  };
  vm.runInNewContext(source + '\nthis.ui = i18n; this.next = changeSearchTitle;', page);
  await page.ui.ready;
  return {ui:page.ui, title, draw() {
    page.next();
    return title.firstChild.nodeValue + title.lastElementChild.textContent;
  }};
}

async function test() {
  const keys = Object.keys(JSON.parse(read('web/locales/uk.json'))).sort();
  const inline = JSON.parse(source.match(/const english = (\{[\s\S]*?\n  \});/)[1].replace(/,\s*\}$/, '}'));
  for (const k of Object.keys(inline)) assert(keys.includes(k), k);
  const devices = read('web/main.js').split('async function copyAddress()')[1].split("click('network'")[0];
  for (const [,label] of devices.matchAll(/(?:tr|i18n\.format)\('([^']+)'/g))
    assert(inline[label], 'Missing device translation: ' + label);
  assert(inline['Караоке откроется в этом окне. Телефон станет пультом.']);
  // The same tour can use different copy for a host, remote, TV and
  // playback without vocals. These labels go through tr() indirectly.
  const tour = read('web/motion/guide.js').match(/function tour\(\) \{[\s\S]*?\n  \}/)[0];
  for (const guest of [false,true]) {
    for (const [tv,song,hidden] of [[false,null,false],[true,null,false],[false,{},true]]) {
      const steps = vm.runInNewContext(tour + '\ntour()', {
        guest, data:{tv}, song, $:()=>({hidden}), tr:key=>{
          assert(inline[key], 'Missing guide translation: ' + key);
          return inline[key];
        },
      });
      assert.equal(steps.length,8);
    }
  }
  const fields = value => (value.match(/\{\d+\}/g) || []).sort();
  const englishTitles = new Set(Array.from({length:12},(await launch(['en'])).draw));
  for (const lang of languages) {
    const storage = new Map();
    const {ui,title,draw} = await launch([lang], storage);
    assert.equal(ui.lang,lang);
    assert.equal(ui.selection,'system');
    assert.equal(storage.has(key),false);
    assert.equal(ui.options().match(/<option /g).length,languages.length+1);
    const titles = new Set(Array.from({length:12},draw));
    assert.equal(titles.size,12,lang);
    assert.equal(title.lang,lang === 'ru' ? 'ru' : 'en');
    assert.equal(title.dir,'ltr');
    if (lang !== 'ru') assert.deepEqual(titles,englishTitles,lang);
    assert.match(ui.message('Строка 17. Проверь текст и метки времени.'),/17/);
    if (['en','ru'].includes(lang)) continue;
    const dict = JSON.parse(read('web/locales/' + lang + '.json'));
    assert.deepEqual(Object.keys(dict).sort(),keys,lang);
    for (const k of keys) {
      const value = dict[k];
      assert(value.trim() && !/[<>"]/.test(value), lang + ' ' + k);
      assert.deepEqual(fields(value),fields(inline[k] ?? k),lang + ' ' + k);
      assert.equal(ui.text(k),value);
    }
  }
  for (const [region,code] of Object.entries({
    'pt-BR':'pt', 'es-MX':'es', 'zh-Hans':'zh', 'nb_NO':'no', iw:'he', 'xx-YY':'en',
  })) assert.equal((await launch([region])).ui.lang,code);

  const storage = new Map();
  const {ui} = await launch(['en-US'], storage, {languages:['xx','uk-UA']});
  assert.equal(ui.lang,'uk');
  await ui.set('uk'); // An explicit choice can match today's system language.
  assert.equal((await launch(['de-DE'],storage)).ui.lang,'uk');
  await ui.set('system');
  assert.equal((await launch(['de-DE'],storage)).ui.lang,'de');
  const pending = ui.set('fr');
  await ui.set('en');
  await pending;
  assert.equal(ui.lang,'en');
  assert.equal((await launch(['uk-UA'],storage)).ui.lang,'en');
  assert.equal((await launch(['ru'],new Map(),{selection:'pl'})).ui.lang,'pl');
  storage.set(key, JSON.stringify('ja'));
  assert.equal((await launch(['en'],storage,null,true)).ui.lang,'en');
  assert.equal((await launch(['en'],storage)).ui.lang,'ja');
  console.log(languages.length, 'interface languages and system preference OK');
}

test().catch(error => { console.error(error); process.exitCode = 1; });
