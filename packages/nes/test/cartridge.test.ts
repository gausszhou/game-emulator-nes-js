import { describe, expect, it } from "vitest";
import { Cartridge, Mirroring } from "../src/device/Cartridge";
import { buildRom } from "./helpers/rom";

describe("Cartridge / iNES 头部解析", () => {
  it("解析 32KB PRG + 8KB CHR 的 NROM", () => {
    const cart = new Cartridge(buildRom());
    expect(cart.mapperId).toBe(0);
    expect(cart.prgRom).toHaveLength(0x8000);
    expect(cart.chr).toHaveLength(0x2000);
    expect(cart.hasChrRam).toBe(false);
    expect(cart.mirroring).toBe(Mirroring.Horizontal);
  });

  it("flags6 bit0 = 1 表示垂直镜像", () => {
    expect(new Cartridge(buildRom({ flags6: 0x01 })).mirroring).toBe(Mirroring.Vertical);
  });

  it("flags6 bit3 表示四屏镜像", () => {
    const cart = new Cartridge(buildRom({ flags6: 0x08 }));
    expect(cart.mirroring).toBe(Mirroring.FourScreen);
    expect([0, 1, 2, 3].map((i) => cart.mirrorNametable(i))).toEqual([0, 1, 2, 3]);
  });

  it("名称表按镜像方式折叠到 2KB", () => {
    const horizontal = new Cartridge(buildRom({ flags6: 0x00 }));
    expect([0, 1, 2, 3].map((i) => horizontal.mirrorNametable(i))).toEqual([0, 0, 1, 1]);

    const vertical = new Cartridge(buildRom({ flags6: 0x01 }));
    expect([0, 1, 2, 3].map((i) => vertical.mirrorNametable(i))).toEqual([0, 1, 0, 1]);
  });

  it("CHR 大小为 0 时使用可写的 8KB CHR RAM", () => {
    const cart = new Cartridge(buildRom({ chrUnits: 0 }));
    expect(cart.hasChrRam).toBe(true);
    cart.writeChr(0x1234, 0x5a);
    expect(cart.readChr(0x1234)).toBe(0x5a);
  });

  it("有 CHR ROM 时写入被忽略", () => {
    const cart = new Cartridge(buildRom());
    const before = cart.readChr(0);
    cart.writeChr(0, (before + 1) & 0xff);
    expect(cart.readChr(0)).toBe(before);
  });

  it("trainer 占用头部之后 512 字节", () => {
    const cart = new Cartridge(buildRom({ flags6: 0x04, prgFill: 0x42 }));
    expect(cart.trainer).toHaveLength(512);
    expect(cart.prgRom).toHaveLength(0x8000);
    expect(cart.prgRom[0]).toBe(0x42);
  });

  it("电池存档标志来自 flags6 bit1", () => {
    expect(new Cartridge(buildRom({ flags6: 0x02 })).hasBattery).toBe(true);
    expect(new Cartridge(buildRom({ flags6: 0x00 })).hasBattery).toBe(false);
  });

  it("mapper 号由 flags6 高 4 位与 flags7 高 4 位拼成", () => {
    const cart = new Cartridge(buildRom({ flags6: 0x12, flags7: 0x10 }));
    expect(cart.mapperId).toBe(0x11);
  });

  it("NES 2.0 头部用 flags8 提供 mapper 高位", () => {
    const cart = new Cartridge(buildRom({ flags7: 0x08, nes2Flags8: 0x01 }));
    expect(cart.isNes2).toBe(true);
    expect(cart.mapperId).toBe(0x0100);
  });

  it("拒绝缺少魔数的数据", () => {
    const rom = buildRom();
    rom[0] = 0x00;
    expect(() => new Cartridge(rom)).toThrow(/魔数/);
  });

  it("拒绝短于头部的数据", () => {
    expect(() => new Cartridge(new Uint8Array(8))).toThrow(/太短/);
  });

  it("拒绝被截断的 ROM", () => {
    expect(() => new Cartridge(buildRom().subarray(0, 100))).toThrow(/不完整/);
  });
});
