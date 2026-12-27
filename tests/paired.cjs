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
vm.runInNewContext(fs.readFileSync(require.resolve('../web/desktop.js'),'utf8'), env);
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
