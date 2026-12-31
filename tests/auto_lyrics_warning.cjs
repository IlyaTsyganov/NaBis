'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(require.resolve('../' + file), 'utf8');
const source = read('web/main.js');
const part = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const notice = 'Текст распознан по вокалу. Возможны ошибки.';

function session() {
  const toast = {hidden:true, dataset:{}}, shade = {hidden:true}, remoteToggle = {};
  const nodes = {toast, shade, remoteToggle};
  const ctx = {
    $:id => nodes[id] ??= {setAttribute(){}}, tr:s => s,
    document:{hidden:false, body:{classList:{contains:name => name === 'encoreOpen' && ctx.opening}}},
    window:{NaBisSidebar:{}, NaBisRemotePrep:{presenting:() => ctx.preview}},
    song:null, display:false, data:{tv:null}, byId:{}, loadNo:1, macWindow:false,
    player:{hidden:true}, enterPlayer(){ctx.player.hidden = false;},
    audio:{paused:true, pause(){this.paused=true;}, async play(){this.paused=false;}},
    film:{pause(){}, removeAttribute(){}, load(){}},
    clearVocal(){}, connectDesktopSound(){}, icon(){}, esc(){}, time(){}, updatePlay(){}, drawCue(){}, showHUD(){},
    api:async path => ctx.byId[path.split('/')[1]],
    clearTimeout(){}, setTimeout(fn){ctx.expire=fn;},
  };
  vm.runInNewContext(part('let toastTimer;', 'function requestError(') +
    part('const warnedLyrics =', 'function render()') + part('async function loadSong(', 'function updatePlay('), ctx);
  ctx.window.Encore = {active:() => true, async reveal(id, cover) {
    ctx.opening = true;
    cover();
    ctx.syncLyricsWarning();
    assert(toast.hidden, 'the opening animation must finish first');
    ctx.opening = false;
    return true;
  }};
  return {ctx, toast, shade, remoteToggle};
}

async function check() {
  const track = {id:'a', lines:[[]], video:[], notes:['Первый источник', 'Метки приблизительные'], lyrics_recognized:true};
  const {ctx, toast} = session();
  ctx.byId.a = track;
  await ctx.loadSong('a', 1, 1);
  assert.equal(toast.textContent, notice, 'transcription warning takes priority over generic notes');
  assert(!toast.hidden);
  ctx.expire();
  ctx.syncLyricsWarning();
  assert(toast.hidden, 'polling must not repeat the notice');
  // The real player can render from a playback event before play() resolves.
  const early = session();
  early.ctx.byId.a = track;
  early.ctx.audio.play = async function() {
    this.paused = false;
    early.ctx.syncLyricsWarning();
  };
  await early.ctx.loadSong('a', 2, 1);
  assert.equal(early.toast.textContent, notice, 'a later source notification must not overwrite the warning');
  track.notes = [];
  await ctx.loadSong('a', 2, 1);
  assert(toast.hidden, 'replay in this session');
  ctx.song = {...track, id:'b', lyrics_recognized:false};
  ctx.syncLyricsWarning();
  assert(toast.hidden, 'reference text');
  ctx.song.lyrics_recognized = true;
  ctx.audio.paused = true;
  ctx.syncLyricsWarning();
  assert(toast.hidden, 'autoplay blocked');
  ctx.audio.paused = false;
  ctx.syncLyricsWarning();
  assert(!toast.hidden, 'new song after resume');
  ctx.song = null;
  ctx.syncLyricsWarning();
  assert(toast.hidden, 'stop clears a pending warning');

  // A TV and a controller have independent page sessions, even on the same track.
  const tv = session();
  tv.ctx.byId.a = track;
  tv.ctx.display = true;
  await tv.ctx.loadSong('a', 3, 1);
  assert.equal(tv.toast.textContent, notice);
  const remote = session();
  remote.ctx.byId.a = {id:'a', lyrics_recognized:true};
  const status = remote.ctx.data.tv = {id:'a', playing:true, loading:true};
  const poll = () => remote.ctx.syncLyricsWarning();
  for (const busy of [[status,'loading'], [remote.remoteToggle,'disabled'], [remote.ctx,'preview'],
                      [remote.ctx,'opening'], [remote.ctx.document,'hidden']]) {
    const [object, field] = busy;
    object[field] = true;
    poll();
    assert(remote.toast.hidden, field);
    object[field] = false;
  }
  remote.shade.hidden = false;
  poll();
  assert(remote.toast.hidden);
  remote.shade.hidden = true;
  poll();
  assert.equal(remote.toast.textContent, notice);
  remote.ctx.notify('other');
  status.id = '';
  poll();
  assert(!remote.toast.hidden, 'other notifications keep their own lifetime');
  assert.equal(remote.toast.dataset.lyricsNotice, undefined);
  status.id = 'a';
  poll();
  assert.equal(remote.toast.textContent, 'other');
  assert.match(part('function render()', 'function renderQueue()'), /renderRemote\(\);[\s\S]*syncLyricsWarning\(\);/);

  const en = JSON.parse(read('web/i18n.js').match(/const english = (\{[\s\S]*?\n  \});/)[1].replace(/,\s*\}$/, '}'));
  assert(en[notice]);
  const files = fs.readdirSync(require.resolve('../web/main.js').replace(/main\.js$/, 'locales')).filter(n=>n.endsWith('.json'));
  assert.equal(files.length + 2, 27);
  for (const file of files) assert(JSON.parse(read('web/locales/' + file))[notice], file);
  console.log('Automatic lyric warnings are localized, playback-gated and shown once on the player, TV and remote');
}
check().catch(e=>{console.error(e);process.exitCode=1;});
