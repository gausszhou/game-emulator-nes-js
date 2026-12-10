import { describe, expect, it } from "vitest";
import { APU, NES } from "../src/index";
import { buildRom } from "./helpers/rom";

/** 用内存回调喂一段采样，避免依赖真实 ROM。 */
function createApu(sample: number[] = [0xff, 0x00, 0xff, 0x00]) {
  const apu = new APU();
  const memory = new Uint8Array(0x10000);
  memory.set(sample, 0xc000);
  apu.readMemory = (address) => memory[address] ?? 0;
  return { apu, memory };
}

/** 配置 DMC：地址 $C000、长度 1 字节，然后开启通道。 */
function startDmc(apu: APU, control = 0x0f) {
  apu.writeRegister(0x4010, control);
  apu.writeRegister(0x4012, 0x00); // $C000
  apu.writeRegister(0x4013, 0x00); // 1 字节
  apu.writeRegister(0x4015, 0x10);
}

describe("APU / DMC 采样播放", () => {
  it("从内存取指并按位增量输出电平", () => {
    const { apu } = createApu([0xff]);
    startDmc(apu);

    expect(apu.readStatus() & 0x10).toBe(0x10); // 采样进行中

    apu.tick(54 * 8); // 8 位 × rate 15 的周期
    expect(apu.dmc.output()).toBeGreaterThan(0);

    // 只有一个字节，播完后 $4015 位 4 清零
    expect(apu.readStatus() & 0x10).toBe(0);
  });

  it("$4011 可以直接装载 7 位输出电平", () => {
    const { apu } = createApu();

    apu.writeRegister(0x4011, 0x40);
    expect(apu.dmc.output()).toBe(0x40);
  });

  it("采样结束且 IRQ 使能时挂起 IRQ，读 $4015 应答", () => {
    const { apu } = createApu([0xff]);
    startDmc(apu, 0x8f); // IRQ 使能 + rate 15

    apu.tick(54 * 10);
    expect(apu.irqPending).toBe(true);

    apu.readStatus();
    expect(apu.irqPending).toBe(false);
  });

  it("loop 模式循环播放且不产生 IRQ", () => {
    const { apu } = createApu([0xff, 0x00]);
    startDmc(apu, 0xcf); // loop + IRQ 使能 + rate 15

    apu.tick(54 * 8 * 5);
    expect(apu.irqPending).toBe(false);
    expect(apu.dmc.output()).toBeGreaterThan(0);
  });

  it("关闭 $4015 位 4 会立即停止采样", () => {
    const { apu } = createApu([0xff]);
    startDmc(apu);
    apu.tick(54 * 2);

    apu.writeRegister(0x4015, 0x00);
    expect(apu.dmc.bytesRemaining).toBe(0);
    expect(apu.readStatus() & 0x10).toBe(0);
  });

  it("NES 把 DMC 取指接到 CPU 总线，能读到 PRG ROM", () => {
    const nes = new NES();
    nes.loadROM(buildRom({ prgFill: 0xff }));

    startDmc(nes.apu);
    nes.apu.tick(54 * 8);

    expect(nes.apu.dmc.output()).toBeGreaterThan(0);
    expect(nes.apu.dmc.sampleAddress).toBe(0xc001);
  });
});
