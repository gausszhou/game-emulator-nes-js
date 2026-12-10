import { describe, expect, it } from "vitest";
import { NES } from "../src/index";
import { buildRom } from "./helpers/rom";

describe("@gausszhou/nes", () => {
  it("能在无 DOM 环境下实例化", () => {
    const nes = new NES();
    expect(nes.controllers).toHaveLength(2);
    expect(nes.cartridge).toBeNull();
  });

  it("帧缓冲尺寸为 256×240", () => {
    const nes = new NES();
    expect(nes.frameBuffer).toHaveLength(256 * 240);
  });

  it("控制器按硬件位序移位读取", () => {
    const nes = new NES();
    const controller = nes.controllers[0];
    if (!controller) throw new Error("缺少 1P 手柄");

    controller.state = 0b0000_0001; // A
    const bits = Array.from({ length: 9 }, () => controller.read());
    expect(bits.slice(0, 8)).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("复位", () => {
  it("重新装载 ROM 会清空 PPU 寄存器，避免上一次游戏的滚动残留", () => {
    const nes = new NES();
    nes.loadROM(buildRom());

    nes.ppu.writeRegister(0, 0x90);
    nes.ppu.writeRegister(1, 0x1e);
    nes.ppu.writeRegister(3, 0x20);
    nes.ppu.v = 0x1234;
    nes.ppu.scanline = 100;
    nes.ppu.dot = 50;

    nes.loadROM(buildRom());

    expect(nes.ppu.ctrl).toBe(0);
    expect(nes.ppu.mask).toBe(0);
    expect(nes.ppu.status).toBe(0);
    expect(nes.ppu.oamAddr).toBe(0);
    expect(nes.ppu.v).toBe(0);
    expect(nes.ppu.scanline).toBe(0);
    expect(nes.ppu.dot).toBe(0);
  });
});
