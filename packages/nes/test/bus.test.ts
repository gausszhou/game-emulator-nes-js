import { describe, expect, it } from "vitest";
import { Bus } from "../src/Bus";
import { Cartridge } from "../src/device/Cartridge";
import { Controller } from "../src/device/Controller";
import { createMapper } from "../src/mapper/factory";
import { APU } from "../src/processor/APU";
import { PPU } from "../src/processor/PPU";
import { buildRom } from "./helpers/rom";

function createBus(rom?: Uint8Array) {
  const ppu = new PPU();
  const apu = new APU();
  const controllers = [new Controller(), new Controller()];
  const bus = new Bus(ppu, apu, controllers);

  let cartridge: Cartridge | null = null;
  if (rom) {
    cartridge = new Cartridge(rom);
    bus.loadCartridge(cartridge, createMapper(cartridge));
  }

  return { bus, controllers, cartridge };
}

describe("Bus / CPU 内存映射", () => {
  it("2KB RAM 在 $0000-$1FFF 内镜像四次", () => {
    const { bus } = createBus(buildRom());
    bus.write(0x0000, 0x42);
    expect(bus.read(0x0800)).toBe(0x42);
    expect(bus.read(0x1000)).toBe(0x42);
    expect(bus.read(0x1800)).toBe(0x42);

    bus.write(0x07ff, 0x7f);
    expect(bus.read(0x1fff)).toBe(0x7f);
  });

  it("16KB PRG 在 $8000-$FFFF 内镜像两次", () => {
    const { bus } = createBus(buildRom({ prgUnits: 1, prgFill: 0xc3 }));
    expect(bus.read(0x8000)).toBe(0xc3);
    expect(bus.read(0xc000)).toBe(0xc3);
    expect(bus.read(0xffff)).toBe(0xc3);
  });

  it("32KB PRG 上下各 16KB 相互独立", () => {
    const rom = buildRom({ prgUnits: 2 });
    rom.fill(0x11, 16, 16 + 0x4000);
    rom.fill(0x22, 16 + 0x4000, 16 + 0x8000);
    const { bus } = createBus(rom);

    expect(bus.read(0x8000)).toBe(0x11);
    expect(bus.read(0xbfff)).toBe(0x11);
    expect(bus.read(0xc000)).toBe(0x22);
    expect(bus.read(0xffff)).toBe(0x22);
  });

  it("$6000-$7FFF 映射到卡带 PRG RAM", () => {
    const { bus, cartridge } = createBus(buildRom());
    bus.write(0x6000, 0x99);
    expect(bus.read(0x6000)).toBe(0x99);
    expect(cartridge?.readPrgRam(0x6000)).toBe(0x99);
  });

  it("手柄通过 $4016 strobe 移位读取", () => {
    const { bus, controllers } = createBus(buildRom());
    const pad = controllers[0];
    if (!pad) throw new Error("缺少 1P 手柄");
    pad.state = 0b0000_0011; // A + B

    bus.write(0x4016, 1); // strobe 拉高：持续输出 A
    expect(bus.read(0x4016)).toBe(1);
    expect(bus.read(0x4016)).toBe(1);

    bus.write(0x4016, 0); // 解锁并开始移位
    expect(bus.read(0x4016)).toBe(1); // A
    expect(bus.read(0x4016)).toBe(1); // B
    expect(bus.read(0x4016)).toBe(0); // SELECT
  });

  it("未装载卡带时 PRG 区读 0", () => {
    const { bus } = createBus();
    expect(bus.read(0x8000)).toBe(0);
    expect(bus.read(0xffff)).toBe(0);
  });

  it("遇到暂不支持的 mapper 会明确报错", () => {
    const cartridge = new Cartridge(buildRom({ flags6: 0x90 })); // mapper 9（MMC2，未实现）
    expect(() => createMapper(cartridge)).toThrow(/暂不支持/);
  });
});
