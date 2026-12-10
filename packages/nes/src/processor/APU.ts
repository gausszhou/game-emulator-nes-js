/**
 * NES 音频处理单元（APU）。
 *
 * 这里只负责硬件侧的声道与采样生成；把采样写进 Web Audio 由宿主应用负责，
 * 因此本文件不出现 AudioContext（core 不得依赖 DOM / 浏览器 API）。
 *
 * 时间基准：所有定时器都以 **CPU 周期** 为单位（NTSC 1789773 Hz）。
 * 脉冲/噪声/三角在硬件上以 APU 周期（CPU/2）计时，这里直接换算成 CPU 周期，
 * 省掉一层半速时钟，周期数值与硬件一致。
 */

import { HardwareFilter } from "./AudioFilter";

const CPU_HZ = 1789773;

/** 帧序列器每一步的 CPU 周期数（约 240 Hz）。 */
const FRAME_STEP_CYCLES = 7457;

/** 方波占空比查找表：1 表示输出高电平。 */
const DUTY_SEQUENCES: readonly (readonly number[])[] = [
  [0, 1, 0, 0, 0, 0, 0, 0], // 12.5%
  [0, 1, 1, 0, 0, 0, 0, 0], // 25%
  [0, 1, 1, 1, 1, 0, 0, 0], // 50%
  [1, 0, 0, 1, 1, 1, 1, 1], // 25%（反相）
];

/** 长度计数器装载表，索引是寄存器高 5 位。 */
const LENGTH_TABLE: readonly number[] = [
  10, 254, 20, 2, 40, 4, 80, 6, 160, 8, 60, 10, 120, 12, 240, 14, 30, 16, 60, 18, 122, 20, 250,
  22, 500, 24, 130, 26, 280, 28, 60, 30,
];

/** 三角波的 32 步序列。 */
const TRIANGLE_SEQUENCE: readonly number[] = [
  15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
  13, 14, 15,
];

/** 噪声周期（CPU 周期）。 */
const NOISE_PERIODS: readonly number[] = [
  4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068,
];

/** DMC 采样率（CPU 周期/字节）。 */
const DMC_RATES: readonly number[] = [
  428, 380, 340, 320, 286, 254, 226, 214, 190, 160, 142, 128, 106, 84, 72, 54,
];


export interface EnvelopeState {
  start: boolean;
  loop: boolean;
  constant: boolean;
  volume: number;
  divider: number;
  decay: number;
}

export interface LengthCounterState {
  counter: number;
  halt: boolean;
}

export interface SweepState {
  enabled: boolean;
  negate: boolean;
  shift: number;
  divider: number;
  reload: boolean;
}

export interface PulseChannelState {
  duty: number;
  dutyStep: number;
  timer: number;
  periodValue: number;
  length: LengthCounterState;
  envelope: EnvelopeState;
  sweep: SweepState;
}

export interface TriangleChannelState {
  timer: number;
  periodValue: number;
  step: number;
  linearCounter: number;
  linearReload: number;
  control: boolean;
  reloadFlag: boolean;
  length: LengthCounterState;
}

export interface NoiseChannelState {
  timer: number;
  periodIndex: number;
  shortMode: boolean;
  lfsr: number;
  length: LengthCounterState;
  envelope: EnvelopeState;
}

export interface DMCChannelState {
  irqEnabled: boolean;
  loop: boolean;
  rateIndex: number;
  sampleAddress: number;
  sampleLength: number;
  bytesRemaining: number;
  outputLevel: number;
  sampleBuffer: number;
  bitsRemaining: number;
  timer: number;
  silence: boolean;
  irq: boolean;
  addressRegister: number;
  lengthRegister: number;
}

export interface APUState {
  pulse1: PulseChannelState;
  pulse2: PulseChannelState;
  triangle: TriangleChannelState;
  noise: NoiseChannelState;
  dmc: DMCChannelState;
  cycles: number;
  frameCounter: number;
  frameStep: number;
  mode5: boolean;
  irqInhibit: boolean;
  frameIrq: boolean;
  sampleAccumulator: number;
  filter: ReturnType<HardwareFilter["saveState"]>;
}

/** 包络单元：常量音量或衰减式音量（可循环）。 */
class Envelope {
  start = false;
  loop = false;
  constant = false;
  volume = 0;
  private divider = 0;
  private decay = 0;

  reset() {
    this.start = false;
    this.loop = false;
    this.constant = false;
    this.volume = 0;
    this.divider = 0;
    this.decay = 0;
  }

  /** 每个 1/4 帧调用一次。 */
  clock() {
    if (this.start) {
      this.start = false;
      this.decay = 15;
      this.divider = this.volume;
      return;
    }

    if (this.divider === 0) {
      this.divider = this.volume;

      if (this.decay > 0) {
        this.decay--;
      } else if (this.loop) {
        this.decay = 15;
      }
    } else {
      this.divider--;
    }
  }

  output(): number {
    return this.constant ? this.volume : this.decay;
  }

  /** 从 $4000/$4004/$400C 写入。 */
  write(value: number) {
    this.loop = (value & 0x20) !== 0;
    this.constant = (value & 0x10) !== 0;
    this.volume = value & 0x0f;
  }

  saveState(): EnvelopeState {
    return {
      start: this.start,
      loop: this.loop,
      constant: this.constant,
      volume: this.volume,
      divider: this.divider,
      decay: this.decay,
    };
  }

  loadState(state: EnvelopeState): void {
    this.start = state.start;
    this.loop = state.loop;
    this.constant = state.constant;
    this.volume = state.volume;
    this.divider = state.divider;
    this.decay = state.decay;
  }
}

/** 长度计数器。 */
class LengthCounter {
  counter = 0;
  halt = false;

  reset() {
    this.counter = 0;
    this.halt = false;
  }

  load(index: number) {
    this.counter = LENGTH_TABLE[index >> 3] ?? 0;
  }

  clock() {
    if (!this.halt && this.counter > 0) this.counter--;
  }

  get active(): boolean {
    return this.counter > 0;
  }

  saveState(): LengthCounterState {
    return { counter: this.counter, halt: this.halt };
  }

  loadState(state: LengthCounterState): void {
    this.counter = state.counter;
    this.halt = state.halt;
  }
}

/** 脉冲通道的扫频单元。 */
class Sweep {
  enabled = false;
  negate = false;
  shift = 0;
  private divider = 0;
  private reload = false;

  reset() {
    this.enabled = false;
    this.negate = false;
    this.shift = 0;
    this.divider = 0;
    this.reload = false;
  }

  write(value: number) {
    this.enabled = (value & 0x80) !== 0;
    this.negate = (value & 0x08) !== 0;
    this.shift = value & 0x07;
    this.reload = true;
  }

  /** 目标周期；1 号脉冲的减法用补码，结果差 1。 */
  target(period: number, onesComplement: boolean): number {
    const delta = period >> this.shift;
    if (this.negate) {
      return onesComplement ? (period - delta - 1) & 0x7ff : (period - delta) & 0x7ff;
    }
    return (period + delta) & 0x7ff;
  }

  /** 当前是否被静音（周期过小或目标超出 11 位）。 */
  muted(period: number, onesComplement: boolean): boolean {
    return period < 8 || this.target(period, onesComplement) > 0x7ff;
  }

  clock(period: number, onesComplement: boolean, setPeriod: (value: number) => void) {
    if (this.divider === 0 && this.enabled && this.shift > 0 && !this.muted(period, onesComplement)) {
      setPeriod(this.target(period, onesComplement));
      this.divider = this.shift + 1;
    }

    if (this.divider > 0) {
      this.divider--;
    } else if (this.reload) {
      this.divider = this.shift + 1;
      this.reload = false;
    }
  }

  saveState(): SweepState {
    return {
      enabled: this.enabled,
      negate: this.negate,
      shift: this.shift,
      divider: this.divider,
      reload: this.reload,
    };
  }

  loadState(state: SweepState): void {
    this.enabled = state.enabled;
    this.negate = state.negate;
    this.shift = state.shift;
    this.divider = state.divider;
    this.reload = state.reload;
  }
}

/** 方波通道（1 号 / 2 号）。 */
class PulseChannel {
  private duty = 0;
  private dutyStep = 0;
  private timer = 0;
  /** 寄存器给出的 11 位周期值。 */
  private periodValue = 0;
  /** 1 号脉冲的减法用补码（比 2 号少 1）。 */
  private readonly onesComplement: boolean;

  readonly length = new LengthCounter();
  readonly envelope = new Envelope();
  readonly sweep = new Sweep();

  constructor(onesComplement: boolean) {
    this.onesComplement = onesComplement;
  }

  reset() {
    this.duty = 0;
    this.dutyStep = 0;
    this.timer = 0;
    this.periodValue = 0;
    this.length.reset();
    this.envelope.reset();
    this.sweep.reset();
  }

  write(register: number, value: number) {
    switch (register & 3) {
      case 0:
        this.duty = (value >> 6) & 3;
        this.length.halt = (value & 0x20) !== 0;
        this.envelope.write(value);
        break;
      case 1:
        this.sweep.write(value);
        break;
      case 2:
        this.periodValue = (this.periodValue & 0x700) | value;
        break;
      case 3:
        this.periodValue = (this.periodValue & 0x0ff) | ((value & 0x07) << 8);
        this.length.load(value);
        this.envelope.start = true;
        this.dutyStep = 0;
        break;
      default:
        break;
    }
  }

  setPeriod(value: number) {
    this.periodValue = value & 0x7ff;
  }

  clockSweep() {
    this.sweep.clock(this.periodValue, this.onesComplement, (value) => this.setPeriod(value));
  }

  /** 推进一个 CPU 周期。 */
  tickCpu() {
    if (this.timer === 0) {
      this.timer = (this.periodValue + 1) * 2 - 1;
      this.dutyStep = (this.dutyStep + 1) & 7;
    } else {
      this.timer--;
    }
  }

  /** 原始输出 0-15。 */
  output(): number {
    if (!this.length.active) return 0;
    if (this.sweep.muted(this.periodValue, this.onesComplement)) return 0;
    if (DUTY_SEQUENCES[this.duty]![this.dutyStep] === 0) return 0;
    return this.envelope.output();
  }

  saveState(): PulseChannelState {
    return {
      duty: this.duty,
      dutyStep: this.dutyStep,
      timer: this.timer,
      periodValue: this.periodValue,
      length: this.length.saveState(),
      envelope: this.envelope.saveState(),
      sweep: this.sweep.saveState(),
    };
  }

  loadState(state: PulseChannelState): void {
    this.duty = state.duty;
    this.dutyStep = state.dutyStep;
    this.timer = state.timer;
    this.periodValue = state.periodValue;
    this.length.loadState(state.length);
    this.envelope.loadState(state.envelope);
    this.sweep.loadState(state.sweep);
  }
}

/** 三角波通道。 */
class TriangleChannel {
  private timer = 0;
  private periodValue = 0;
  private step = 0;
  private linearCounter = 0;
  private linearReload = 0;
  /** $4000 位 7：控制线性计数器是否暂停。 */
  private control = false;
  private reloadFlag = false;

  readonly length = new LengthCounter();

  reset() {
    this.timer = 0;
    this.periodValue = 0;
    this.step = 0;
    this.linearCounter = 0;
    this.linearReload = 0;
    this.control = false;
    this.reloadFlag = false;
    this.length.reset();
  }

  write(register: number, value: number) {
    switch (register & 3) {
      case 0:
        this.control = (value & 0x80) !== 0;
        this.length.halt = this.control;
        this.linearReload = value & 0x7f;
        break;
      case 2:
        this.periodValue = (this.periodValue & 0x700) | value;
        break;
      case 3:
        this.periodValue = (this.periodValue & 0x0ff) | ((value & 0x07) << 8);
        this.length.load(value);
        this.reloadFlag = true;
        break;
      default:
        break;
    }
  }

  /** 每个 1/4 帧调用一次。 */
  clockLinear() {
    if (this.reloadFlag) {
      this.linearCounter = this.linearReload;
    } else if (this.linearCounter > 0) {
      this.linearCounter--;
    }

    if (!this.control) this.reloadFlag = false;
  }

  tickCpu() {
    if (this.timer === 0) {
      this.timer = this.periodValue;
      // 长度或线性计数器为 0 时序列停住
      if (this.length.active && this.linearCounter > 0) {
        this.step = (this.step + 1) & 0x1f;
      }
    } else {
      this.timer--;
    }
  }

  output(): number {
    if (!this.length.active || this.linearCounter === 0) return 0;
    return TRIANGLE_SEQUENCE[this.step]!;
  }

  saveState(): TriangleChannelState {
    return {
      timer: this.timer,
      periodValue: this.periodValue,
      step: this.step,
      linearCounter: this.linearCounter,
      linearReload: this.linearReload,
      control: this.control,
      reloadFlag: this.reloadFlag,
      length: this.length.saveState(),
    };
  }

  loadState(state: TriangleChannelState): void {
    this.timer = state.timer;
    this.periodValue = state.periodValue;
    this.step = state.step;
    this.linearCounter = state.linearCounter;
    this.linearReload = state.linearReload;
    this.control = state.control;
    this.reloadFlag = state.reloadFlag;
    this.length.loadState(state.length);
  }
}

/** 噪声通道。 */
class NoiseChannel {
  private timer = 0;
  private periodIndex = 0;
  private shortMode = false;
  private lfsr = 1;

  readonly length = new LengthCounter();
  readonly envelope = new Envelope();

  reset() {
    this.timer = 0;
    this.periodIndex = 0;
    this.shortMode = true;
    this.lfsr = 1;
    this.length.reset();
    this.envelope.reset();
  }

  write(register: number, value: number) {
    switch (register & 3) {
      case 0:
        this.length.halt = (value & 0x20) !== 0;
        this.envelope.write(value);
        break;
      case 2:
        this.periodIndex = value & 0x0f;
        this.shortMode = (value & 0x80) !== 0;
        break;
      case 3:
        this.length.load(value);
        this.envelope.start = true;
        break;
      default:
        break;
    }
  }

  tickCpu() {
    if (this.timer === 0) {
      this.timer = (NOISE_PERIODS[this.periodIndex] ?? 4) - 1;

      const bit = this.shortMode ? 6 : 1;
      const feedback = (this.lfsr & 1) ^ ((this.lfsr >> bit) & 1);
      this.lfsr >>= 1;
      if (feedback !== 0) this.lfsr |= 0x4000;
    } else {
      this.timer--;
    }
  }

  output(): number {
    if (!this.length.active) return 0;
    if ((this.lfsr & 1) !== 0) return 0;
    return this.envelope.output();
  }

  saveState(): NoiseChannelState {
    return {
      timer: this.timer,
      periodIndex: this.periodIndex,
      shortMode: this.shortMode,
      lfsr: this.lfsr,
      length: this.length.saveState(),
      envelope: this.envelope.saveState(),
    };
  }

  loadState(state: NoiseChannelState): void {
    this.timer = state.timer;
    this.periodIndex = state.periodIndex;
    this.shortMode = state.shortMode;
    this.lfsr = state.lfsr;
    this.length.loadState(state.length);
    this.envelope.loadState(state.envelope);
  }
}

/** DMC：增量调制采样通道。 */
class DMCChannel {
  irqEnabled = false;
  loop = false;
  rateIndex = 0;
  /** 当前读取地址（$8000-$FFFF 内回卷）。 */
  sampleAddress = 0xc000;
  /** 当前采样长度（字节）。 */
  sampleLength = 1;
  bytesRemaining = 0;

  /** 直接装载的 7 位输出电平。 */
  private outputLevel = 0;
  /** 当前采样字节 / 剩余位数。 */
  private sampleBuffer = 0;
  private bitsRemaining = 0;
  private timer = 0;
  /** 缓冲耗尽后输出保持，直到下一个字节或重新开始。 */
  private silence = true;
  private irq = false;
  /** $4012 写入的地址、$4013 写入的长度；loop 时据此重载。 */
  private addressRegister = 0xc000;
  private lengthRegister = 1;

  get irqPending(): boolean {
    return this.irq;
  }

  clearIrq() {
    this.irq = false;
  }

  reset() {
    this.irqEnabled = false;
    this.loop = false;
    this.rateIndex = 0;
    this.sampleAddress = 0xc000;
    this.sampleLength = 1;
    this.bytesRemaining = 0;
    this.outputLevel = 0;
    this.sampleBuffer = 0;
    this.bitsRemaining = 0;
    this.timer = 0;
    this.silence = true;
    this.irq = false;
    this.addressRegister = 0xc000;
    this.lengthRegister = 1;
  }

  write(register: number, value: number) {
    switch (register & 3) {
      case 0:
        this.irqEnabled = (value & 0x80) !== 0;
        this.loop = (value & 0x40) !== 0;
        this.rateIndex = value & 0x0f;
        if (!this.irqEnabled) this.irq = false;
        break;
      case 1:
        // 直接装载 DAC 电平
        this.outputLevel = value & 0x7f;
        this.silence = false;
        break;
      case 2:
        this.addressRegister = 0xc000 | (value << 6);
        this.sampleAddress = this.addressRegister;
        break;
      case 3:
        this.lengthRegister = (value << 4) | 1;
        this.sampleLength = this.lengthRegister;
        break;
      default:
        break;
    }
  }

  /** $4015 位 4 置 1：如果当前没有播放，重新开始一段采样。 */
  start() {
    if (this.bytesRemaining > 0) return;
    this.sampleAddress = this.addressRegister;
    this.bytesRemaining = this.lengthRegister;
    this.bitsRemaining = 0;
    this.silence = false;
  }

  /** $4015 位 4 清 0：立即停止并静音。 */
  stop() {
    this.bytesRemaining = 0;
    this.bitsRemaining = 0;
    this.silence = true;
  }

  tickCpu(readMemory: (address: number) => number) {
    const period = DMC_RATES[this.rateIndex] ?? 428;
    if (this.timer === 0) {
      this.timer = period - 1;
      this.clock(readMemory);
    } else {
      this.timer--;
    }
  }

  output(): number {
    return this.outputLevel;
  }

  saveState(): DMCChannelState {
    return {
      irqEnabled: this.irqEnabled,
      loop: this.loop,
      rateIndex: this.rateIndex,
      sampleAddress: this.sampleAddress,
      sampleLength: this.sampleLength,
      bytesRemaining: this.bytesRemaining,
      outputLevel: this.outputLevel,
      sampleBuffer: this.sampleBuffer,
      bitsRemaining: this.bitsRemaining,
      timer: this.timer,
      silence: this.silence,
      irq: this.irq,
      addressRegister: this.addressRegister,
      lengthRegister: this.lengthRegister,
    };
  }

  loadState(state: DMCChannelState): void {
    this.irqEnabled = state.irqEnabled;
    this.loop = state.loop;
    this.rateIndex = state.rateIndex;
    this.sampleAddress = state.sampleAddress;
    this.sampleLength = state.sampleLength;
    this.bytesRemaining = state.bytesRemaining;
    this.outputLevel = state.outputLevel;
    this.sampleBuffer = state.sampleBuffer;
    this.bitsRemaining = state.bitsRemaining;
    this.timer = state.timer;
    this.silence = state.silence;
    this.irq = state.irq;
    this.addressRegister = state.addressRegister;
    this.lengthRegister = state.lengthRegister;
  }

  /** 每个 DMC 周期输出一位（增量 ±2）。 */
  private clock(readMemory: (address: number) => number) {
    if (this.bitsRemaining === 0) {
      if (this.bytesRemaining === 0 && this.loop) {
        this.sampleAddress = this.addressRegister;
        this.bytesRemaining = this.lengthRegister;
      }

      if (this.bytesRemaining > 0) {
        this.sampleBuffer = readMemory(this.sampleAddress) & 0xff;
        this.sampleAddress = this.sampleAddress === 0xffff ? 0x8000 : this.sampleAddress + 1;
        this.bytesRemaining--;
        this.bitsRemaining = 8;
        this.silence = false;
      } else {
        this.silence = true;
        if (this.irqEnabled) this.irq = true;
        return;
      }
    }

    if (!this.silence) {
      if ((this.sampleBuffer & 1) !== 0) {
        this.outputLevel = Math.min(127, this.outputLevel + 2);
      } else {
        this.outputLevel = Math.max(0, this.outputLevel - 2);
      }
    }

    this.sampleBuffer >>= 1;
    this.bitsRemaining--;
  }
}

export class APU {
  readonly pulse1 = new PulseChannel(true);
  readonly pulse2 = new PulseChannel(false);
  readonly triangle = new TriangleChannel();
  readonly noise = new NoiseChannel();
  readonly dmc = new DMCChannel();

  /** 输出采样率，宿主可在启动音频前改写（例如跟随 AudioContext）。 */
  sampleRate = 44100;

  /**
   * DMC 取指回调。由 `NES` 接到 CPU 总线上；独立使用 APU 时默认读 0。
   */
  readMemory: (address: number) => number = () => 0;

  /** 是否启用输出级的高通 / 低通模拟滤波（默认开启）。 */
  filtersEnabled = true;

  private readonly filter = new HardwareFilter();

  /** 已推进的 CPU 周期数。 */
  cycles = 0;

  private frameCounter = 0;
  private frameStep = 0;
  private mode5 = false;
  private irqInhibit = false;
  private frameIrq = false;

  private sampleAccumulator = 0;
  private readonly ring = new Float32Array(16384);
  private ringRead = 0;
  private ringWrite = 0;
  private ringCount = 0;

  reset() {
    this.pulse1.reset();
    this.pulse2.reset();
    this.triangle.reset();
    this.noise.reset();
    this.dmc.reset();
    this.cycles = 0;
    this.frameCounter = 0;
    this.frameStep = 0;
    this.mode5 = false;
    this.irqInhibit = false;
    this.frameIrq = false;
    this.sampleAccumulator = 0;
    this.ringRead = 0;
    this.ringWrite = 0;
    this.ringCount = 0;
    this.filter.reset();
  }

  /** 导出 APU 状态；采样环形缓冲属于宿主输出，不进入存档。 */
  saveState(): APUState {
    return {
      pulse1: this.pulse1.saveState(),
      pulse2: this.pulse2.saveState(),
      triangle: this.triangle.saveState(),
      noise: this.noise.saveState(),
      dmc: this.dmc.saveState(),
      cycles: this.cycles,
      frameCounter: this.frameCounter,
      frameStep: this.frameStep,
      mode5: this.mode5,
      irqInhibit: this.irqInhibit,
      frameIrq: this.frameIrq,
      sampleAccumulator: this.sampleAccumulator,
      filter: this.filter.saveState(),
    };
  }

  /** 恢复 APU 状态；环形缓冲清空，避免把旧采样带进新状态。 */
  loadState(state: APUState): void {
    this.pulse1.loadState(state.pulse1);
    this.pulse2.loadState(state.pulse2);
    this.triangle.loadState(state.triangle);
    this.noise.loadState(state.noise);
    this.dmc.loadState(state.dmc);
    this.cycles = state.cycles;
    this.frameCounter = state.frameCounter;
    this.frameStep = state.frameStep;
    this.mode5 = state.mode5;
    this.irqInhibit = state.irqInhibit;
    this.frameIrq = state.frameIrq;
    this.sampleAccumulator = state.sampleAccumulator;
    this.filter.loadState(state.filter);
    this.ringRead = 0;
    this.ringWrite = 0;
    this.ringCount = 0;
  }

  /** 帧序列器 / DMC 触发的 IRQ（电平保持到应答）。 */
  get irqPending(): boolean {
    return this.frameIrq || this.dmc.irqPending;
  }

  /** $4015 状态读取。 */
  readStatus(): number {
    const status =
      (this.pulse1.length.active ? 0x01 : 0) |
      (this.pulse2.length.active ? 0x02 : 0) |
      (this.triangle.length.active ? 0x04 : 0) |
      (this.noise.length.active ? 0x08 : 0) |
      (this.dmc.bytesRemaining > 0 ? 0x10 : 0) |
      (this.frameIrq ? 0x40 : 0);

    this.frameIrq = false; // 读状态清掉帧 IRQ
    this.dmc.clearIrq(); // 一并应答 DMC IRQ
    return status;
  }

  /** $4000-$4013 / $4015 / $4017 写入。 */
  writeRegister(address: number, value: number): void {
    if (address === 0x4015) {
      // 关闭某个声道会立刻把它的长度计数器清零
      if ((value & 0x01) === 0) this.pulse1.length.counter = 0;
      if ((value & 0x02) === 0) this.pulse2.length.counter = 0;
      if ((value & 0x04) === 0) this.triangle.length.counter = 0;
      if ((value & 0x08) === 0) this.noise.length.counter = 0;
      if ((value & 0x10) === 0) {
        this.dmc.stop();
      } else {
        this.dmc.start();
      }
      return;
    }

    if (address === 0x4017) {
      this.mode5 = (value & 0x80) !== 0;
      this.irqInhibit = (value & 0x40) !== 0;
      if (this.irqInhibit) this.frameIrq = false;
      this.frameCounter = 0;
      this.frameStep = 0;
      // 5 步模式会立刻触发一次 1/4 帧
      if (this.mode5) this.clockQuarterFrame();
      return;
    }

    if (address >= 0x4000 && address <= 0x4003) {
      this.pulse1.write(address - 0x4000, value);
      return;
    }
    if (address >= 0x4004 && address <= 0x4007) {
      this.pulse2.write(address - 0x4004, value);
      return;
    }
    if (address >= 0x4008 && address <= 0x400b) {
      if (address === 0x4008) this.triangle.write(0, value);
      if (address === 0x400a) this.triangle.write(2, value);
      if (address === 0x400b) this.triangle.write(3, value);
      return;
    }
    if (address >= 0x400c && address <= 0x400f) {
      if (address === 0x400c) this.noise.write(0, value);
      if (address === 0x400e) this.noise.write(2, value);
      if (address === 0x400f) this.noise.write(3, value);
      return;
    }
    if (address >= 0x4010 && address <= 0x4013) {
      this.dmc.write(address - 0x4010, value);
    }
  }

  /** 推进 cpuCycles 个 CPU 周期，并按需生成采样。 */
  tick(cpuCycles: number) {
    if (this.filter.sampleRate !== this.sampleRate) this.filter.setSampleRate(this.sampleRate);
    const cyclesPerSample = CPU_HZ / this.sampleRate;

    for (let i = 0; i < cpuCycles; i++) {
      this.cycles++;
      this.pulse1.tickCpu();
      this.pulse2.tickCpu();
      this.triangle.tickCpu();
      this.noise.tickCpu();
      this.dmc.tickCpu(this.readMemory);

      this.frameCounter++;
      if (this.frameCounter >= FRAME_STEP_CYCLES) {
        this.frameCounter -= FRAME_STEP_CYCLES;
        this.clockFrameSequencer();
      }

      this.sampleAccumulator += 1;
      if (this.sampleAccumulator >= cyclesPerSample) {
        this.sampleAccumulator -= cyclesPerSample;
        const mixed = this.mix();
        this.pushSample(this.filtersEnabled ? this.filter.process(mixed) : mixed);
      }
    }
  }

  /** 取出自上次调用以来生成的采样。 */
  drainSamples(): Float32Array {
    if (this.ringCount === 0) return EMPTY_SAMPLES;

    const out = new Float32Array(this.ringCount);
    for (let i = 0; i < this.ringCount; i++) {
      out[i] = this.ring[(this.ringRead + i) & (this.ring.length - 1)]!;
    }

    this.ringRead = (this.ringRead + this.ringCount) & (this.ring.length - 1);
    this.ringCount = 0;
    return out;
  }

  /** 线性混音（nesdev 的 pulse / TND 公式）。 */
  private mix(): number {
    const pulse = this.pulse1.output() + this.pulse2.output();
    const tnd =
      this.triangle.output() / 8227 + this.noise.output() / 12241 + this.dmc.output() / 22638;

    const pulseOut = pulse === 0 ? 0 : 95.88 / (8128 / pulse + 100);
    const tndOut = tnd === 0 ? 0 : 159.79 / (1 / tnd + 100);

    // 留 20% 余量，避免多声道叠加时削顶
    return Math.min(1, (pulseOut + tndOut) * 0.8);
  }

  private pushSample(value: number) {
    if (this.ringCount >= this.ring.length) {
      // 消费端太慢：丢掉最旧的一半，避免整体错位
      this.ringRead = (this.ringRead + this.ring.length / 2) & (this.ring.length - 1);
      this.ringCount = this.ring.length / 2;
    }

    this.ring[this.ringWrite] = value;
    this.ringWrite = (this.ringWrite + 1) & (this.ring.length - 1);
    this.ringCount++;
  }

  private clockFrameSequencer() {
    if (this.mode5) {
      switch (this.frameStep) {
        case 0:
          this.clockQuarterFrame();
          break;
        case 1:
          this.clockQuarterFrame();
          this.clockHalfFrame();
          break;
        case 4:
          this.clockQuarterFrame();
          this.clockHalfFrame();
          break;
        default:
          break;
      }
      this.frameStep = (this.frameStep + 1) % 5;
      return;
    }

    switch (this.frameStep) {
      case 0:
        this.clockQuarterFrame();
        break;
      case 1:
        this.clockQuarterFrame();
        this.clockHalfFrame();
        break;
      case 2:
        this.clockQuarterFrame();
        break;
      case 3:
        this.clockQuarterFrame();
        this.clockHalfFrame();
        if (!this.irqInhibit) this.frameIrq = true;
        break;
      default:
        break;
    }
    this.frameStep = (this.frameStep + 1) % 4;
  }

  /** 1/4 帧：包络与三角线性计数器。 */
  private clockQuarterFrame() {
    this.pulse1.envelope.clock();
    this.pulse2.envelope.clock();
    this.noise.envelope.clock();
    this.triangle.clockLinear();
  }

  /** 1/2 帧：长度计数器与扫频。 */
  private clockHalfFrame() {
    this.pulse1.length.clock();
    this.pulse2.length.clock();
    this.triangle.length.clock();
    this.noise.length.clock();
    this.pulse1.clockSweep();
    this.pulse2.clockSweep();
  }
}

const EMPTY_SAMPLES = new Float32Array(0);
