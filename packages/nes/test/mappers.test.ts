import { describe, expect, it } from "vitest";
import { createMapper } from "../src/mapper/factory";
import { CNROM } from "../src/mapper/CNROM";
import { NRom } from "../src/mapper/NROM";
import { UxROM } from "../src/mapper/UxROM";
import { Cartridge, Mirroring } from "../src/device/Cartridge";
import { NES } from "../src/index";
import { buildRom } from "./helpers/rom";

interface BankedRomOptions {
  mapperId: number;
  prgBanks: number;
  chrBanks: number;
  /** flags6 的 bit0：0 水平、1 垂直。 */
  mirroring?: number;
}

/**
 * 每个 PRG 16 KB 块整块填成自己的编号，CHR 8 KB 块同理，
 * 这样读一个字节就知道当前映射到哪一块。
 */
function buildBankedRom(options: BankedRomOptions): Uint8Array {
  const flags6 = ((options.mapperId & 0x0f) << 4) | (options.mirroring ?? 0);
  const flags7 = options.mapperId & 0xf0;
  const rom = buildRom({
    prgUnits: options.prgBanks,
    chrUnits: options.chrBanks,
    flags6,
    flags7,
  });

  const prgStart = 16;
  for (let bank = 0; bank < options.prgBanks; bank++) {
    rom.fill(bank, prgStart + bank * 0x4000, prgStart + (bank + 1) * 0x4000);
  }

  const chrStart = prgStart + options.prgBanks * 0x4000;
  for (let bank = 0; bank < options.chrBanks; bank++) {
    rom.fill(bank, chrStart + bank * 0x2000, chrStart + (bank + 1) * 0x2000);
  }

  return rom;
}

function loadMapper(options: BankedRomOptions) {
  const cartridge = new Cartridge(buildBankedRom(options));
  return { cartridge, mapper: createMapper(cartridge) };
}

describe("Mapper / 工厂与 NROM", () => {
  it("按头部编号创建对应实现", () => {
    expect(loadMapper({ mapperId: 0, prgBanks: 2, chrBanks: 1 }).mapper).toBeInstanceOf(NRom);
    expect(loadMapper({ mapperId: 2, prgBanks: 2, chrBanks: 0 }).mapper).toBeInstanceOf(UxROM);
    expect(loadMapper({ mapperId: 3, prgBanks: 2, chrBanks: 2 }).mapper).toBeInstanceOf(CNROM);
  });

  it("不支持的 mapper 抛出可读错误", () => {
    expect(() => loadMapper({ mapperId: 9, prgBanks: 2, chrBanks: 1 })).toThrow(/暂不支持的 Mapper/);
  });

  it("NROM 的 16 KB PRG 镜像到整个地址空间", () => {
    const { mapper } = loadMapper({ mapperId: 0, prgBanks: 1, chrBanks: 1 });
    expect(mapper.readCpu(0x8000)).toBe(0);
    expect(mapper.readCpu(0xc000)).toBe(0);
    expect(mapper.readCpu(0xffff)).toBe(0);
  });

  it("NROM 的 32 KB PRG 是两段独立", () => {
    const { mapper } = loadMapper({ mapperId: 0, prgBanks: 2, chrBanks: 1 });
    expect(mapper.readCpu(0x8000)).toBe(0);
    expect(mapper.readCpu(0xc000)).toBe(1);
  });
});

describe("Mapper / UxROM（002）", () => {
  it("$8000 默认第 0 块，$C000 固定最后一块", () => {
    const { mapper } = loadMapper({ mapperId: 2, prgBanks: 4, chrBanks: 0 });
    expect(mapper.readCpu(0x8000)).toBe(0);
    expect(mapper.readCpu(0xbfff)).toBe(0);
    expect(mapper.readCpu(0xc000)).toBe(3);
    expect(mapper.readCpu(0xffff)).toBe(3);
  });

  it("写 $8000-$FFFF 切换低 16 KB 块", () => {
    const { mapper } = loadMapper({ mapperId: 2, prgBanks: 4, chrBanks: 0 });

    mapper.writeCpu(0x8000, 2);
    expect(mapper.readCpu(0x8000)).toBe(2);
    expect(mapper.readCpu(0xa000)).toBe(2);
    expect(mapper.readCpu(0xc000)).toBe(3); // 高段不受影响

    mapper.writeCpu(0xffff, 1);
    expect(mapper.readCpu(0x8000)).toBe(1);
  });

  it("bank 编号按实际块数取模", () => {
    const { mapper } = loadMapper({ mapperId: 2, prgBanks: 4, chrBanks: 0 });
    mapper.writeCpu(0x8000, 7);
    expect(mapper.readCpu(0x8000)).toBe(3);
  });

  it("只有一块 PRG 时两段都指向它", () => {
    const { mapper } = loadMapper({ mapperId: 2, prgBanks: 1, chrBanks: 0 });
    expect(mapper.readCpu(0x8000)).toBe(0);
    expect(mapper.readCpu(0xc000)).toBe(0);
  });

  it("CHR RAM 可写可读", () => {
    const { mapper } = loadMapper({ mapperId: 2, prgBanks: 2, chrBanks: 0 });
    mapper.writePpu(0x0010, 0x5a);
    expect(mapper.readPpu(0x0010)).toBe(0x5a);
  });
});

describe("Mapper / CNROM（003）", () => {
  it("PRG 固定，写 $8000 只影响 CHR", () => {
    const { mapper } = loadMapper({ mapperId: 3, prgBanks: 2, chrBanks: 4 });

    expect(mapper.readPpu(0x0000)).toBe(0);
    expect(mapper.readPpu(0x1fff)).toBe(0);

    mapper.writeCpu(0x8000, 2);
    expect(mapper.readPpu(0x0000)).toBe(2);
    expect(mapper.readPpu(0x1fff)).toBe(2);

    // PRG 仍然是第 0 / 第 1 块
    expect(mapper.readCpu(0x8000)).toBe(0);
    expect(mapper.readCpu(0xc000)).toBe(1);
  });

  it("CHR bank 编号按实际块数取模", () => {
    const { mapper } = loadMapper({ mapperId: 3, prgBanks: 2, chrBanks: 4 });
    mapper.writeCpu(0x8000, 0x05);
    expect(mapper.readPpu(0x0000)).toBe(1);
  });

  it("头部 flag 的镜像方式被正确解析", () => {
    const horizontal = new Cartridge(buildBankedRom({ mapperId: 3, prgBanks: 2, chrBanks: 1 }));
    expect(horizontal.mirroring).toBe(Mirroring.Horizontal);

    const vertical = new Cartridge(
      buildBankedRom({ mapperId: 3, prgBanks: 2, chrBanks: 1, mirroring: 1 }),
    );
    expect(vertical.mirroring).toBe(Mirroring.Vertical);
  });
});

describe("Mapper / 与 NES 的接线", () => {
  it("UxROM 切块后 CPU 从总线读到新块", () => {
    const nes = new NES();
    nes.loadROM(buildBankedRom({ mapperId: 2, prgBanks: 4, chrBanks: 0 }));

    expect(nes.bus.read(0x8000)).toBe(0);
    nes.bus.write(0x8000, 2);
    expect(nes.bus.read(0x8000)).toBe(2);
    expect(nes.bus.read(0xc000)).toBe(3);
  });

  it("CNROM 切块后 PPU 读到新的图案表", () => {
    const nes = new NES();
    nes.loadROM(buildBankedRom({ mapperId: 3, prgBanks: 2, chrBanks: 2 }));

    // 通过 PPU 数据口读图案表
    const readChr = (address: number): number => {
      nes.ppu.writeRegister(6, (address >> 8) & 0x3f);
      nes.ppu.writeRegister(6, address & 0xff);
      nes.ppu.readRegister(7);
      nes.ppu.writeRegister(6, (address >> 8) & 0x3f);
      nes.ppu.writeRegister(6, address & 0xff);
      return nes.ppu.readRegister(7);
    };

    expect(readChr(0x0000)).toBe(0);
    nes.bus.write(0x8000, 1);
    expect(readChr(0x0000)).toBe(1);
  });
});
