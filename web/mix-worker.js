'use strict';
// A single generated stereo track for browsers that support AudioData but
// cannot open an AudioContext. Keep the network queue *before* the faders.
const RATE = 44100, WINDOW = 3 * RATE, BLOCK = RATE / 100, RAMP = Math.round(.008 * RATE);
let writer, cursor, frames, id, target, gain, ramp = 0, deadline, sent = 0, failed = false;
const pages = new Map();

function fail() {
  if (!failed) postMessage({error:true});
  failed = true;
}

async function load(index) {
  const size = Math.min(WINDOW, frames - index * WINDOW);
  if (size <= 0 || pages.has(index)) return;
  pages.set(index, null);
  const response = await fetch('/media/' + id + '/window/' + index);
  if (!response.ok) throw new Error('Missing audio window');
  const pcm = new Int16Array(await response.arrayBuffer());
  if (pcm.length !== 4 * size) throw new Error('Incomplete audio window');
  pages.set(index, {size, pcm});
}

function mix(length) {
  const out = new Float32Array(length * 2);
  let page;
  for (let i=0; i<length; i++) {
    const at = (cursor+i) % WINDOW;
    if (!i || !at) page = pages.get(Math.floor((cursor+i) / WINDOW));
    if (!page) throw new Error('Empty audio queue');
    const {size, pcm} = page;
    if (ramp) {
      gain += (target - gain) / ramp;
      --ramp;
    }
    out[2*i] = (pcm[at] + gain * pcm[2*size+at]) / 32768;
    out[2*i+1] = (pcm[size+at] + gain * pcm[3*size+at]) / 32768;
  }
  return out;
}

async function pump() {
  if (failed) return;
  const length = Math.min(BLOCK, frames - cursor);
  if (!length) {
    postMessage({done:true});
    return;
  }
  const index = Math.floor(cursor / WINDOW);
  const data = new AudioData({
    format:'f32', sampleRate:RATE, numberOfFrames:length, numberOfChannels:2,
    timestamp:Math.round(sent * 1e6 / RATE), data:mix(length),
  });
  if (!sent) deadline = performance.now();
  try { await writer.write(data); }
  finally { data.close(); }
  cursor += length;
  sent += length;
  deadline += 1000 * length / RATE;
  if (cursor >= (index + 1) * WINDOW) {
    pages.delete(index);
    load(index + 2).catch(fail);
  }
  // Never skip samples or push a burst of old audio into a stalled sink.
  if (performance.now() - deadline > 60) return fail();
  if (sent % (BLOCK*25) === BLOCK) postMessage({sent});
  setTimeout(() => pump().catch(fail), Math.max(0, deadline - performance.now()));
}

async function start(data) {
  writer = data.stream.getWriter();
  ({cursor, frames, id} = data);
  target = gain = data.level;
  const first = Math.floor(cursor / WINDOW);
  await load(first);
  const next = load(first+1).catch(fail);
  if ((first+1)*WINDOW - cursor < RATE/2) await next;
  await pump();
}

self.onmessage = ({data}) => {
  if (data.stream) start(data).catch(fail);
  else {
    target = data.level;
    ramp = RAMP;
  }
};
