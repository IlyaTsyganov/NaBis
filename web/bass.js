// Input-only stereo effect. Keep the start of a kick and shorten resonant
// low notes after it. The detector and gain are shared by both channels.
class BassContour extends AudioWorkletProcessor {
  constructor() {
    super();
    const w = 2 * Math.PI * 85 / sampleRate;
    const alpha = Math.sin(w) / (2 * .64);
    this.b = alpha / (1 + alpha);
    this.a1 = -2 * Math.cos(w) / (1 + alpha);
    this.a2 = (1 - alpha) / (1 + alpha);
    this.channels = [{x: 0, xx: 0, y: 0, yy: 0}, {x: 0, xx: 0, y: 0, yy: 0}];
    const follow = seconds => 1 - Math.exp(-1 / (seconds * sampleRate));
    this.fastRate = follow(.009);
    this.slowRate = follow(.095);
    this.smoothing = follow(.013);
    this.fast = this.slow = this.gain = 0;
  }
  process(inputs, outputs) {
    const input = inputs[0], out = outputs[0];
    if (!input.length) return true;
    for (let i = 0; i < out[0].length; i++) {
      let power = 0;
      for (let ch = 0; ch < out.length; ch++) {
        const s = this.channels[ch];
        const x = (input[ch] || input[0])[i];
        const y = this.b * (x - s.xx) - this.a1 * s.y - this.a2 * s.yy;
        s.xx = s.x; s.x = x; s.yy = s.y; s.y = y;
        power += y * y;
      }
      power /= out.length;
      this.fast += (power - this.fast) * this.fastRate;
      this.slow += (power - this.slow) * this.slowRate;
      // No lookahead or hard gate. Pull back only when
      // enough low-band energy has persisted beyond the initial transient.
      const body = this.slow / (this.slow + .0018);
      const onset = Math.max(0, Math.min(1, (this.fast / (this.slow + .0002) - 1.15) / 1.9));
      const target = -.30 * body * (1 - onset);
      this.gain += (target - this.gain) * this.smoothing;
      for (let ch = 0; ch < out.length; ch++) {
        out[ch][i] = (input[ch] || input[0])[i] + this.gain * this.channels[ch].y;
      }
    }
    return true;
  }
}
registerProcessor('bass-contour', BassContour);
