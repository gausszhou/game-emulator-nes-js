/**
 * NES 输出级的两个一阶模拟滤波器。
 *
 * 实机的音视频输出经过简单的 RC 网络：
 *   - 高通约 37 Hz：去掉 DAC 的直流偏置，避免扬声器长时间偏在一边；
 *   - 低通约 14 kHz：削掉采样率附近的开关噪声，听感更接近红白机。
 *
 * 这里用两个一阶 IIR 近似，系数按当前采样率计算；核心不依赖浏览器 API。
 */

/** 高通截止频率（Hz）。 */
const HIGH_PASS_HZ = 37;
/** 低通截止频率（Hz）。 */
const LOW_PASS_HZ = 14000;

export interface HardwareFilterState {
  previousInput: number;
  highPassState: number;
  lowPassState: number;
}

export class HardwareFilter {
  private rate = 44100;
  private highPassCoefficient = 0.995;
  private lowPassCoefficient = 0.864;

  private previousInput = 0;
  private highPassState = 0;
  private lowPassState = 0;

  get sampleRate(): number {
    return this.rate;
  }

  setSampleRate(rate: number): void {
    if (rate <= 0 || rate === this.rate) return;
    this.rate = rate;

    // 一阶 RC 离散化：α = 1 / (1 + 2π·fc/fs)
    this.highPassCoefficient = 1 / (1 + (2 * Math.PI * HIGH_PASS_HZ) / rate);
    // 低通：α = 1 - e^(-2π·fc/fs)
    this.lowPassCoefficient = 1 - Math.exp((-2 * Math.PI * LOW_PASS_HZ) / rate);
  }

  reset(): void {
    this.previousInput = 0;
    this.highPassState = 0;
    this.lowPassState = 0;
  }

  /** 处理一个 [-1, 1] 的采样；先高通去直流，再低通限带。 */
  process(input: number): number {
    this.highPassState =
      this.highPassCoefficient * (this.highPassState + input - this.previousInput);
    this.previousInput = input;

    this.lowPassState += this.lowPassCoefficient * (this.highPassState - this.lowPassState);
    return this.lowPassState;
  }

  saveState(): HardwareFilterState {
    return {
      previousInput: this.previousInput,
      highPassState: this.highPassState,
      lowPassState: this.lowPassState,
    };
  }

  loadState(state: HardwareFilterState): void {
    this.previousInput = state.previousInput;
    this.highPassState = state.highPassState;
    this.lowPassState = state.lowPassState;
  }
}
