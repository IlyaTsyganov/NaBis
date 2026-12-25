'use strict';
// Stereo-linked, post-mix. Delay the audio by 5 ms while gain ramps down,
// hold the tightest ceiling for 50 ms, then recover over 180 ms.
class StereoCeiling extends AudioWorkletProcessor {
  constructor() {
    super();
    this.delay = Math.max(1, Math.floor(sampleRate / 200));
    this.hold = Math.max(this.delay + 1, Math.floor(sampleRate / 20));
    this.release = 1 - Math.exp(-1 / (0.18 * sampleRate));
    this.left = new Float32Array(this.delay);
    this.right = new Float32Array(this.delay);
    this.gains = new Float64Array(this.delay).fill(1);
    this.low = new Float64Array(this.hold + 1);
    this.expiry = new Float64Array(this.hold + 1);
    this.head = this.tail = this.tick = 0;
    this.gain = 1;
    this.sum = this.delay;
  }
  process(inputs, outputs) {
    const [l,r=l] = inputs[0], [a,b] = outputs[0];
    const capacity = this.low.length;
    for (let i=0; i<a.length; ++i) {
      const x = Number.isFinite(l?.[i]) ? l[i] : 0;
      const y = Number.isFinite(r?.[i]) ? r[i] : 0;
      const peak = Math.max(Math.abs(x), Math.abs(y));
      const target = peak > .7943282 ? .7943282 / peak : 1;
      if (this.head !== this.tail && this.expiry[this.head] <= this.tick)
        this.head = (this.head + 1) % capacity;
      while (this.head !== this.tail) {
        const last = (this.tail + capacity - 1) % capacity;
        if (this.low[last] < target) break;
        this.tail = last;
      }
      this.expiry[this.tail] = this.tick + this.hold;
      this.low[this.tail] = target;
      this.tail = (this.tail + 1) % capacity;
      const slot = this.tick++ % this.delay;
      this.gain = Math.min(this.low[this.head], this.gain + (1 - this.gain) * this.release);
      this.sum += this.gain - this.gains[slot];
      const factor = Math.min(1, Math.max(0, this.sum / this.delay));
      a[i] = this.left[slot] * factor;
      if (b) b[i] = this.right[slot] * factor;
      this.left[slot] = x;
      this.right[slot] = y;
      this.gains[slot] = this.gain;
    }
    return true;
  }
}
registerProcessor('stereo-ceiling', StereoCeiling);
