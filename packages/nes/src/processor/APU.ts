/**
 * NES 音频处理单元（APU）。
 *
 * 这里只负责硬件侧的声道与采样生成；把采样写入 Web Audio 由宿主应用负责，
 * 因此本文件不出现 AudioContext（core 不得依赖 DOM / 浏览器 API）。
 */
class AudioChannel {
  samples = new Float32Array(0);

  sample() {
    return 0;
  }
}

class PulseChannel extends AudioChannel {}
class TriangleChannel extends AudioChannel {}
class NoiseChannel extends AudioChannel {}
class DMCChannel extends AudioChannel {}

export class APU {
  // 5个声音通道
  pulse1 = new PulseChannel();
  pulse2 = new PulseChannel();
  triangle = new TriangleChannel();
  noise = new NoiseChannel();
  dmc = new DMCChannel();

  /** 已推进的音频时钟周期数。 */
  cycles = 0;

  constructor() {}

  tick(cpuCycles: number) {
    this.cycles += cpuCycles;
  }

  generateSamples(count: number) {
    const samples = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      samples[i] =
        this.pulse1.sample() * 0.15 +
        this.pulse2.sample() * 0.15 +
        this.triangle.sample() * 0.3 +
        this.noise.sample() * 0.19 +
        this.dmc.sample() * 0.11;
    }
    return samples;
  }
}
