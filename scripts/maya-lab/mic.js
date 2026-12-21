class Microphone extends AudioWorkletProcessor {
  frame = new Int16Array(480);
  index = 0;
  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    for (const sample of samples) {
      this.frame[this.index++] = Math.max(-32768, Math.min(32767, sample * 32768));
      if (this.index === 480) {
        this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
        this.frame = new Int16Array(480);
        this.index = 0;
      }
    }
    return true;
  }
}
registerProcessor("microphone", Microphone);
