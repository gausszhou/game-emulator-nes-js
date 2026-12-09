import { describe, expect, it } from "vitest";
import { APU, NES } from "../src/index";
import { buildRom } from "./helpers/rom";

/** 配好 1 号脉冲：50% 占空比、常量音量 15、长度计数器暂停。 */
function setupPulse(apu: APU) {
  apu.writeRegister(0x4015, 0x01); // 开启脉冲 1
  apu.writeRegister(0x4000, 0xbf); // 占空比 2 / 常量音量 15 / 长度暂停
  apu.writeRegister(0x4002, 0x20); // 周期低字节
  apu.writeRegister(0x4003, 0x00); // 周期高字节 + 装载长度
}

describe("APU / 方波通道", () => {
  it("配置后输出在 0 与音量之间摆动", () => {
    const apu = new APU();
    setupPulse(apu);

    const values = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      apu.pulse1.tickCpu();
      values.add(apu.pulse1.output());
    }

    expect([...values].sort((a, b) => a - b)).toEqual([0, 15]);
  });

  it("长度计数器归零后输出静音", () => {
    const apu = new APU();
    apu.writeRegister(0x4015, 0x01);
    apu.writeRegister(0x4000, 0x9f); // 常量音量 15，但**不**暂停长度计数
    apu.writeRegister(0x4002, 0x20);
    apu.writeRegister(0x4003, 0x00); // 长度 = 10

    expect(apu.pulse1.length.active).toBe(true);

    // 每个半帧（14914 CPU 周期）减一，跑满 10 次
    apu.tick(14914 * 11);

    expect(apu.pulse1.length.active).toBe(false);
    expect(apu.pulse1.output()).toBe(0);
  });

  it("周期小于 8 时被静音（扫频规则的边界）", () => {
    const apu = new APU();
    apu.writeRegister(0x4015, 0x01);
    apu.writeRegister(0x4000, 0xbf);
    apu.writeRegister(0x4002, 0x04); // 周期 4 < 8
    apu.writeRegister(0x4003, 0x00);

    for (let i = 0; i < 100; i++) apu.pulse1.tickCpu();
    expect(apu.pulse1.output()).toBe(0);
  });

  it("扫频让周期变长", () => {
    const apu = new APU();
    apu.writeRegister(0x4015, 0x01);
    apu.writeRegister(0x4000, 0xbf);
    apu.writeRegister(0x4001, 0x81); // 使能扫频，shift=1，正向
    apu.writeRegister(0x4002, 0x40);
    apu.writeRegister(0x4003, 0x00);

    apu.pulse1.clockSweep();
    // 目标 = 0x40 + (0x40 >> 1) = 0x60
    expect((apu.pulse1 as unknown as { periodValue: number }).periodValue).toBe(0x60);
  });
});

describe("APU / 三角波与噪声", () => {
  it("三角波在线性计数器归零后静音", () => {
    const apu = new APU();
    apu.writeRegister(0x4015, 0x04); // 开启三角波
    // 控制位保持 0，线性计数器才会真正递减（置 1 时会持续重载）
    apu.writeRegister(0x4008, 0x01); // 线性重载值 1
    apu.writeRegister(0x400a, 0x20);
    apu.writeRegister(0x400b, 0x00);

    apu.triangle.clockLinear();
    expect(apu.triangle.output()).toBeGreaterThan(0);

    apu.triangle.clockLinear(); // 归零
    expect(apu.triangle.output()).toBe(0);
  });

  it("噪声 LFSR 会输出两种电平", () => {
    const apu = new APU();
    apu.writeRegister(0x4015, 0x08);
    apu.writeRegister(0x400c, 0x3f); // 常量音量 15，长度暂停
    apu.writeRegister(0x400e, 0x00);
    apu.writeRegister(0x400f, 0x08);

    const values = new Set<number>();
    for (let i = 0; i < 5000; i++) {
      apu.noise.tickCpu();
      values.add(apu.noise.output());
    }

    expect(values.has(0)).toBe(true);
    expect(values.has(15)).toBe(true);
  });
});

describe("APU / 帧序列器与状态寄存器", () => {
  it("$4015 反映各声道的长度计数器状态", () => {
    const apu = new APU();
    expect(apu.readStatus() & 0x0f).toBe(0);

    setupPulse(apu);
    expect(apu.readStatus() & 0x01).toBe(0x01);

    apu.writeRegister(0x4015, 0x00); // 关闭全部声道
    expect(apu.readStatus() & 0x01).toBe(0);
  });

  it("4 步模式在序列末尾置帧 IRQ，读 $4015 清除", () => {
    const apu = new APU();
    apu.writeRegister(0x4017, 0x00); // 4 步、允许 IRQ

    apu.tick(7457 * 4 + 10);
    expect(apu.irqPending).toBe(true);

    apu.readStatus();
    expect(apu.irqPending).toBe(false);
  });

  it("$4017 位 6 抑制帧 IRQ", () => {
    const apu = new APU();
    apu.writeRegister(0x4017, 0x40); // 4 步、抑制 IRQ

    apu.tick(7457 * 8);
    expect(apu.irqPending).toBe(false);
  });
});

describe("APU / 采样输出", () => {
  it("按 44.1kHz 生成采样", () => {
    const apu = new APU();
    apu.sampleRate = 44100;

    apu.tick(178977); // 0.1 秒
    const samples = apu.drainSamples();

    expect(samples.length).toBeGreaterThan(4300);
    expect(samples.length).toBeLessThan(4500);
  });

  it("采样率可跟随 AudioContext（48kHz）", () => {
    const apu = new APU();
    apu.sampleRate = 48000;

    apu.tick(178977);
    const samples = apu.drainSamples();

    expect(samples.length).toBeGreaterThan(4700);
    expect(samples.length).toBeLessThan(4900);
  });

  it("全静音时输出恒为 0", () => {
    const apu = new APU();
    apu.tick(4096);

    const samples = apu.drainSamples();
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.every((value) => value === 0)).toBe(true);
  });

  it("drain 之后缓冲清空，混音结果不超过 1", () => {
    const apu = new APU();
    setupPulse(apu);
    apu.writeRegister(0x4015, 0x0f);
    apu.writeRegister(0x4008, 0xff);
    apu.writeRegister(0x400a, 0x20);
    apu.writeRegister(0x400b, 0x00);

    apu.tick(20000);
    const samples = apu.drainSamples();
    expect(samples.length).toBeGreaterThan(0);
    expect(Math.max(...samples)).toBeLessThanOrEqual(1);

    expect(apu.drainSamples().length).toBe(0);
  });
});

/** 一段只做一件事的程序：把 1 号脉冲设成给定周期并一直发声。 */
function buildToneRom(periodLow: number, periodHigh = 0x00): Uint8Array {
  const rom = buildRom({ prgUnits: 1, chrUnits: 1, chrFill: 0x00 });
  const prg = 16;

  const code = [
    0xa9, 0x01, 0x8d, 0x15, 0x40, // LDA #$01 ; STA $4015  开启脉冲 1
    0xa9, 0xbf, 0x8d, 0x00, 0x40, // LDA #$BF ; STA $4000  50% 占空比、常量音量 15、长度暂停
    0xa9, periodLow, 0x8d, 0x02, 0x40, // LDA #lo ; STA $4002
    0xa9, periodHigh, 0x8d, 0x03, 0x40, // LDA #hi ; STA $4003
    0x4c, 0x14, 0x80, // JMP $8014            原地循环
  ];
  rom.set(code, prg);

  for (const offset of [0x3ffa, 0x3ffc, 0x3ffe]) {
    rom[prg + offset] = 0x00;
    rom[prg + offset + 1] = 0x80;
  }

  return rom;
}

/** 统计采样里向上穿过阈值的次数，用来反推方波频率。 */
function countRisingEdges(samples: Float32Array, threshold: number): number {
  let edges = 0;
  let above = false;

  for (const sample of samples) {
    const nowAbove = sample > threshold;
    if (nowAbove && !above) edges++;
    above = nowAbove;
  }

  return edges;
}

describe("APU / 端到端：程序编程的音高", () => {
  it("编程周期 253 的方波在采样里约为 440Hz", () => {
    const nes = new NES();
    nes.loadROM(buildToneRom(0xfd));
    nes.apu.sampleRate = 44100;

    // 前两帧留给程序启动，之后开始统计
    for (let i = 0; i < 2; i++) {
      nes.runFrame();
      nes.apu.drainSamples();
    }

    const chunks: Float32Array[] = [];
    for (let i = 0; i < 58; i++) {
      nes.runFrame();
      chunks.push(nes.apu.drainSamples());
    }

    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const samples = new Float32Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      samples.set(chunk, offset);
      offset += chunk.length;
    }

    expect(Math.max(...samples)).toBeGreaterThan(0.05);

    const seconds = samples.length / 44100;
    const frequency = countRisingEdges(samples, 0.05) / seconds;

    // 理论值：1789773 / (16 * (253 + 1)) ≈ 440.3 Hz
    expect(frequency).toBeGreaterThan(438);
    expect(frequency).toBeLessThan(443);
  });
});
