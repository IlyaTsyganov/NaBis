// Run with node tests/windows.cjs. No media or external services.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const env = {window: {},document:{getElementById() {},documentElement:{classList:{add(){}}}}};
function run(file, ctx) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','web',file),'utf8'), ctx);
}
run('windows.js',env);
const {cueAt,splitRests,songTitle,localMatch} = env.window.NaBisWindows;
const video = {title:'Новый Мерин (купил машину и снял клип, 2019)',artist:'MORGENSHTERN'};
const saved = {id:'local',title:'Новый Мерин',artist:'Morgenshtern'};
assert.equal(songTitle(video.title), saved.title);
assert.equal(songTitle('Песня [сняли клип, 2022]'),'Песня');
for (const suffix of ['(часть 2)','(Live, 2019)','(feat. Автор)','(ремикс, сняли клип)','(2019)'])
  assert.equal(songTitle('Песня '+suffix),'Песня '+suffix);
assert.equal(localMatch(video, [saved]), saved);
assert.equal(localMatch(video, []), null);
assert.equal(localMatch(video, [saved, {...saved,id:'other'}]), null);
assert.equal(localMatch(video, [{...saved,artist:'Другая группа'}]), null);
assert.equal(localMatch(video, [{...saved,title:'Новый Мерин (Remix)'}]), null);
console.log('Video caption and unambiguous local matches OK');
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'web', 'main.js'), 'utf8');
  const ui = {window:env.window, data:{tracks:[]}, song:null, display:false, flags:{host:true},
    esc:value=>value.replaceAll('<', '&lt;'), round:()=>''};
  vm.runInNewContext(src.slice(src.indexOf('function videoJobCard('),src.indexOf('function libraryJobCard(')), ui);
  const msg = 'Студийная запись найдена. YouTube Music отказал в доступе к записи (HTTP 403).';
  const card = ui.videoJobCard({...video,id:'error',msg});
  assert.ok(card.includes(msg));
  assert.ok(!card.includes('Студийная запись недоступна'));
  assert.ok(ui.videoJobCard({...video,id:'test',msg:'Нет совпадения <test>'}).includes('&lt;test>'));
}
const rows=splitRests([[['one',8,9],['two',9,10]],[['three',10,11]],[['four',11,12],['five',20,21]],[['six',21,22]]]);
assert.equal(rows.length,5);
const check=(time,top,bottom,count=null)=>{
  const cue=cueAt(rows,time);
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

function backingPreference() {
  const src = fs.readFileSync(path.join(__dirname,'..','web','main.js'),'utf8');
  const settings = src.slice(src.indexOf('let options ='), src.indexOf('const languages ='));
  const load = (windows, prefs) => vm.runInNewContext(settings+'\noptions', {
    window:{NaBisWindows:windows}, pref:{get:(k,d)=>prefs[k] ?? d},
  });
  const read = (windows, prefs) => load(windows,prefs).minus;
  const migrated = load(true, {opts:{useReadyBacking:true, lang:'ru', queue:true}});
  assert.equal(migrated.useReadyBacking, undefined);
  assert.equal(migrated.lang, 'ru');
  assert.equal(migrated.queue, true);
  assert.equal(read(true, {}), false);
  assert.equal(read(true, {opts:{minus:true, lang:'ru'}}), false);
  assert.equal(read(true, {windowsExternalMinus:true}), false);
  assert.equal(read(false, {}), true);
  assert.equal(read(false, {opts:{minus:false}}), false);
}
backingPreference();

function lyricSearchLink() {
  const src = fs.readFileSync(path.join(__dirname,'..','web','main.js'),'utf8');
  const ui = {esc:String};
  vm.runInNewContext(src.slice(src.indexOf('function trackQuery('),src.indexOf('function openSites(')),ui);
  const query = ui.trackQuery({artist:'Группа',title:'День & ночь'});
  const links = ui.siteLinks(query);
  assert.ok(links.includes('https://genius.com/search?q='+encodeURIComponent(query)));
  assert.ok(links.indexOf('genius.com') < links.indexOf('vkvideo.ru'));
}
lyricSearchLink();

async function syncPreview() {
  const src = fs.readFileSync(path.join(__dirname,'..','web','main.js'),'utf8');
  const track = {id:'local', title:'Тест', vocal:true, lines:phrases, video:[], notes:[], timing:'Whisper'};
  const calls = [];
  let buttons = {};
  const ui = {
    flags:{host:true}, song:track, esc:String, time:String, siteLinks:String, trackQuery:String,
    modal(title, html) {
      for (const button of Object.values(buttons)) button.isConnected = false;
      buttons = Object.fromEntries([...html.matchAll(/id="(\w+)"/g)].map(m=>[m[1], {isConnected:true}]));
    },
    $:id=>buttons[id], click(id, fn) { buttons[id].click = fn; },
    notify(){}, dismiss(){}, async poll(){},
    async api(route, body) {
      calls.push(route);
      if (route==='track/local') return track;
      if (route==='lyrics-sync') return {changed:true, text:'[00:04.000]Тест'};
      assert.equal(route,'lyrics');
      assert.equal(body.text,'[00:04.000]Тест');
      return {...track, timing:'Свой LRC'};
    },
  };
  vm.runInNewContext(src.slice(src.indexOf('async function info(id)'),src.indexOf('main.addEventListener(',src.indexOf('async function info(id)'))), ui);
  await ui.info('local');
  await buttons.syncWords.click();
  assert.deepEqual(calls,['track/local','lyrics-sync']);
  assert.equal(buttons.words.value,'[00:04.000]Тест');
  await buttons.saveWords.click();
  assert.equal(ui.song.timing,'Свой LRC');
  assert.equal(ui.lineIndex,-1);
  track.timing='Свой LRC';
  await ui.info('local');
  assert.equal(buttons.syncWords,undefined);
  console.log('Vocal preview only changes song on save, manual LRC kept');
}
syncPreview().catch(error=>{console.error(error);process.exitCode=1;});

async function checkRouting() {
  class Node {
    links=new Set();
    connect(node) { this.links.add(node); }
    disconnect(node) { if (node) assert.ok(this.links.delete(node)); else this.links.clear(); }
  }
  const back=new Node(), voice=new Node(), gain=new Node(), dest=new Node();
  let effect, errors=0;
  env.AudioContext = class {
    destination=dest;
    audioWorklet={addModule:async () => {}};
    createGain() {return gain;}
    createMediaElementSource(element) {return element;}
    async resume() {}
  };
  env.AudioWorkletNode=class extends Node {constructor(){super();effect=this;}};
  env.window.NaBisWindows.attach(back,voice,()=>errors++);
  const feeds = (node,next) => assert.ok(node.links.size===1 && node.links.has(next));
  feeds(back,gain); feeds(voice,gain); feeds(gain,dest);
  await new Promise(resolve=>setImmediate(resolve));
  feeds(back,effect); feeds(effect,gain); feeds(voice,gain); feeds(gain,dest);
  assert.equal(errors,0);
  effect.onprocessorerror();
  feeds(back,gain); feeds(voice,gain); feeds(gain,dest);
  assert.equal(effect.links.size,0);
  assert.equal(errors,1);
  console.log('Windows backing source, vocal bypass and worklet fallback OK');
}
checkRouting().catch(error=>{console.error(error);process.exitCode=1;});

async function localAutoStart() {
  const src = fs.readFileSync(path.join(__dirname,'..','web','main.js'),'utf8');
  const test = {
    live:true, client:'desktop', display:false, loadNo:1, song:null, audio:{paused:true},
    lyricsShift:0, videoShift:0, volume:1, vocalLevel:0, data:null, byId:{local:{}},
    $:()=>({hidden:true}), render(){}, guard:fn=>fn, console,
  };
  const played=[];
  let state={jobs:[{id:'local',state:'working'}], events:[]};
  test.playSong = async id => { played.push(id); };
  test.api = async () => state;
  vm.runInNewContext(src.slice(src.indexOf('let polling ='),src.indexOf('function showGate()'))+
    '\nthis.start = () => { quickStart={id:"local", version:1}; };', test);
  test.start();
  await test.poll();
  assert.equal(played.length,0);
  state.jobs[0].state='done';
  await test.poll();
  await test.poll();
  assert.deepEqual(played,['local']);
  test.start();
  test.song={id:'already-playing'};
  await test.poll();
  test.song=null;
  await test.poll();
  test.start();
  state.jobs[0].cancel=true;
  await test.poll();
  state.jobs[0].cancel=false;
  await test.poll();
  test.start();
  test.loadNo++;
  await test.poll();
  assert.deepEqual(played,['local']);
  console.log('Local quick start: once only, no interruption, respects cancellation and manual playback');
}
localAutoStart().catch(error=>{console.error(error);process.exitCode=1;});
