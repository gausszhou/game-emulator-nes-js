import { describe, expect, it } from "vitest";
import { NES, type NESState } from "../src/index";
import { buildRom } from "./helpers/rom";

/** 一个极简 ROM：PRG RAM 里的 JMP 自循环，CPU 不碰 NMI。 */
function createNes(withChrRam = false) {
  const nes = new NES();
  nes.loadROM(buildRom({ prgUnits: 2, chrUnits: withChrRam ? 0 : 1 }));

  // JMP $6000 写在 PRG RAM 里
  nes.bus.write(0x6000, 0x4c);
  nes.bus.write(0x6001, 0x00);
  nes.bus.write(0x6002, 0x60);

  nes.cpu.PC = 0x6000;
  nes.cpu.SP = 0xfd;
  nes.cpu.P = 0x24;
  nes.cpu.cycles = 0;

  // 铺一块不透明背景 + 一个精灵，让 PPU 状态不是全 0
  const ppu = nes.ppu;
  ppu.writeRegister(6, 0x3f);
  ppu.writeRegister(6, 0x00);
  ppu.writeRegister(7, 0x0f);
  ppu.writeRegister(6, 0x3f);
  ppu.writeRegister(6, 0x01);
  ppu.writeRegister(7, 0x22);
  ppu.writeRegister(6, 0x20);
  ppu.writeRegister(6, 0x00);
  for (let i = 0; i < 64; i++) ppu.writeRegister(7, 0x00);
  ppu.writeRegister(3, 0);
  for (const byte of [49, 1, 0x00, 30]) ppu.writeRegister(4, byte);
  ppu.writeRegister(0, 0x00);
  ppu.writeRegister(1, 0x1e);

  return nes;
}

/** 帧缓冲哈希，用来比较两条时间线是否完全一致。 */
function hash(buffer: Uint32Array): number {
  let value = 0x811c9dc5;
  for (const pixel of buffer) {
    value ^= pixel;
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

describe("核心存档状态", () => {
  it("JSON 往返后恢复，继续运行与原时间线逐像素一致", () => {
    const nes = createNes();
    for (let i = 0; i < 2; i++) nes.runFrame();

    const saved = nes.saveState();
    const json = JSON.stringify(saved);
    const restored = JSON.parse(json) as NESState;

    for (let i = 0; i < 3; i++) nes.runFrame();
    const expectedHash = hash(nes.frameBuffer);
    const expectedState = nes.saveState();

    nes.loadState(restored);
    for (let i = 0; i < 3; i++) nes.runFrame();

    expect(hash(nes.frameBuffer)).toBe(expectedHash);
    expect(JSON.parse(JSON.stringify(nes.saveState()))).toEqual(
      JSON.parse(JSON.stringify(expectedState)),
    );
  });

  it("恢复 PRG RAM 与 CHR RAM", () => {
    const nes = createNes(true);
    const cartridge = nes.cartridge!;

    cartridge.prgRam[0] = 0x12;
    cartridge.prgRam[0x1fff] = 0x34;
    cartridge.chr[0] = 0x56;
    cartridge.chr[0x1fff] = 0x78;

    const state = JSON.parse(JSON.stringify(nes.saveState())) as NESState;

    cartridge.prgRam.fill(0);
    cartridge.chr.fill(0);
    nes.loadState(state);

    expect(cartridge.prgRam[0]).toBe(0x12);
    expect(cartridge.prgRam[0x1fff]).toBe(0x34);
    expect(cartridge.chr[0]).toBe(0x56);
    expect(cartridge.chr[0x1fff]).toBe(0x78);
  });

  it("恢复 MMC1 的 PRG bank 寄存器", () => {
    const nes = new NES();
    nes.loadROM(buildRom({ prgUnits: 4, chrUnits: 1, flags6: 0x10 })); // MMC1

    const prg = nes.cartridge!.prgRom;
    prg[0x0000] = 0x11;
    prg[0x4000] = 0x22;
    prg[0x8000] = 0x33;
    prg[0xc000] = 0x44;

    const writeSerial = (value: number) => {
      for (let bit = 0; bit < 5; bit++) nes.bus.write(0xe000, (value >> bit) & 1);
    };

    writeSerial(1); // PRG bank = 1
    expect(nes.bus.mapper!.readCpu(0x8000)).toBe(0x22);

    const state = JSON.parse(JSON.stringify(nes.saveState())) as NESState;
    writeSerial(2); // PRG bank = 2
    expect(nes.bus.mapper!.readCpu(0x8000)).toBe(0x33);

    nes.loadState(state);
    expect(nes.bus.mapper!.readCpu(0x8000)).toBe(0x22);
  });

  it("恢复两个手柄的按键与移位状态", () => {
    const nes = createNes();
    nes.controllers[0]!.state = 0x81;
    nes.controllers[1]!.state = 0x42;
    nes.controllers[1]!.strobe = true;
    nes.controllers[1]!.index = 3;

    const state = JSON.parse(JSON.stringify(nes.saveState())) as NESState;
    nes.controllers[0]!.state = 0;
    nes.controllers[1]!.state = 0;
    nes.controllers[1]!.strobe = false;
    nes.controllers[1]!.index = 0;

    nes.loadState(state);

    expect(nes.controllers[0]!.state).toBe(0x81);
    expect(nes.controllers[1]!.state).toBe(0x42);
    expect(nes.controllers[1]!.strobe).toBe(true);
    expect(nes.controllers[1]!.index).toBe(3);
  });

  it("拒绝未知版本与损坏的 PRG RAM 尺寸", () => {
    const nes = createNes();
    const state = JSON.parse(JSON.stringify(nes.saveState())) as NESState;

    expect(() => nes.loadState({ ...state, version: 99 })).toThrow(/存档版本/);
    expect(() =>
      nes.loadState({
        ...state,
        cartridge: { ...state.cartridge, prgRam: [1, 2, 3] },
      }),
    ).toThrow(/PRG RAM/);
  });
});
