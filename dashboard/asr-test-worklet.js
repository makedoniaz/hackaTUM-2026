// Speech test page: float audio -> 16 kHz mono int16 chunks of 250 ms.
// The page creates its AudioContext at 16 kHz, so the browser already resampled (with proper filtering)
// and this just converts. If the browser ignored the requested rate, fall back to box-filter decimation
// (averaging over the ratio window), which suppresses most aliasing compared with plain interpolation.
const TARGET_RATE = 16000;
const CHUNK = 4000;

class Pcm16Chunker extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_RATE;
    this.buf = new Int16Array(CHUNK);
    this.n = 0;
    this.acc = 0;      // running sum for decimation
    this.accN = 0;
    this.pos = 0;      // fractional input position of the next output sample boundary
  }

  push(x) {
    const c = Math.max(-1, Math.min(1, x));
    this.buf[this.n++] = c < 0 ? c * 0x8000 : c * 0x7fff;
    if (this.n === CHUNK) {
      this.port.postMessage(this.buf.buffer, [this.buf.buffer]);
      this.buf = new Int16Array(CHUNK);
      this.n = 0;
    }
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const len = input[0].length;
    for (let i = 0; i < len; i++) {
      let s = 0;
      for (let c = 0; c < input.length; c++) s += input[c][i];
      s /= input.length;
      if (this.ratio === 1) { this.push(s); continue; }
      this.acc += s; this.accN++; this.pos += 1;
      if (this.pos >= this.ratio) {
        this.push(this.acc / this.accN);
        this.acc = 0; this.accN = 0; this.pos -= this.ratio;
      }
    }
    return true;
  }
}

registerProcessor("pcm16-chunker", Pcm16Chunker);
