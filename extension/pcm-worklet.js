const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 16000; // 1.0s of 16 kHz mono PCM (32 KB raw, ~43 KB base64)

class Pcm16kProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Int16Array(CHUNK_SAMPLES);
    this._offset = 0;
    this._srcPos = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;

    // Mix down to mono if multiple channels exist.
    const ch0 = input[0];
    const ch1 = input.length > 1 ? input[1] : null;
    const frameCount = ch0.length;
    const ratio = sampleRate / TARGET_SAMPLE_RATE;

    while (this._srcPos < frameCount) {
      const idx = Math.floor(this._srcPos);
      const frac = this._srcPos - idx;
      const nextIdx = Math.min(idx + 1, frameCount - 1);

      const s0 = ch1 ? 0.5 * (ch0[idx] + ch1[idx]) : ch0[idx];
      const s1 = ch1 ? 0.5 * (ch0[nextIdx] + ch1[nextIdx]) : ch0[nextIdx];
      const sample = s0 + (s1 - s0) * frac;

      const clamped = Math.max(-1, Math.min(1, sample));
      this._buffer[this._offset++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;

      if (this._offset >= CHUNK_SAMPLES) {
        const out = this._buffer.buffer;
        this.port.postMessage(out, [out]);
        this._buffer = new Int16Array(CHUNK_SAMPLES);
        this._offset = 0;
      }

      this._srcPos += ratio;
    }

    this._srcPos -= frameCount;
    return true;
  }
}

registerProcessor("pcm-16k-processor", Pcm16kProcessor);
