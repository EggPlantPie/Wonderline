// Resample mono input to telephone bandwidth, emitting 20 ms G.711 frames.
class Capture extends AudioWorkletProcessor {
	phase = 0;
	sum = 0;
	count = 0;
	bytes = new Uint8Array(160);
	index = 0;
	peak = 0;
	process(inputs) {
		for (const value of inputs[0]?.[0] ?? []) {
			this.peak = Math.max(this.peak, Math.abs(value));
			this.sum += value;
			this.count++;
			this.phase += 8000;
			if (this.phase < sampleRate) continue;
			this.phase -= sampleRate;
			const pcm = Math.round((32768 * this.sum) / this.count);
			this.sum = 0;
			this.count = 0;
			const magnitude = Math.min(32635, Math.abs(pcm)) + 132;
			const exponent = 24 - Math.clz32(magnitude);
			this.bytes[this.index++] =
				255 ^
				((pcm < 0 ? 128 : 0) |
					(exponent << 4) |
					((magnitude >> (exponent + 3)) & 15));
			if (this.index === 160) {
				this.port.postMessage({ frame: this.bytes, peak: this.peak });
				this.index = 0;
				this.peak = 0;
			}
		}
		return true;
	}
}
registerProcessor("phone-capture", Capture);
