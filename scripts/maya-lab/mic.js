class Microphone extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.timed = options.processorOptions?.timed;
  }
  frame = new Int16Array(480);
  index = 0;
  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i];
      this.frame[this.index++] = Math.max(-32768, Math.min(32767, sample * 32768));
      if (this.index === 480) {
        const start = (currentFrame + i + 1 - this.frame.length) / sampleRate;
        const pcm = this.frame.buffer;
        this.port.postMessage(this.timed ? { start, pcm } : pcm, [pcm]);
        this.frame = new Int16Array(480);
        this.index = 0;
      }
    }
    return true;
  }
}
registerProcessor("microphone", Microphone);
