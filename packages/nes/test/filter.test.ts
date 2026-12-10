import { describe, expect, it } from "vitest";
import { APU } from "../src/index";
import { HardwareFilter } from "../src/processor/AudioFilter";

const SAMPLE_RATE = 44100;

function sine(frequency: number, seconds: number): Float32Array {
  const length = Math.round(SAMPLE_RATE * seconds);
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    samples[i] = Math.sin((2 * Math.PI * frequency * i) / SAMPLE_RATE);
  }
  return samples;
}

function rms(samples: Float32Array, skip = 0): number {
  let sum = 0;
  let count = 0;
  for (let i = skip; i < samples.length; i++) {
    sum += samples[i]! * samples[i]!;
    count++;
  }
  return Math.sqrt(sum / count);
}

describe("APU / 硬件模拟滤波器", () => {
  it("高通滤掉直流偏置", () => {
    const filter = new HardwareFilter();
    filter.setSampleRate(SAMPLE_RATE);

    let output = 0;
    for (let i = 0; i < SAMPLE_RATE * 2; i++) {
      output = filter.process(1);
    }

    expect(Math.abs(output)).toBeLessThan(0.01);
  });

  it("低通让 20kHz 比 1kHz 明显衰减", () => {
    const filter = new HardwareFilter();
    filter.setSampleRate(SAMPLE_RATE);

    const low = sine(1000, 0.5).map((value) => filter.process(value));
    filter.reset();
    const high = sine(20000, 0.5).map((value) => filter.process(value));

    // 跳过起始瞬态再比 RMS
    const lowRms = rms(Float32Array.from(low), 2000);
    const highRms = rms(Float32Array.from(high), 2000);

    expect(highRms).toBeLessThan(lowRms * 0.85);
  });

  it("reset 清空滤波器状态", () => {
    const filter = new HardwareFilter();
    filter.setSampleRate(SAMPLE_RATE);

    for (let i = 0; i < 100; i++) filter.process(1);
    filter.reset();

    expect(filter.process(0)).toBe(0);
  });

  it("APU 默认启用滤波，能消掉方波的直流分量", () => {
    const setup = (apu: APU) => {
      apu.writeRegister(0x4015, 0x01);
      apu.writeRegister(0x4000, 0xbf);
      apu.writeRegister(0x4002, 0x20);
      apu.writeRegister(0x4003, 0x00);
    };

    const raw = new APU();
    raw.filtersEnabled = false;
    setup(raw);
    raw.tick(SAMPLE_RATE * 2); // 约 0.05 秒

    const filtered = new APU();
    setup(filtered);
    filtered.tick(SAMPLE_RATE * 2);

    const mean = (samples: Float32Array) => {
      let sum = 0;
      for (const value of samples) sum += value;
      return sum / samples.length;
    };

    const rawMean = mean(raw.drainSamples());
    const filteredMean = mean(filtered.drainSamples());

    expect(Math.abs(rawMean)).toBeGreaterThan(0.02);
    expect(Math.abs(filteredMean)).toBeLessThan(0.01);
  });
});
