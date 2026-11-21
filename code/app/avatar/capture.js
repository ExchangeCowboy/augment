class AugmentCapture extends AudioWorkletProcessor {
  constructor(options) { super(); this.rate = options?.processorOptions?.rate === 24000 ? 24000 : 16000; this.samples = []; this.sum = 0; this.count = 0; this.phase = 0; }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (const value of input) {
      this.sum += value; this.count++; this.phase += this.rate;
      if (this.phase >= sampleRate) {
        this.phase -= sampleRate;
        this.samples.push(Math.max(-32768, Math.min(32767, Math.round(this.sum / this.count * 32767))));
        this.sum = 0; this.count = 0;
        if (this.samples.length === this.rate / 50) {
          const pcm = new Int16Array(this.samples); this.port.postMessage(pcm.buffer, [pcm.buffer]); this.samples = [];
        }
      }
    }
    return true;
  }
}
registerProcessor('augment-capture', AugmentCapture);
