// Audio-thread tap for the MP3 recorder: copies the mix into 4096-frame stereo chunks and posts them to the page.
const FRAMES = 4096;

class Tap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.L = new Float32Array(FRAMES); this.R = new Float32Array(FRAMES); this.n = 0;
  }
  process(inputs) {
    const inp = inputs[0];
    if (!inp || !inp.length) return true;
    const l = inp[0], r = inp[1] || inp[0];
    for (let i = 0; i < l.length; i++) {
      this.L[this.n] = l[i]; this.R[this.n] = r[i];
      if (++this.n === FRAMES) {
        this.port.postMessage([this.L, this.R], [this.L.buffer, this.R.buffer]);
        this.L = new Float32Array(FRAMES); this.R = new Float32Array(FRAMES); this.n = 0;
      }
    }
    return true;
  }
}

registerProcessor("vt-tap", Tap);
