import { describe, expect, it } from "vitest";
import { NES } from "../src/index";
import { buildRom } from "./helpers/rom";

/** flags6 的 bit1 是电池存档标记。 */
function createNES(withBattery: boolean): NES {
  const nes = new NES();
  nes.loadROM(buildRom({ prgUnits: 2, chrUnits: 1, flags6: withBattery ? 0x02 : 0x00 }));
  return nes;
}

describe("电池存档", () => {
  it("头部 bit1 决定是否带电池", () => {
    expect(createNES(true).cartridge?.hasBattery).toBe(true);
    expect(createNES(false).cartridge?.hasBattery).toBe(false);
  });

  it("带电池的卡带能导出并恢复 PRG RAM", () => {
    const nes = createNES(true);
    nes.bus.write(0x6010, 0x42);
    nes.bus.write(0x7fff, 0x99);

    const saved = nes.getBatteryData();
    expect(saved).not.toBeNull();
    expect(saved!.length).toBe(0x2000);
    expect(saved![0x10]).toBe(0x42);
    expect(saved![0x1fff]).toBe(0x99);

    // 换一盘全新的卡带，把存档灌回去
    const restored = createNES(true);
    restored.setBatteryData(saved!);
    expect(restored.bus.read(0x6010)).toBe(0x42);
    expect(restored.bus.read(0x7fff)).toBe(0x99);
  });

  it("没有电池的卡带不导出、也不接受写入", () => {
    const nes = createNES(false);
    expect(nes.getBatteryData()).toBeNull();

    nes.bus.write(0x6010, 0x42);
    nes.setBatteryData(new Uint8Array(0x2000).fill(0xff));
    expect(nes.bus.read(0x6010)).toBe(0x42); // 数据没被改动
  });

  it("导入超长数据时只取前 8 KB", () => {
    const nes = createNES(true);
    const oversized = new Uint8Array(0x3000);
    oversized.fill(0x7e);
    nes.setBatteryData(oversized);
    expect(nes.bus.read(0x6000)).toBe(0x7e);
    expect(nes.bus.read(0x7fff)).toBe(0x7e);
  });
});
