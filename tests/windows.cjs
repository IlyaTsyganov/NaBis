// Run with node tests/windows.cjs. No media or external services.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const env = {tr:s=>s, i18n:{message:s=>s}, window: {},document:{getElementById() {},documentElement:{classList:{add(){}}}}};
function run(file, ctx) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','web',file),'utf8'), ctx);
}
run('desktop.js',env);
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'web', 'main.js'), 'utf8');
  const settings = {tr:s=>s, i18n:{message:s=>s}, pref:{get:()=>({lang:'ru',video:false,separator:'urktv'})}};
  vm.runInNewContext(src.slice(src.indexOf('let options = pref.get'),src.indexOf('const languages =')) +
    '\nthis.actual = options;',settings);
  assert.deepEqual(settings.actual, {lang:'ru',video:false});
  assert.ok(!src.includes('name="separator"'));
  assert.equal(settings.backingLabel({audio:'Минус · URKTV Fast V2'}),'URKTV Fast V2');
  assert.equal(settings.backingLabel({audio:'Минус · Kim Vocal 2',separator:'Kim Vocal 2'}),'Kim Vocal 2');
}
const {cueAt,splitRests} = env.window.NaBisDesktop;
const guest = {window:{}, document:{...env.document,body:{dataset:{lan:''}}}};
run('desktop.js',guest);
assert.equal(guest.window.NaBisDesktop, undefined, 'LAN keeps the browser audio clock');
assert.equal(guest.window.NaBisLyrics.attach, undefined);
const rows=splitRests([[['one',8,9],['two',9,10]],[['three',10,11]],[['four',11,12],['five',20,21]],[['six',21,22]]]);
assert.equal(rows.length,5);
const check=(time,top,bottom,count=null)=>{
  const cue=cueAt(rows,time);
  const remote=guest.window.NaBisLyrics.cueAt(rows,time);
  assert.equal(JSON.stringify(remote),JSON.stringify(cue));
  assert.deepEqual(Array.from(cue.slots),[top,bottom]);
  assert.equal(cue.rest?.seconds ?? null,count);
};
check(0,-1,-1);
check(2.999,-1,-1);
check(3,0,1,5);
check(7.5,0,1,1);
check(8,0,1);
check(9.999,0,1);
check(10,2,1);
check(11,2,-1);
check(12,-1,-1);
check(14.999,-1,-1);
check(15,4,3,5);
check(20,4,3);
check(21,4,-1);
check(22,-1,-1);
check(10,2,1);
check(4,0,1,4);
assert.equal(cueAt(rows,17.5).rest.fraction,.5);
assert.equal(cueAt([[['a',4.999,5]]],2).rest,null);
assert.equal(cueAt([[['a',5,6]]],0).rest.seconds,5);
assert.equal(cueAt([[['a',0,.1]],[['b',5.1,5.3]]],.1).rest.seconds,5);
assert.equal(cueAt([[['a',0,.1]],[['b',5.099,5.3]]],.1).rest,null);

// A pickup belongs with the rest of the next phrase. Keep both lines in
// their slots through a held syllable, even when seeking backwards.
const phrases = [[['a',45.196,46.32],['b',46.84,47.84]],
  [['c',48.6,48.995],['d',48.995,50.475]],[['e',50.475,51.526]]];
for (const t of [46.77,47.13,47.83,48,46.9]) {
  assert.deepEqual(Array.from(cueAt(phrases,t).slots),[0,1]);
  assert.equal(cueAt(phrases,t).active,0);
}
for (const t of [48.3,48.6,49.12,50.47]) {
  assert.deepEqual(Array.from(cueAt(phrases,t).slots),[2,1]);
  assert.equal(cueAt(phrases,t).active,1);
}
assert.equal(cueAt(phrases,50.475).active,0);
assert.equal(cueAt([[['a',0,1]],[['b',1.06,2]]],1.06).active,1);

let Processor;
const ctx = {sampleRate:44100,AudioWorkletProcessor:class{constructor(){this.port={};}},
  registerProcessor(name,klass){assert.equal(name,'bass-contour');Processor=klass;}};
run('bass.js',ctx);
const processor = new Processor();
const channels = () => [new Float32Array(128), new Float32Array(128)];
const input=channels(), output=channels();
input[0][0]=.5; input[1][0]=-.25;
processor.process([input],[output]);
// The adaptive filter preserves a lone impulse within float precision.
for (let c=0;c<2;c++) assert.ok(output[c].every((v,i)=>Math.abs(input[c][i]-v)<1e-7));
for (let i=0;i<80;i++) {
  processor.process([channels()],[output]);
  assert.ok(output.every(ch=>ch.every(Number.isFinite)));
}
assert.ok(Math.abs(output[0][127])<1e-8);
console.log('Fixed lyric slots, long rests, seeks and automatic bass control OK');

async function syncPreview() {
  const src = fs.readFileSync(path.join(__dirname,'..','web','main.js'),'utf8');
  const track = {id:'local', title:'Тест', vocal:true, lines:phrases, video:[], notes:[], timing:'Whisper'};
  const calls = [];
  let buttons = {}, payload;
  const sync_base = [[4, 5]], syllables = {0:[[4,4.2],[4.4,5]]};
  const ui = {window:{}, tr:s=>s, i18n:{message:s=>s},
    flags:{host:true}, song:track, esc:String, time:String,
    modal(title, html) {
      for (const button of Object.values(buttons)) button.isConnected = false;
      buttons = Object.fromEntries([...html.matchAll(/id="(\w+)"/g)].map(m=>[m[1], {isConnected:true}]));
    },
    $:id=>buttons[id], click(id, fn) { buttons[id].click = fn; },
    notify(){}, dismiss(){}, async poll(){},
    async api(route, body) {
      calls.push(route);
      if (route==='track/local') return track;
      if (route==='lyrics-sync') return {changed:true, text:'[00:04.000]Тест', revision:'base', sync_base, syllables};
      assert.equal(route,'lyrics');
      payload = body;
      return {...track, timing:'Свой LRC'};
    },
  };
  const infoStart = src.indexOf('let infoRequest =');
  assert(infoStart>0);
  vm.runInNewContext(src.slice(infoStart,src.indexOf('main.addEventListener(',infoStart)),ui);
  await ui.info('local');
  await buttons.syncWords.click();
  assert.deepEqual(calls,['track/local','lyrics-sync']);
  assert.equal(buttons.words.value,'[00:04.000]Тест');
  await buttons.saveWords.click();
  assert.equal(payload.revision,'base');
  assert.equal(payload.text,'[00:04.000]Тест');
  assert.equal(payload.sync_base,sync_base);
  assert.equal(payload.syllables,syllables);
  assert.equal(ui.song.timing,'Свой LRC');
  assert.equal(ui.lineIndex,-1);
  track.timing='lrc.red · метки слов';
  track.lyrics_source='lrc.red';
  await ui.info('local');
  assert.ok(buttons.syncWords);
  delete track.lyrics_source;
  track.timing='Свой LRC';
  // The classic player above has no finder. Sidebar only refreshes after saving.
  let refreshes=0;
  ui.window.NaBisFinder={lyricsChanged(){refreshes++;}};
  await ui.info('local');
  assert.ok(buttons.syncWords);
  await buttons.syncWords.click();
  assert.equal(calls.at(-1),'lyrics-sync');
  assert.equal(calls.filter(x=>x==='lyrics').length,1);
  assert.equal(refreshes,0);
  buttons.words.value='[00:04.000]Другой текст';
  await buttons.saveWords.click();
  assert.equal(refreshes,1);
  assert.equal(payload.revision,'base');
  assert.equal(payload.text,buttons.words.value);
  assert.ok(!('syllables' in payload || 'sync_base' in payload));
  track.vocal=false;
  await ui.info('local');
  assert.equal(buttons.syncWords,undefined);
  console.log('Vocal preview only changes song on save, manual LRC kept');
}
syncPreview().catch(error=>{console.error(error);process.exitCode=1;});

async function editorRaces() {
  const src = fs.readFileSync(path.join(__dirname,'..','web','main.js'),'utf8');
  const messages = [], saves = [];
  const track = id => ({id, title:id, lines:phrases, video:[], notes:[], vocal:true});
  const response = (data,status=200) => ({ok:status<400, status, json:async()=>data});
  let buttons = {}, polls = 0, releaseTrack, releaseDraft, releaseSync;
  const ui = {
    window:{}, tr:String, i18n:{message:String}, flags:{host:true}, song:track('a'),
    esc:String, time:String, FormData:class {}, $:id=>buttons[id],
    dismiss() {
      for (const button of Object.values(buttons)) button.isConnected = false;
      buttons = {};
    },
    modal(title, html) {
      ui.dismiss();
      for (const [,id] of html.matchAll(/id="(\w+)"/g)) buttons[id] = {isConnected:true};
    },
    notify:message=>messages.push(message), async poll(){polls++;},
    async fetch(url,options) {
      if (url==='/api/track/slow') return new Promise(resolve=>{releaseTrack=resolve;});
      if (url.startsWith('/api/track/')) return response(track(url.split('/').pop()));
      if (url==='/api/lyrics-sync') return new Promise(resolve=>{releaseSync=resolve;});
      if (url==='/api/lyrics/delayed') return new Promise(resolve=>{releaseDraft=resolve;});
      if (url.startsWith('/api/lyrics/')) return response({text:'[00:02]la', revision:'current'});
      assert.equal(url,'/api/lyrics');
      return new Promise(resolve=>saves.push({payload:JSON.parse(options.body), resolve}));
    },
  };
  vm.runInNewContext(src.slice(src.indexOf('function requestError('),src.indexOf('function modal(')) +
    src.slice(src.indexOf('let infoRequest ='),src.indexOf('main.addEventListener(',src.indexOf('let infoRequest ='))),ui);
  async function open(id, text) {
    await ui.info(id);
    await buttons.editText.onclick();
    assert.equal(buttons.words.value,'[00:02]la');
    buttons.words.value = text;
    return buttons;
  }
  const delayedInfo = ui.info('slow');
  const a = await open('a','[00:02]one');
  releaseTrack(response(track('slow')));
  await delayedInfo;
  assert.equal(buttons,a);
  const first = a.saveWords.onclick();
  assert.ok(a.saveWords.disabled && a.words.readOnly);
  await a.saveWords.onclick();
  assert.equal(saves.length,1);
  assert.deepEqual(saves[0].payload,{id:'a',text:'[00:02]one',revision:'current'});

  ui.dismiss();
  const b = await open('b','[00:03]my draft');
  saves[0].resolve(response({...track('a'),timing:'old response'}));
  await first;
  assert.equal(buttons,b);
  assert.equal(b.words.value,'[00:03]my draft');
  assert.equal(ui.song.timing,undefined);
  assert.equal(polls,0);
  assert.deepEqual(messages,[]);

  const conflict = b.saveWords.onclick();
  saves[1].resolve(response({error:'Conflict'},409));
  await conflict;
  assert.deepEqual(messages,['Conflict']);
  assert.equal(buttons,b);
  assert.equal(b.words.value,'[00:03]my draft');
  assert.equal(b.words.readOnly,false);
  assert.equal(b.saveWords.disabled,false);
  // A retry never silently adopts another editor's revision.
  const retry = b.saveWords.onclick();
  assert.deepEqual(saves[2].payload,saves[1].payload);
  ui.dismiss();
  const reopened = await open('b','[00:04]new draft');
  saves[2].resolve(response({error:'Old error'},409));
  await retry;
  assert.deepEqual(messages,['Conflict']);
  assert.equal(buttons,reopened);
  assert.equal(reopened.words.value,'[00:04]new draft');
  const saved = reopened.saveWords.onclick();
  saves[3].resolve(response(track('b')));
  await saved;
  assert.equal(reopened.saveWords.isConnected,false);
  assert.equal(polls,1);
  assert.deepEqual(messages,['Conflict','Текст сохранён']);

  // The latest action wins even if a previous vocal check answers first.
  await ui.info('delayed');
  const checking = buttons.syncWords.onclick();
  const editing = buttons.editText.onclick();
  releaseSync(response({changed:true, text:'[00:02]preview', revision:'old'}));
  await checking;
  assert.equal(buttons.words,undefined);
  releaseDraft(response({text:'[00:02]original', revision:'new'}));
  await editing;
  assert.equal(buttons.words.value,'[00:02]original');
  console.log('LRC saves are single-flight, keep conflicting drafts and ignore stale responses');
}
editorRaces().catch(error=>{console.error(error);process.exitCode=1;});

async function checkRouting() {
  class Node {
    links=new Set();
    connect(node) { this.links.add(node); }
    disconnect(node) { if (node) assert.ok(this.links.delete(node)); else this.links.clear(); }
  }
  const back=new Node(), voice=new Node(), gain=new Node(), dest=new Node();
  let effect, limiter, errors=0;
  const requests=[];
  env.AudioContext = class {
    destination=dest;
    audioWorklet={addModule:async path => {requests.push(path);}};
    createGain() {return gain;}
    createMediaElementSource(element) {return element;}
    async resume() {}
  };
  env.AudioWorkletNode=class extends Node {constructor(ctx,name){super();if(name==='stereo-ceiling')limiter=this;else effect=this;}};
  const prepared=env.window.NaBisDesktop.prepareAudio();
  assert.equal(prepared,env.window.NaBisDesktop.prepareAudio());
  await Promise.all(Object.values(prepared));
  assert.deepEqual(requests,['/limiter.js','/bass.js']);
  env.window.NaBisDesktop.attach(back,voice,()=>errors++);
  assert.equal(requests.length,2,'first play cannot reload worklets');
  const feeds = (node,next) => assert.ok(node.links.size===1 && node.links.has(next));
  feeds(back,gain); feeds(voice,gain); feeds(gain,dest);
  await new Promise(resolve=>setImmediate(resolve));
  feeds(back,effect); feeds(effect,gain); feeds(voice,gain); feeds(gain,limiter); feeds(limiter,dest);
  assert.equal(errors,0);
  limiter.onprocessorerror();
  feeds(gain,dest);
  effect.onprocessorerror();
  feeds(back,gain); feeds(voice,gain); feeds(gain,dest);
  assert.equal(effect.links.size,0);
  assert.equal(errors,2);
  console.log('Windows backing source, vocal bypass and worklet fallback OK');
}
checkRouting().catch(error=>{console.error(error);process.exitCode=1;});
