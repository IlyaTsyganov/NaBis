'use strict';
// Exercise the browser's real TV entry handler with a controllable network and timer.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const main = require('node:fs').readFileSync(require.resolve('../web/main.js'), 'utf8');
const section = (start, end) => main.slice(main.indexOf(start), main.indexOf(end, main.indexOf(start)));
const source = [
  section('let polling = false;', 'function showGate()'),
  section("click('display',", "click('endTV',"),
  section('let pollTimer;', '// Bind the static controls'),
].join('\n');

async function check(pending, quick = false) {
  const timers = new Map(), requests = [], events = [], gestures = [];
  let serial = 0, release;
  const ctx = {
    window:{NaBisPair:{unlock:()=>gestures.push('audio')}},
    URL, Blob, TextEncoder, display:false, client:'browser', live:true, flags:{host:false},
    data:{jobs:[]}, song:null, loadingPair:null, volume:1, vocalLevel:0, preparation:null,
    lyricsShift:0, videoShift:0, audio:{async play(){}, pause(){}},
    click(name,fn){ctx.enter=fn;}, connectDesktopSound(){}, async command(){}, stopSong(){},
    render(){}, async followPreparation(){}, async receive(event){events.push(event);},
    setTimeout(fn,delay){timers.set(++serial,delay);return serial;},
    clearTimeout(id){timers.delete(id);},
    async api(name,body){
      assert.equal(name,'poll');
      requests.push(body.display);
      if (pending && !body.display) await new Promise(resolve => {release=resolve;});
      assert.equal(body.wait, body.display);
      return {jobs:[], display:body.display, waited:quick && body.wait, events:body.display ? ['play'] : []};
    },
  };
  vm.runInNewContext(source,ctx);
  const idle=ctx.pollLoop();
  if (!pending) {
    await idle;
    assert.deepEqual([...timers.values()],[1850]);
  }
  await ctx.enter();
  if (pending) {
    // The old reply says display=false. It cannot revoke a newly joined screen.
    release();
    await idle;
    assert.equal(ctx.display,true);
    await ctx.pollLoop();
  }
  assert.deepEqual(gestures,['audio']);
  assert.deepEqual(requests,[false,true]);
  assert.deepEqual(events,['play']);
  assert.deepEqual([...timers.values()],[quick ? 0 : 420]);
}
Promise.all([check(false),check(true),check(false,true),check(true,true)]).then(
  () => console.log('LAN TV replaces the idle timer and ignores a late library reply'),
  error => {console.error(error);process.exitCode=1;},
);

// Only the desktop streaming fallback may start a second media element.
function checkStream(desktop) {
  const voice = {hasAttribute:()=>true, paused:true, muted:true, currentTime:0, readyState:4,
    playbackRate:1, pause(){this.paused=true;}, play(){this.paused=false;return Promise.resolve();}};
  const timers = new Map(), events = {}, played = [];
  let serial=0;
  const ctx = {window:{NaBisDesktop:desktop ? {balance(){}} : null},
    setTimeout(fn){timers.set(++serial,fn);return serial;}, clearTimeout(id){timers.delete(id);},
    song:{id:'test',vocal:true},audio:{currentTime:20,paused:false,readyState:4,
      addEventListener(name,fn){events[name]=fn;},load(){this.currentTime=0;},
      play(){played.push(this.src);return Promise.resolve();}}, voice,
    loadNo:1, volume:.9, vocalLevel:0, vocalBuffering:false, previousVocal:1,
    showVocalButton(){}, slider(){}, $:()=>({}), showHUD(){},
    clamp:(n,a,b)=>Math.max(a,Math.min(b,n))};
  ctx.nativeAudio = ctx.audio;
  vm.runInNewContext(section('function pauseVocal()', 'function clearVocal()')+
    section('function requestMix()', "$('vocal').oninput"),ctx);
  ctx.setVocal(1);
  if (!desktop) {
    ctx.setVocal(.65);
    ctx.syncVocal();
    assert.equal(timers.size,1);
    [...timers.values()][0]();
    assert.equal(ctx.audio.currentTime,20);
    assert.deepEqual(played,['/media/test/mix/65.wav']);
    assert(voice.paused && voice.muted);
    ctx.audio.paused=true;
    ctx.setVocal(0);
    [...timers.values()][0]();
    assert.equal(ctx.audio.src,'/media/test/music.mp3');
    assert.equal(played.length,1);
    ctx.setVocal(.7);
    ctx.loadNo++;
    [...timers.values()][0]();
    assert.equal(ctx.audio.src,'/media/test/music.mp3');
    return;
  }
  assert(!voice.paused);
  assert(!voice.muted);
  ctx.setVocal(0);
  ctx.syncVocal();
  assert.equal(voice.paused,desktop);
  assert(voice.muted);
  ctx.setVocal(.7);
  assert(!voice.muted && !voice.paused);
  ctx.audio.paused=true;
  ctx.syncVocal();
  assert(voice.muted && voice.paused);
}
checkStream(false);
checkStream(true);
