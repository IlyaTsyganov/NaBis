'use strict';
// Run with node tests/sound.cjs. No audio device or network required.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const sources = [], handlers = {}, classes = new Set();
let fade;
const button = {
  closest() { return this; },
  classList: {add: name => classes.add(name), remove: name => classes.delete(name)},
  click() { fade = window.EncoreSound.release(); }
};
const player = {volume:.7, addEventListener(type, cb) { handlers[type] = cb; }};
const document = {
  activeElement:button, getElementById: () => player,
  addEventListener:player.addEventListener,
};
const ctx = {
  currentTime:0,
  decodeAudioData: async url => ({url, duration:8.75}),
  createGain: () => ({
    connect(){}, disconnect(){},
    gain:{value:1, cancelAndHoldAtTime(){}, setValueAtTime(v,t){this.at=t;},
          linearRampToValueAtTime(v,t){this.end=[v,t];}},
  }),
  createBufferSource: () => ({
    connect(node) { this.target = node; },
    start() { sources.push(this); },
    stop(t) { this.stopTime = t; },
  }),
};
const window = {NaBisDesktop:{audioContext:()=>ctx}, addEventListener:player.addEventListener};
const fetch = async url => ({ok:true, arrayBuffer:async()=>url});
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/motion/sound.js'),'utf8'),
                   {document, window, fetch});
const {ambience} = window.EncoreSound;
const event = {target:button, key:'Enter', preventDefault(){}};
const tick = () => new Promise(resolve=>setImmediate(resolve));

(async () => {
  const close = ambience();
  close(); // cancelled during initial decoding
  await tick();
  assert.equal(sources.length, 0);
  handlers.keydown(event);
  handlers.keydown({...event, repeat:true});
  assert.equal(sources.length,1);
  assert.ok(classes.has('singHeld'));
  assert.equal(sources[0].buffer.url,'/motion/press.wav');
  handlers.keyup(event);
  // Both sources must start synchronously, with no fade-in or network wait.
  assert.equal(sources[1].buffer.url,'/motion/boom.wav');
  const bed = sources[2];
  assert.equal(bed.buffer.url,'/motion/glass.wav');
  assert.equal(bed.target.gain.value,1);
  assert.deepEqual([bed.loop, bed.loopStart, bed.loopEnd],[true,2.75,8.75]);
  assert.equal(classes.size,0);
  const fx = window.EncoreSound;
  assert.equal(fx.level,100);
  fx.setLevel(25);
  assert.equal(player.volume,.7,'an effect adjustment cannot change song volume');
  assert.equal(sources[0].target.gain.value,.175);
  assert.equal(sources[1].target.gain.value,.175);
  fx.setMaster(.4);
  assert.equal(sources[1].target.gain.value,.1);
  fx.setLevel(0);
  assert.equal(sources[1].target.gain.value,0);
  handlers.pointerdown({isPrimary:true,button:0,target:button});
  fx.release()();
  assert.equal(sources.length,3,'zero suppresses all three animation sounds');
  fx.setLevel(158);
  assert.equal(fx.level,100);
  fx.setLevel(-10);
  assert.equal(fx.level,0);
  fx.setLevel('invalid');
  assert.equal(fx.level,100);
  player.muted=true;
  handlers.volumechange();
  fx.setLevel(65);
  assert.equal(sources[1].target.gain.value,0,'master mute overrides the effects slider');
  handlers.keydown(event);
  handlers.blur();
  handlers.keyup(event);
  assert.equal(sources.length,4); // no release after lost focus
  assert.equal(bed.stopTime,undefined);
  ctx.currentTime=41;
  fade(.5,1.28);
  assert.equal(bed.target.gain.at,41.5);
  assert.deepEqual(bed.target.gain.end,[0,42.78]);
  ctx.currentTime=42.77;
  fade();
  assert.equal(bed.stopTime,42.78);
  const cancel = ambience();
  await tick();
  cancel();
  assert.equal(sources.at(-1).stopTime,ctx.currentTime+.09);
  console.log('Sing release, mute, cancellation, sustained loop and timed exit OK');
})().catch(err=>{console.error(err);process.exitCode=1;});
