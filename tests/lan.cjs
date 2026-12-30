'use strict';
// Exercise the browser's real TV entry handler with a controllable network and timer.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const main = require('node:fs').readFileSync(require.resolve('../web/main.js'), 'utf8');
const section = (start, end) => main.slice(main.indexOf(start), main.indexOf(end, main.indexOf(start)));
const source = [
  section('const newClient =', 'let client ='),
  section('function guard(', 'const click ='),
  section('let pollSession =', 'function showGate()'),
  section("click('display',", 'async function receive('),
  section('let pollTimer,', '// Bind the static controls'),
].join('\n');

async function check(pending, host, quick = false) {
  const timers = new Map(), requests = [], events = [], gestures = [];
  let serial = 0, release;
  const ctx = {
    window:{NaBisPair:{unlock:()=>gestures.push('audio')}},
    URL, Blob, TextEncoder, display:false, client:'browser', live:true, flags:{host},
    data:{jobs:[]}, song:null, loadingPair:null, volume:1, vocalLevel:0, preparation:null,
    lyricsShift:0, videoShift:0, loadNo:1,
    audio:{async play(){}, pause(){}, hasAttribute(){return false;}, removeAttribute(){delete this.src;}, load(){}},
    click(name,fn){ctx[name==='display'?'enter':'leave']=fn;}, connectDesktopSound(){},
    async command(){return {screen:'screen'};}, stopSong(){},
    render(){}, async followPreparation(){}, async receive(event){events.push(event);},
    setTimeout(fn,delay){timers.set(++serial,delay);return serial;},
    clearTimeout(id){timers.delete(id);},
    async api(name,body){
      assert.equal(name,'poll');
      requests.push(body.display);
      if (pending && !body.display) await new Promise(resolve => {release=resolve;});
      assert.equal(body.wait, body.display && !host);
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
    // The old reply cannot block the first TV poll or revoke the new role.
    assert.deepEqual(requests,[false,true]);
    release();
    await idle;
    assert.equal(ctx.display,true);
    assert.equal(ctx.data.display,true);
  }
  assert.deepEqual(gestures,['audio']);
  assert.deepEqual(requests,[false,true]);
  assert.deepEqual(events,['play']);
  assert.deepEqual([...timers.values()],[quick && !host ? 0 : 420]);
  // Leave and rejoin before the previous TV poll has returned.
  const previous = ctx.client;
  ctx.api = async (_,body) => {
    if (body.display && body.client === previous) {
      await new Promise(resolve=>{release=resolve;});
      return {jobs:[],display:true,events:['stale']};
    }
    return {jobs:[],display:body.display,events:body.display ? ['next'] : []};
  };
  const late=ctx.pollLoop();
  await ctx.leave();
  await ctx.enter();
  assert.notEqual(ctx.client,previous);
  release();
  await late;
  assert.deepEqual(events,['play','next']);
  assert.equal(ctx.display,true);
  assert.deepEqual([...timers.values()],[420]);
}
async function busyDisplay(paired) {
  const song = {id:'local'};
  const audio = {paired, muted:false, paused:false, src:'/media/local/music.mp3', currentTime:11};
  const ctx = {
    display:false, client:'browser', live:true, data:{tv:null}, flags:{host:true},
    song, audio, loadNo:1, loadingPair:null, click(name,fn){ctx[name==='display'?'enter':'leave']=fn;},
    stopSong(){ throw Error('local song stopped'); },
    async command(op){assert.equal(op,'display');throw Error('busy');},
  };
  vm.runInNewContext(source,ctx);
  for (let i=0;i<2;i++) await assert.rejects(ctx.enter(),/busy/);
  assert.equal(ctx.display,false);
  assert.equal(ctx.song,song);
  assert.deepEqual(ctx.audio,{paired, muted:false, paused:false, src:'/media/local/music.mp3', currentTime:11});
}
async function leaveOffline() {
  let fail, displayMode=true;
  const ctx = {
    window:{NaBisLyrics:{}},
    document:{body:{classList:{toggle(name,on){assert.equal(name,'lanDisplay'); displayMode=on;}}}},
    display:true, client:'tv', live:true, data:{tv:{id:'local'},display:true}, flags:{host:false},
    song:{id:'local'}, click(name,fn){ctx[name==='display'?'enter':'leave']=fn;},
    stopSong(){ctx.song=null;},
    command(op){
      assert.equal(op,'leave');
      assert.equal(ctx.client,'tv');
      return new Promise((resolve,reject)=>{fail=reject;});
    },
  };
  vm.runInNewContext(source,ctx);
  ctx.pollLoop=async()=>{};
  const response = ctx.leave();
  assert.equal(ctx.display,false);
  assert.equal(displayMode,false);
  assert.equal(ctx.song,null);
  assert.equal(ctx.data.tv,null);
  assert.notEqual(ctx.client,'tv');
  fail(Error('offline'));
  await assert.rejects(response,/offline/);
  assert.equal(ctx.display,false);
}
async function cancelLoading(host, phase) {
  const screen='tv-screen', status=[], events=[], notices=[];
  let started=false, cancelled=false;
  const block = signal => new Promise((resolve,reject)=>{
    started=true;
    signal.addEventListener('abort',()=>{cancelled=true;reject(Error('aborted'));});
  });
  const pair=(_id,_duration,_el,signal)=>block(signal);
  const ctx = {
    window:host ? {Encore:{close(){}},NaBisDesktop:{loadPair:pair}} : {NaBisPair:{browser:()=>pair}},
    AbortController, setTimeout, clearTimeout, macWindow:host, display:true, client:'tv', live:true,
    flags:{host}, preparation:null, data:{jobs:[]}, song:null, volume:1, vocalLevel:0, lyricsShift:0,
    videoShift:0, audio:{paused:true,pause(){},hasAttribute:()=>false},film:{pause(){}},
    click(){},render(){},async followPreparation(){},loadNo:3,loadingPair:null,byId:{a:{vocal:true}},
    tr:String, notify:message=>notices.push(message), $:()=>({}), connectDesktopSound(){},
    clearVocal(){ctx.loadingPair?.abort();ctx.loadingPair=null;},
    stopSong(){ctx.loadNo++;ctx.clearVocal();ctx.song=null;},
    async api(name,body,signal){
      if (name==='track/a') return phase==='metadata' ? block(signal) : {vocal:true,duration:32};
      assert.equal(name,'poll');
      status.push(body.status);
      return {display:true,jobs:[],events:events.splice(0)};
    },
  };
  ctx.nativeAudio=ctx.audio;
  vm.runInNewContext(source+section('async function receive(', 'audio.onpause =')+
    section('async function playSong(', 'function updatePlay(')+'\npollSession.screen="tv-screen";',ctx);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  events.push({op:'play',id:'a',screen});
  await ctx.poll();
  await flush();
  assert(started);
  const stop = {op:'stop',id:'a',playback:4,screen};
  events.push({...stop,playback:3});
  await ctx.poll();
  assert.equal(status.at(-1).id,'a');
  assert.equal(status.at(-1).loading,true);
  assert.equal(status.at(-1).playback,4);
  assert(!cancelled);
  events.push(stop);
  await ctx.poll();
  await flush();
  assert(cancelled,'Stop must interrupt a pending '+phase+' load');
  assert.equal(ctx.song,null);
  await ctx.poll();
  assert.equal(status.at(-1).id,'');
  assert.equal(status.at(-1).loading,false);
  assert.deepEqual(notices,[]);
}

async function slowLoad(host, disconnect) {
  const timers = new Map(), events = [], polls = [], notices = [];
  let serial = 0, release, connected = true;
  const batches = [['play','volume'], ['toggle'], ['seek']];
  const ctx = {
    window:{}, display:true, client:'tv', live:true, flags:{host}, preparation:null,
    data:{jobs:[]}, song:null, volume:1, vocalLevel:0, lyricsShift:0, videoShift:0,
    audio:{paused:true}, click(){}, render(){}, async followPreparation(){}, stopSong(){},
    async receive(event) {
      events.push(event);
      if (event === 'play') await new Promise(resolve => { release = resolve; });
      if (event === 'toggle') throw Error('command failed');
    },
    tr:String, notify:message=>notices.push(message),
    setTimeout(fn,delay){timers.set(++serial,{fn,delay}); return serial;},
    clearTimeout(id){timers.delete(id);},
    async api(name,body) {
      assert.equal(name,'poll');
      polls.push(body);
      return {jobs:[], display:connected, waited:body.wait, events:batches.shift() || []};
    },
  };
  vm.runInNewContext(source,ctx);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  ctx.pollLoop();
  await flush();
  const tick = async () => {
    assert.equal(timers.size,1,'status polling continues while the first command is loading');
    const timer = [...timers.values()][0];
    assert.equal(timer.delay,host ? 420 : 0);
    timer.fn();
    await flush();
  };
  // 25 ordinary 420 ms status intervals exceed the 8 s screen lease.
  for (let i=0; i<25; i++) await tick();
  assert.equal(polls.length,26);
  assert(polls.every(p => p.display && p.wait === !host));
  assert.deepEqual(events,['play']);
  if (disconnect) {
    connected = false;
    await tick();
    assert.equal(ctx.display,false);
  }
  release();
  await flush();
  assert.deepEqual(events,disconnect ? ['play'] : ['play','volume','toggle','seek']);
  assert.deepEqual(notices,disconnect ? ['Экран отключён'] : ['command failed']);
}
const checks = [leaveOffline()];
for (const host of [false,true]) {
  for (const pending of [false,true]) checks.push(check(pending,host),check(pending,host,true));
  checks.push(slowLoad(host,false),slowLoad(host,true),busyDisplay(host),
    cancelLoading(host,'metadata'),cancelLoading(host,'audio'));
}
Promise.all(checks).then(
  () => console.log('TV roles, delayed replies, long loads, disconnect and command ordering OK'),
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
