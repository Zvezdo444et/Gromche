'use strict';

// Delay one render quantum to reduce gain before a loud transient reaches
// the speakers. Both channels share one envelope to preserve stereo balance.
class PeakLimiter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.left = new Float32Array(128);
    this.right = new Float32Array(128);
    this.limit = 1;
    this.gain = 1;
  }

  process(inputs, outputs) {
    const [left, right = left] = inputs[0];
    const [outL, outR] = outputs[0];
    const n = outL.length;
    if (n !== this.left.length) {
      this.left = new Float32Array(n);
      this.right = new Float32Array(n);
    }
    let peak = 0;
    if (left) {
      for (let i = 0; i < n; i++) {
        peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      }
    }
    const nextLimit = peak > 0.98 ? 0.98 / peak : 1;
    const recovery = 1 - (1 - this.gain) * Math.exp(-n / (0.09 * sampleRate));
    const endGain = Math.min(this.limit, nextLimit, recovery);
    const step = (endGain - this.gain) / n;
    for (let i = 0; i < n; i++) {
      const multiplier = this.gain + (i + 1) * step;
      outL[i] = this.left[i] * multiplier;
      outR[i] = this.right[i] * multiplier;
      this.left[i] = left ? left[i] : 0;
      this.right[i] = right ? right[i] : 0;
    }
    this.limit = nextLimit;
    this.gain = endGain;
    return true;
  }
}
registerProcessor('peak-limiter', PeakLimiter);
