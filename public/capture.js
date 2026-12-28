// Emit 20 ms of mono PCM16 for Realtime or G.711 for the phone simulation.
class Capture extends AudioWorkletProcessor {
	phase = 0;
	sum = 0;
	count = 0;
	constructor(options) {
		super();
		this.pcm = options.processorOptions?.pcm;
		this.bytes = new Uint8Array(this.pcm ? 960 : 160);
	}
	index = 0;
	peak = 0;
	process(inputs) {
		for (const value of inputs[0]?.[0] ?? []) {
			this.peak = Math.max(this.peak, Math.abs(value));
			this.sum += value;
			this.count++;
			this.phase += this.pcm ? 24000 : 8000;
			if (this.phase < sampleRate) continue;
			this.phase -= sampleRate;
			const pcm = Math.round((32768 * this.sum) / this.count);
			this.sum = 0;
			this.count = 0;
			if (this.pcm) {
				const sample = Math.min(32767, Math.max(-32768, pcm));
				this.bytes[this.index++] = sample;
				this.bytes[this.index++] = sample >> 8;
			} else {
				const magnitude = Math.min(32635, Math.abs(pcm)) + 132;
				const exponent = 24 - Math.clz32(magnitude);
				this.bytes[this.index++] =
					255 ^
					((pcm < 0 ? 128 : 0) |
						(exponent << 4) |
						((magnitude >> (exponent + 3)) & 15));
			}
			if (this.index === this.bytes.length) {
				this.port.postMessage({ frame: this.bytes, peak: this.peak });
				this.index = 0;
				this.peak = 0;
			}
		}
		return true;
	}
}
registerProcessor("phone-capture", Capture);
