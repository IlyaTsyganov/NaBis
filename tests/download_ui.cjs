'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const read = path => fs.readFileSync(require.resolve('../web/' + path), 'utf8');
const main = read('main.js'), library = read('motion/library.js');
function part(src, start, end) {
  const a = src.indexOf(start), b = src.indexOf(end, a);
  assert(a >= 0 && b > a, start);
  return src.slice(a,b);
}

async function screen(guest, saved) {
  const job = {id:'job',state:'working',progress:6,msg:'Получаю аудиодорожку',download_percent:0};
  const download = {}, elements = {}, number = {setAttribute(){}};
  const session = {id:1,number,download:{},text:{},frame:{style:{setProperty(){}}}};
  let renders = 0;
  elements.jobs = {
    set innerHTML(value) {
      assert.match(value, /data-download/);
      assert.match(value, /width:6%/);
      this.children = [{querySelector:s=>s==='[data-download]' ? download : null}];
      renders++;
    },
  };
  const ctx = vm.createContext({
    window:{NaBisSidebar:{sync(){}},NaBisLibrary:{sync(){}}},
    $(key) { assert.notEqual(key,'source'); return key==='modelChoice' ? null : elements[key] ??= {}; },
    api:async()=>({access:true,host:!guest,separators:guest ? undefined : {kim:'Kim'}}),
    pref:{get:(k,d)=>k==='opts' ? saved : d}, options:{...saved}, setModel(){},
    flags:{}, main:{}, poll(){}, updateCardTitle(){}, live:false, session,
    data:{tracks:[],queue:[],jobs:[job]}, guest, byId:{}, song:null, round(){return '';},
    empty(){return '';},renderQueue(){}, renderRemote(){}, tr:String, i18n:{message:String}, FormData:class{},
  });
  vm.runInContext(
    part(main,'const esc =','const icons =') +
    part(main,'async function boot()', 'async function join(') +
    part(main,'function setIf(', 'function renderQueue(') +
    part(library,'const requests =','let origin;') +
    part(read('encore.js'),'function progress(percent','function close(id)'),ctx);
  await ctx.boot();
  assert.equal(ctx.options.fallback,true);
  assert.equal(ctx.options.studio,false);
  if (saved) assert.equal(ctx.options.video,true);
  for (const pct of [0,9,72,100,null,undefined,101,-1,'4%',NaN]) {
    job.download_percent = pct;
    ctx.render();
    ctx.progress(job.progress,ctx.preparationMessage(job),1,ctx.downloadLabel(job));
    const valid = [0,9,72,100].includes(pct);
    assert.equal(download.textContent,valid ? ' · Скачивание\u00a0'+pct+'%' : '');
    assert.equal(session.download.textContent,valid ? 'Скачивание\u00a0'+pct+'%' : '');
    assert.equal(number.textContent,'6%');
  }
  assert.equal(renders,1,'transfer-only updates must preserve the existing task and its controls');
  for (const state of ['error','pending','done'])
    assert.equal(ctx.downloadLabel({...job,state,download_percent:60}),'');
  assert.equal(ctx.downloadLabel({...job,cancel:true,download_percent:99}),'');
  const titles = new Set();
  for (const reason of ['INCOMPLETE','NO_AUDIO','NO_FORMAT','ACCESS_DENIED','HTML_RESPONSE',
    'NETWORK_ERROR','RATE_LIMIT','NO_SPACE','WRONG_RECORDING']) {
    const error = {state:'error',music:true,reason,msg:'Получение Opus, байты 1–20. <x>',progress:12};
    const [title, hint] = ctx.failureInfo(error);
    titles.add(title);
    const html = ctx.failure(error);
    assert(html.includes(hint) && html.includes('Подробнее') && html.includes(title));
    assert(!html.includes('<x>'));
    if (guest) assert.doesNotMatch(html,/байты|свой файл|data-act="recover"/);
    else assert.match(html,/&lt;x&gt;/);
    const copy = ctx.failure({...error,msg:title},'stage');
    assert.equal(copy.split(title).length,2);
  }
  assert.equal(titles.size,9);
}

async function test() {
  for (const guest of [false,true]) {
    await screen(guest,null);
    await screen(guest,{fallback:false,studio:true,video:true});
  }
  const langs = ['en',...fs.readdirSync(require.resolve('../web/i18n.js').replace(/i18n\.js$/,'locales'))
    .filter(k=>k.endsWith('.json')).map(k=>k.slice(0,-5))];
  for (const lang of langs) {
    const ctx = vm.createContext({navigator:{languages:[lang]},fetch:async path=>({ok:true,json:async()=>JSON.parse(read(path.slice(1)))})});
    vm.runInContext(read('i18n.js')+'\nthis.ui=i18n;',ctx);
    await ctx.ui.ready;
    for (const codec of ['AAC','Opus','WebM','Ogg','MP3','M4A','Vorbis','FLAC']) {
      const text = ctx.ui.message('Получение '+codec+', байты 22–88. YouTube Music вернул веб-страницу вместо аудио.');
      assert(text.includes(codec) && text.includes('22–88') && !text.includes('вернул') && !text.includes('Получение '),lang);
    }
  }
  console.log('Automatic source, separate transfer progress, recovery and locale diagnostics OK');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
