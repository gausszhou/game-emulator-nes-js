import { describe, expect, it } from "vitest";
import { NES } from "../src/index";
import { buildRom } from "./helpers/rom";

type PPU = NES["ppu"];

/** flags6 的 bit0 是镜像方式，bit3 是四屏。 */
function createNES(flags6: number): NES {
  const nes = new NES();
  nes.loadROM(buildRom({ prgUnits: 1, chrUnits: 0, flags6 }));
  return nes;
}

function writeVram(ppu: PPU, address: number, value: number) {
  ppu.writeRegister(6, (address >> 8) & 0x3f);
  ppu.writeRegister(6, address & 0xff);
  ppu.writeRegister(7, value);
}

/** 名称表读取有缓冲，读同一个地址两次才拿到真实字节。 */
function readVram(ppu: PPU, address: number): number {
  ppu.writeRegister(6, (address >> 8) & 0x3f);
  ppu.writeRegister(6, address & 0xff);
  ppu.readRegister(7);
  ppu.writeRegister(6, (address >> 8) & 0x3f);
  ppu.writeRegister(6, address & 0xff);
  return ppu.readRegister(7);
}

describe("PPU / 名称表镜像", () => {
  it("水平镜像：$2000/$2400 同页，$2800/$2C00 同页", () => {
    const nes = createNES(0x00);
    const ppu = nes.ppu;

    writeVram(ppu, 0x2000, 0x11);
    writeVram(ppu, 0x2800, 0x22);

    expect(readVram(ppu, 0x2400)).toBe(0x11);
    expect(readVram(ppu, 0x2c00)).toBe(0x22);
    expect(readVram(ppu, 0x2000)).toBe(0x11);
    expect(readVram(ppu, 0x2800)).toBe(0x22);
  });

  it("垂直镜像：$2000/$2800 同页，$2400/$2C00 同页", () => {
    const nes = createNES(0x01);
    const ppu = nes.ppu;

    writeVram(ppu, 0x2000, 0x33);
    writeVram(ppu, 0x2400, 0x44);

    expect(readVram(ppu, 0x2800)).toBe(0x33);
    expect(readVram(ppu, 0x2c00)).toBe(0x44);
    expect(readVram(ppu, 0x2000)).toBe(0x33);
    expect(readVram(ppu, 0x2400)).toBe(0x44);
  });

  it("四屏镜像：四个名称表各自独立", () => {
    const nes = createNES(0x08);
    const ppu = nes.ppu;

    writeVram(ppu, 0x2000, 0x01);
    writeVram(ppu, 0x2400, 0x02);
    writeVram(ppu, 0x2800, 0x03);
    writeVram(ppu, 0x2c00, 0x04);

    expect(readVram(ppu, 0x2000)).toBe(0x01);
    expect(readVram(ppu, 0x2400)).toBe(0x02);
    expect(readVram(ppu, 0x2800)).toBe(0x03);
    expect(readVram(ppu, 0x2c00)).toBe(0x04);
  });

  it("$3000-$3EFF 是 $2000-$2EFF 的镜像", () => {
    const nes = createNES(0x00);
    const ppu = nes.ppu;

    writeVram(ppu, 0x2000, 0x55);
    expect(readVram(ppu, 0x3000)).toBe(0x55);
  });
});
