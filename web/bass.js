// Input-only upper-bass control. Use one stereo-linked envelope, without
// a noise gate, an oscillator, lookahead or switching the dry path on hits.
class BassContour extends AudioWorkletProcessor {
  constructor() {
    super();
    const w = 2 * Math.PI * 153 / sampleRate;
    const alpha = Math.sin(w) / (2 * 1.08);
    this.b = alpha / (1 + alpha);
    this.a1 = -2 * Math.cos(w) / (1 + alpha);
    this.a2 = (1 - alpha) / (1 + alpha);
    this.channels = [{x: 0, xx: 0, y: 0, yy: 0}, {x: 0, xx: 0, y: 0, yy: 0}];
    const follow = seconds => 1 - Math.exp(-1 / (seconds * sampleRate));
    this.follow = follow(.006);
    this.attack = follow(.006);
    this.release = follow(.098);
    this.power = this.cut = 0;
  }
  process(inputs, outputs) {
    const input = inputs[0], out = outputs[0];
    if (!input.length) {
      this.power = this.cut = 0;
      for (const s of this.channels) s.x = s.xx = s.y = s.yy = 0;
      return true;
    }
    for (let i = 0; i < out[0].length; i++) {
      let sum = 0;
      for (let ch = 0; ch < out.length; ch++) {
        const s = this.channels[ch];
        const x = (input[ch] || input[0])[i];
        const y = this.b * (x - s.xx) - this.a1 * s.y - this.a2 * s.yy;
        s.xx = s.x; s.x = x; s.yy = s.y; s.y = y;
        sum += y * y;
      }
      this.power += (sum / out.length - this.power) * this.follow;
      // Leave quiet passages alone. Smooth both the onset and recovery to
      // avoid abrupt gain steps, preserving the low end and upper transients.
      const excess = Math.max(0, this.power - .0016);
      const target = .46 * excess / (.009 + excess);
      this.cut += (target - this.cut) * (target > this.cut ? this.attack : this.release);
      for (let ch = 0; ch < out.length; ch++) {
        out[ch][i] = (input[ch] || input[0])[i] - this.cut * this.channels[ch].y;
      }
    }
    return true;
  }
}
registerProcessor('bass-contour', BassContour);
