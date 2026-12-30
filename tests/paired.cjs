'use strict';
// A synthetic clock and two buffers check the actual paired transport without
// speakers, media files, network connections or a real WebKit instance.
const assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const sources = [], reads = [], events = [];
class Node {
  connect(node) { this.target = node; }
  disconnect() { this.target = null; }
  start(time, offset) { this.started = [time, offset]; }
  stop() { this.stopped = true; }
}
class AudioContext {
  destination = new Node();
  state = 'running';
  sampleRate = 48000;
  currentTime = 10;
  audioWorklet = {addModule:async()=>{}};
  createGain() {
    return Object.assign(new Node(),{gain:{value:1,setTargetAtTime(value){this.value = value;}}});
  }
  createBufferSource() { const node = new Node(); sources.push(node); return node; }
  createMediaElementSource(node) { return node; }
  async resume() {}
  async decodeAudioData(bytes) {
    return {duration:220,length:220*this.sampleRate,numberOfChannels:2,sampleRate:this.sampleRate,bytes};
  }
}
const env = {window:{},document:{getElementById(){},documentElement:{classList:{add(){}}}},
  AudioContext, AudioWorkletNode:Node, Event,
  fetch:async url => { reads.push(url); return {ok:true,arrayBuffer:async()=>url}; }};
vm.createContext(env);
for (const name of ['pair','desktop'])
  vm.runInContext(fs.readFileSync(require.resolve('../web/'+name+'.js'),'utf8'), env);
const desktop = env.window.NaBisDesktop;
const native = Object.assign(new Node(),{volume:.8, muted:false, dispatchEvent:e=>events.push(e.type)});
(async()=>{
  desktop.attach(native,new Node(),()=>assert.fail('failed attach'));
  const context = desktop.audioContext();
  assert.equal(await desktop.loadPair('long',3600,native,{}),null);
  assert.equal(reads.length,0);
  const pair = await desktop.loadPair('local',220,native,{});
  assert.deepEqual(reads,['/media/local/music.mp3','/media/local/vocal.mp3']);
  assert(pair.paused && pair.paired);
  await pair.play();
  const [back,vocal] = sources;
  assert.deepEqual(back.started,vocal.started);
  assert.equal(back.target.gain.value,.8);
  assert.equal(vocal.target.gain.value,0);
  context.currentTime = back.started[0] + 20;
  assert.equal(pair.currentTime,20);
  pair.setVocal(.5);
  assert.equal(vocal.target.gain.value,.4);
  assert.equal(sources.length,2,'changing vocal level must never restart a stem');
  pair.muted=true;assert.equal(vocal.target.gain.value,0);assert.equal(back.target.gain.value,0);
  pair.muted=false;
  const stale = back.onended;
  pair.currentTime=73;
  assert(back.stopped && vocal.stopped);
  assert.deepEqual(sources[2].started, sources[3].started);
  assert.equal(sources[2].started[1],73);
  stale(); assert(!pair.ended);
  context.currentTime=sources[2].started[0]+5;
  pair.pause(); assert.equal(pair.currentTime,78);
  context.currentTime+=10;assert.equal(pair.currentTime,78);
  await pair.play();
  assert.deepEqual(sources[4].started,sources[5].started);
  assert.equal(sources[4].started[1],78);
  sources[4].onended();
  assert(pair.ended && pair.paused && pair.currentTime===220);
  assert.deepEqual(events,['play','playing','pause','play','playing','pause','ended']);
  await pair.play(); assert.equal(sources[6].started[1],0);
  pair.dispose();
  assert(sources[6].stopped && sources[7].stopped);
  await pair.play(); assert.equal(sources.length,8);
  await assert.rejects(desktop.loadPair('local',220,native,{aborted:true}));
  context.decodeAudioData = async bytes=>({duration:220,numberOfChannels:2,sampleRate:48000,length:bytes.endsWith('vocal.mp3')?999:10560000});
  assert.equal(await desktop.loadPair('local',220,native,{}),null);
  // Check a real-world long duration and the preparation limit without
  // allocating the actual stereo data. Long decoder calls must not overlap.
  let decoding=0, peak=0, duration=448.55, cancel;
  env.OfflineAudioContext=class {
    constructor(channels, size, rate) {
      assert.deepEqual([channels,size,rate],[2,1,44100]);
      this.sampleRate=rate;
    }
    async decodeAudioData(bytes) {
      peak=Math.max(peak,++decoding);
      await Promise.resolve();
      if (cancel) cancel.aborted=true;
      --decoding;
      return {duration, length:Math.round(duration*this.sampleRate), numberOfChannels:2, sampleRate:this.sampleRate, bytes};
    }
  };
  for (const rate of [48000,96000,192000]) {
    context.sampleRate=rate;
    for (duration of [448.55,720]) {
      const long=await desktop.loadPair('seven-minutes',duration,native,{});
      assert(long?.paired);
      long.currentTime=44;
      await long.play();
      const [minus,voice]=sources.slice(-2);
      assert.equal(minus.buffer.sampleRate,44100);
      assert.deepEqual(minus.started,voice.started);
      assert.equal(minus.started[1],44);
      const count=sources.length;
      long.setVocal(.54);
      context.currentTime=minus.started[0]+52;
      assert.equal(long.currentTime,96);
      assert.equal(sources.length,count);
      long.dispose();
    }
  }
  assert.equal(peak,1);
  cancel={aborted:false};
  const count=reads.length;
  await assert.rejects(desktop.loadPair('cancel',448.55,native,cancel), /Cancelled/);
  assert.equal(reads.length,count+1);
  assert.equal(await desktop.loadPair('oversize',721,native,{}),null);
  console.log('Mac paired stems: common starts, voice changes, mute, seek, resume, end, cancellation and memory limit OK');
})().catch(e=>{console.error(e);process.exitCode=1;});

// iOS can silence both stems when Web Audio opens in the ambient session.
for (const mode of ['ambient', 'playback', 'readonly', 'absent']) {
  const calls=[];
  const navigator={};
  if (mode !== 'absent') navigator.audioSession={
    get type(){return mode;},
    set type(v){calls.push(v);if(mode==='readonly')throw new TypeError();},
  };
  const env={navigator,window:{AudioContext:class {
    constructor(){calls.push('context');this.state='suspended';}
    resume(){calls.push('resume');this.state='running';}
  }}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/pair.js'),'utf8'),env);
  const pair=env.window.NaBisPair;
  const context=pair.unlock();
  assert.ok(context);
  assert.equal(pair.unlock(),context);
  assert.deepEqual(calls,['ambient','readonly'].includes(mode)
    ? ['playback','context','resume'] : ['context','resume']);
}

// In an HTTP client there is no desktop audio graph or worklet. Exercise
// the browser clock, including output latency, jitter and a backward seek.
async function browserClock() {
  let ms=1000, issued=0, ctx, latency=.028;
  const browserEnv = {
    window:{}, navigator:{maxTouchPoints:5}, performance:{now:()=>ms},
    setTimeout,clearTimeout,Event, fetch:async()=>{++issued;return {ok:true,arrayBuffer:async()=>null};},
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/pair.js'),'utf8'),browserEnv);
  const api=browserEnv.window.NaBisPair;
  assert.equal(api.browser(),null);
  const nodes=[];
  browserEnv.window.AudioContext=class extends AudioContext {
    constructor(){super();ctx=this;}
    createBufferSource(){const node=new Node();nodes.push(node);return node;}
    getOutputTimestamp(){return {performanceTime:ms-3,contextTime:this.currentTime-latency-.003};}
  };
  const loader=api.browser();
  assert.equal(await loader('long',720,native,{}),null);
  assert.equal(issued,0,'a handheld must not download a pair beyond its decoded memory budget');
  const el={volume:1,muted:false,dispatchEvent(){}};
  const pair=await loader('track',220,el,{});
  await pair.play();
  assert.equal(issued,2);
  assert.deepEqual(nodes[0].started,nodes[1].started);
  assert.equal(pair.currentTime,0);
  const origin=nodes[0].started[0];
  let prev=0;
  for(let i=1;i<=240;i++){
    ms+=1000/120;
    ctx.currentTime=origin+latency+i/120;
    if(i===40)pair.setVocal(1);
    if(i===125)pair.setVocal(0);
    const current=pair.currentTime;
    assert.ok(current>prev && Math.abs(current-i/120)<1e-8);
    prev=current;
  }
  assert.equal(nodes.length,2);
  latency+=.015;
  assert.equal(pair.currentTime,prev,'a late device stamp must not reverse the lyric fill');
  pair.currentTime=.5;
  assert.equal(pair.currentTime,.5);
  assert.deepEqual(nodes[2].started,nodes[3].started);
  ctx.currentTime=nodes[2].started[0]+1;
  pair.pause();
  assert.equal(pair.currentTime,1.5);
  ctx.currentTime+=.25;
  assert.equal(pair.currentTime,1.5);
  ctx.getOutputTimestamp=undefined;
  await pair.play();
  ctx.currentTime=nodes[4].started[0]+1;
  assert.equal(pair.currentTime,2.5);
  pair.dispose();
  assert(nodes[4].stopped && nodes[5].stopped);
  console.log('LAN pair: timestamp, simulated 120 Hz, jitter, transport and mobile memory guard OK');
}
browserClock().catch(e=>{console.error(e);process.exitCode=1;});

// A constrained browser receives a single buffer with four channels. Delay
// the second request beyond the end of the first, seek while loading, and
// check that stale blocks cannot move the lyrics or play over the new song.
async function windowClock(){
  const nodes=[], requests=[], events=[];
  let ctx, unblock;
  const env = {
    window:{AudioContext:class extends AudioContext {
      constructor(){super();ctx=this;}
      createChannelSplitter(){return new Node();}
      createChannelMerger(){return new Node();}
      createBufferSource(){const node=new Node();nodes.push(node);return node;}
      createBuffer(count,size,rate){
        assert.equal(count,4);
        assert.equal(rate,44100);
        const channels=Array.from({length:count},()=>new Float32Array(size));
        return {channels,getChannelData:i=>channels[i]};
      }
    }},
    AbortController, Event, setTimeout, clearTimeout, navigator:{deviceMemory:1},
    fetch:async (url,{signal})=>{
      const index=Number(url.split('/').pop());
      requests.push({index,signal});
      if (index===1) await new Promise(resolve=>{unblock=resolve;});
      const n = Math.round(Math.min(3,14.25-index*3)*44100);
      const data = new Int16Array(4*n);
      for(let ch=0;ch<4;ch++)data[ch*n]=(ch+1)*1024;
      return {ok:true,arrayBuffer:async()=>data.buffer};
    },
  };
  const drain=()=>new Promise(resolve=>setImmediate(resolve));
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/pair.js'),'utf8'),env);
  const api=env.window.NaBisPair;
  const player=await api.browser()('x',14.25,{volume:1,muted:false,dispatchEvent:e=>events.push(e.type)},new AbortController().signal);
  assert(player.rolling);
  await player.play();
  assert.equal(nodes.length,1);
  assert.deepEqual(nodes[0].buffer.channels.map(x=>x[0]),[1/32,2/32,3/32,4/32]);
  player.setVocal(.65);
  ctx.currentTime += 5;
  nodes[0].onended();
  assert.equal(player.currentTime,3,'no audio, no lyric progress');
  unblock();
  await drain();
  assert.equal(player.currentTime,3);
  assert.deepEqual(requests.map(r=>r.index),[0,1,2,3]);
  assert.equal(nodes[2].started[0],nodes[1].started[0]+3);
  ctx.currentTime=nodes[1].started[0]+.5;
  assert.equal(player.currentTime,3.5);
  player.currentTime=0;
  const aborted=requests.at(-1);
  player.currentTime=12.5;
  assert(aborted.signal.aborted);
  await drain();
  assert.equal(nodes.at(-1).started[1],.5);
  assert.equal(nodes.length,5);
  ctx.currentTime=nodes.at(-1).started[0]+.25;
  player.pause();
  assert.equal(player.currentTime,12.75);
  await player.play();
  assert.equal(nodes.at(-1).started[1],.75);
  nodes.at(-1).onended();
  assert(player.ended && player.paused && player.currentTime===14.25);
  assert.equal(events.at(-1),'ended');
  player.dispose();
  console.log('Small buffer: four channels, bounded prefetch, starvation, cancellation, pause and end OK');
}
windowClock().catch(error=>{console.error(error);process.exitCode=1;});

// A legacy HTML audio decoder must stay open across live gain changes.
async function liveClock(){
  let ms=0, timer=0, failed=0;
  const timers = new Map(), posts=[], loads=[];
  const env = {
    window:{}, performance:{now:()=>ms},
    setTimeout(fn){timers.set(++timer,fn);return timer;},
    clearTimeout(id){timers.delete(id);},
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/pair.js'),'utf8'),env);
  const el=Object.assign(new EventTarget(), {
    volume:.8, currentTime:0, paused:true, readyState:4,
    load(){loads.push(this.src);this.paused=true;this.currentTime=0;},
    async play(){this.paused=false;this.dispatchEvent(new Event('playing'));},
    pause(){this.paused=true;this.dispatchEvent(new Event('pause'));},
    removeAttribute(){this.src='';},
  });
  const api=async(key,payload)=>{posts.push([key,payload]);return {active:true};};
  const player=env.window.NaBisPair.live('track',100,el,'test',api,()=>{++failed;});
  await player.play();
  assert.equal(timers.size,1,'observe initial decoder progress');
  el.currentTime+=.06;
  const [probe,check]=timers.entries().next().value;
  timers.delete(probe);
  check();
  assert.equal(timers.size,0);
  assert.equal(posts.at(-1)[1].position,el.currentTime);
  ms=1200;
  assert(Math.abs(player.currentTime-.06)<1e-8);
  el.currentTime+=1.14;
  const startURL=el.src;
  player.setVocal(.4);
  player.setVocal(.5);
  player.setVocal(.85);
  assert.equal(timers.size,1);
  ms+=40;
  [...timers.values()][0]();
  assert.equal(posts.at(-1)[1].level,85);
  assert.equal(el.src,startURL);
  assert(Math.abs(player.currentTime-1.2)<1e-8);
  assert.equal(loads.length,1);
  el.dispatchEvent(new Event('waiting'));
  assert.equal(posts.at(-1)[1].stalls,1);
  player.currentTime=20;
  assert.equal(player.currentTime,20);
  assert.equal(loads.length,2);
  assert(!player.paused);
  assert.match(el.src,/base=882000&preroll=50715&level=85$/);
  player.pause();
  player.setVocal(0);
  assert(player.paused);
  assert.equal(loads.length,2);
  await player.play();
  assert.match(el.src,/base=882000&preroll=50715&level=0$/);
  player.setVocal(.5);
  player.dispose();
  const count=posts.length;
  el.dispatchEvent(new Event('playing'));
  assert.equal(posts.length,count);
  assert.equal(timers.size,0);
  assert.equal(failed,0);
  console.log('Live stereo: continuous slider, final value, seek, paused gain change and release OK');
}
liveClock().catch(error=>{console.error(error);process.exitCode=1;});
