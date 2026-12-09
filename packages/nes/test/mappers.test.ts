import { describe, expect, it } from "vitest";
import { createMapper } from "../src/mapper/factory";
import { CNROM } from "../src/mapper/CNROM";
import { MMC1 } from "../src/mapper/MMC1";
import { MMC3 } from "../src/mapper/MMC3";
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

/** 每个 CHR 1 KB 段整段填成自己的编号，便于看清 1 KB / 4 KB 粒度的切换。 */
function buildSegmentedChrRom(options: { mapperId: number; prgBanks: number; chrKb: number }) {
  const rom = buildRom({
    prgUnits: options.prgBanks,
    chrUnits: options.chrKb / 8,
    flags6: (options.mapperId & 0x0f) << 4,
    flags7: options.mapperId & 0xf0,
  });

  const prgStart = 16;
  for (let bank = 0; bank < options.prgBanks; bank++) {
    rom.fill(bank, prgStart + bank * 0x4000, prgStart + (bank + 1) * 0x4000);
  }

  const chrStart = prgStart + options.prgBanks * 0x4000;
  for (let kb = 0; kb < options.chrKb; kb++) {
    rom.fill(kb, chrStart + kb * 0x400, chrStart + (kb + 1) * 0x400);
  }

  return rom;
}

/** 每个 PRG 8 KB 段整段填成自己的编号（MMC3 的 bank 单位就是 8 KB）。 */
function buildSegmentedPrgRom(options: { mapperId: number; prgKb8: number; chrKb: number }) {
  const rom = buildRom({
    prgUnits: options.prgKb8 / 2,
    chrUnits: options.chrKb / 8,
    flags6: (options.mapperId & 0x0f) << 4,
    flags7: options.mapperId & 0xf0,
  });

  for (let bank = 0; bank < options.prgKb8; bank++) {
    rom.fill(bank, 16 + bank * 0x2000, 16 + (bank + 1) * 0x2000);
  }

  const chrStart = 16 + options.prgKb8 * 0x2000;
  for (let kb = 0; kb < options.chrKb; kb++) {
    rom.fill(kb, chrStart + kb * 0x400, chrStart + (kb + 1) * 0x400);
  }

  return rom;
}

/** MMC1 的寄存器是串行写的：连写 5 次，每次带 1 位（先低后高）。 */
function mmc1Write(mapper: MMC1, address: number, value: number) {
  for (let bit = 0; bit < 5; bit++) {
    mapper.writeCpu(address, (value >> bit) & 1);
  }
}

describe("Mapper / 工厂与 NROM", () => {
  it("按头部编号创建对应实现", () => {
    expect(loadMapper({ mapperId: 0, prgBanks: 2, chrBanks: 1 }).mapper).toBeInstanceOf(NRom);
    expect(loadMapper({ mapperId: 2, prgBanks: 2, chrBanks: 0 }).mapper).toBeInstanceOf(UxROM);
    expect(loadMapper({ mapperId: 3, prgBanks: 2, chrBanks: 2 }).mapper).toBeInstanceOf(CNROM);
    expect(loadMapper({ mapperId: 1, prgBanks: 2, chrBanks: 1 }).mapper).toBeInstanceOf(MMC1);
    expect(loadMapper({ mapperId: 4, prgBanks: 4, chrBanks: 1 }).mapper).toBeInstanceOf(MMC3);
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

describe("Mapper / MMC1（001）", () => {
  it("串行口要凑满 5 位才生效", () => {
    const { mapper, cartridge } = loadMapper({ mapperId: 1, prgBanks: 4, chrBanks: 0 });
    const mmc1 = mapper as MMC1;

    // 只写前 4 位：寄存器还不该变（头部默认水平镜像）
    mmc1.writeCpu(0x8000, 1);
    mmc1.writeCpu(0x8000, 0);
    mmc1.writeCpu(0x8000, 0);
    mmc1.writeCpu(0x8000, 0);
    expect(cartridge.mirroring).toBe(Mirroring.Horizontal);

    // 第 5 位提交：控制 = 1 → 单屏（上）
    mmc1.writeCpu(0x8000, 0);
    expect(cartridge.mirroring).toBe(Mirroring.SingleScreenUpper);
  });

  it("默认 PRG 模式 3：$8000 可切、$C000 固定末块", () => {
    const { mapper } = loadMapper({ mapperId: 1, prgBanks: 4, chrBanks: 0 });
    const mmc1 = mapper as MMC1;

    expect(mmc1.readCpu(0x8000)).toBe(0);
    expect(mmc1.readCpu(0xc000)).toBe(3);

    mmc1Write(mmc1, 0xe000, 2); // PRG bank = 2
    expect(mmc1.readCpu(0x8000)).toBe(2);
    expect(mmc1.readCpu(0xc000)).toBe(3);
  });

  it("PRG 模式 2：$8000 固定首块、$C000 可切", () => {
    const { mapper } = loadMapper({ mapperId: 1, prgBanks: 4, chrBanks: 0 });
    const mmc1 = mapper as MMC1;

    mmc1Write(mmc1, 0x8000, 0x08); // 控制 = 0b01000 → PRG 模式 2
    mmc1Write(mmc1, 0xe000, 2);

    expect(mmc1.readCpu(0x8000)).toBe(0);
    expect(mmc1.readCpu(0xc000)).toBe(2);
  });

  it("PRG 模式 0：32 KB 整块切换，忽略 bank 最低位", () => {
    const { mapper } = loadMapper({ mapperId: 1, prgBanks: 4, chrBanks: 0 });
    const mmc1 = mapper as MMC1;

    mmc1Write(mmc1, 0x8000, 0x00); // 控制 → PRG 模式 0
    mmc1Write(mmc1, 0xe000, 0x03); // 低 1 位被忽略 → 取 32 KB 的第 1 对

    expect(mmc1.readCpu(0x8000)).toBe(2);
    expect(mmc1.readCpu(0xc000)).toBe(3);
  });

  it("写 bit7 复位串行口并把 PRG 模式打回 3", () => {
    const { mapper } = loadMapper({ mapperId: 1, prgBanks: 4, chrBanks: 0 });
    const mmc1 = mapper as MMC1;

    mmc1Write(mmc1, 0x8000, 0x00); // PRG 模式 0
    mmc1.writeCpu(0x8000, 0x80); // 复位
    mmc1Write(mmc1, 0xe000, 2);

    expect(mmc1.readCpu(0x8000)).toBe(2); // 模式 3 生效
    expect(mmc1.readCpu(0xc000)).toBe(3);
  });

  it("CHR 4 KB 模式分别切换两半", () => {
    const cartridge = new Cartridge(
      buildSegmentedChrRom({ mapperId: 1, prgBanks: 2, chrKb: 16 }),
    );
    const mmc1 = createMapper(cartridge) as MMC1;

    mmc1Write(mmc1, 0x8000, 0x10); // 控制：CHR 4 KB 模式
    mmc1Write(mmc1, 0xa000, 2); // 低半 → 4 KB 段 2（即第 8 个 1 KB 段）
    mmc1Write(mmc1, 0xc000, 0); // 高半 → 4 KB 段 0

    expect(mmc1.readPpu(0x0000)).toBe(8);
    expect(mmc1.readPpu(0x1000)).toBe(0);
  });

  it("控制寄存器的低 2 位决定镜像方式", () => {
    const { mapper, cartridge } = loadMapper({ mapperId: 1, prgBanks: 2, chrBanks: 0 });
    const mmc1 = mapper as MMC1;

    mmc1Write(mmc1, 0x8000, 0x02);
    expect(cartridge.mirroring).toBe(Mirroring.Vertical);

    mmc1Write(mmc1, 0x8000, 0x03);
    expect(cartridge.mirroring).toBe(Mirroring.Horizontal);

    mmc1Write(mmc1, 0x8000, 0x00);
    expect(cartridge.mirroring).toBe(Mirroring.SingleScreenLower);
  });
});

describe("Mapper / MMC3（004）", () => {
  it("R6 通过 $8000/$8001 切到 $8000 段", () => {
    const cartridge = new Cartridge(
      buildSegmentedPrgRom({ mapperId: 4, prgKb8: 8, chrKb: 8 }),
    );
    const mmc3 = createMapper(cartridge) as MMC3;

    expect(mmc3.readCpu(0x8000)).toBe(0);
    expect(mmc3.readCpu(0xc000)).toBe(6); // 倒数第二块
    expect(mmc3.readCpu(0xe000)).toBe(7); // 最后一块固定

    mmc3.writeCpu(0x8000, 6); // 选 R6
    mmc3.writeCpu(0x8001, 2);
    expect(mmc3.readCpu(0x8000)).toBe(2);
  });

  it("PRG 模式 1 交换 $8000 与 $C000 的角色", () => {
    const cartridge = new Cartridge(
      buildSegmentedPrgRom({ mapperId: 4, prgKb8: 8, chrKb: 8 }),
    );
    const mmc3 = createMapper(cartridge) as MMC3;

    mmc3.writeCpu(0x8000, 0x40 | 6); // 选 R6 且置 PRG 模式 1
    mmc3.writeCpu(0x8001, 1);

    expect(mmc3.readCpu(0x8000)).toBe(6); // 倒数第二块
    expect(mmc3.readCpu(0xc000)).toBe(1); // R6
    expect(mmc3.readCpu(0xe000)).toBe(7);
  });

  it("$A000 切换镜像方式", () => {
    const { mapper, cartridge } = loadMapper({ mapperId: 4, prgBanks: 4, chrBanks: 1 });
    const mmc3 = mapper as MMC3;

    mmc3.writeCpu(0xa000, 0x00);
    expect(cartridge.mirroring).toBe(Mirroring.Vertical);
    mmc3.writeCpu(0xa000, 0x01);
    expect(cartridge.mirroring).toBe(Mirroring.Horizontal);
  });

  it("CHR 1 KB bank 切换（CHR 模式 0）", () => {
    const cartridge = new Cartridge(
      buildSegmentedChrRom({ mapperId: 4, prgBanks: 4, chrKb: 8 }),
    );
    const mmc3 = createMapper(cartridge) as MMC3;

    mmc3.writeCpu(0x8000, 2); // 选 R2 → $1000 段
    mmc3.writeCpu(0x8001, 3);
    expect(mmc3.readPpu(0x1000)).toBe(3);

    mmc3.writeCpu(0x8000, 3); // R3 → $1400 段
    mmc3.writeCpu(0x8001, 5);
    expect(mmc3.readPpu(0x1400)).toBe(5);
  });

  it("CHR 模式 1 把 1 KB 段搬到 $0000", () => {
    const cartridge = new Cartridge(
      buildSegmentedChrRom({ mapperId: 4, prgBanks: 4, chrKb: 8 }),
    );
    const mmc3 = createMapper(cartridge) as MMC3;

    mmc3.writeCpu(0x8000, 0x80 | 2); // CHR 模式 1 + 选 R2
    mmc3.writeCpu(0x8001, 4);
    expect(mmc3.readPpu(0x0000)).toBe(4);
  });

  it("扫描线 IRQ：latch 计数、使能、应答", () => {
    const { mapper } = loadMapper({ mapperId: 4, prgBanks: 4, chrBanks: 1 });
    const mmc3 = mapper as MMC3;

    expect(mmc3.irqPending).toBe(false);

    mmc3.writeCpu(0xc000, 2); // latch = 2
    mmc3.writeCpu(0xe001, 0); // 使能

    mmc3.tickScanline(); // 计数器从 0 → 2
    expect(mmc3.irqPending).toBe(false);
    mmc3.tickScanline(); // 2 → 1
    expect(mmc3.irqPending).toBe(false);
    mmc3.tickScanline(); // 1 → 0，触发
    expect(mmc3.irqPending).toBe(true);

    mmc3.writeCpu(0xe000, 0); // 关闭 + 应答
    expect(mmc3.irqPending).toBe(false);
  });

  it("未使能时计数器照样走，但不会置 IRQ", () => {
    const { mapper } = loadMapper({ mapperId: 4, prgBanks: 4, chrBanks: 1 });
    const mmc3 = mapper as MMC3;

    mmc3.writeCpu(0xc000, 1);
    for (let i = 0; i < 5; i++) mmc3.tickScanline();

    expect(mmc3.irqPending).toBe(false);
  });
});

describe("Mapper / MMC3 IRQ 端到端", () => {
  /** 在最后一个 8 KB PRG 块里放一段程序，每收到一次 IRQ 就 INC $0300。 */
  function buildIrqRom(enableIrq: boolean): Uint8Array {
    const prgKb8 = 8;
    const rom = buildBankedRom({ mapperId: 4, prgBanks: prgKb8 / 2, chrBanks: 1 });

    // PRG 全填 NOP，避免误执行到随机字节
    rom.fill(0xea, 16, 16 + prgKb8 * 0x2000);

    const base = 16 + 7 * 0x2000; // 最后一个 8 KB 块 → $E000
    const program = [
      0x78, // SEI
      0xa9, 0x40, 0x8d, 0x17, 0x40, // LDA #$40 ; STA $4017  抑制 APU 帧 IRQ
      0xa9, 0x00, 0x8d, 0x00, 0xe0, // LDA #$00 ; STA $E000  关 IRQ 并应答
      0xa9, 0x01, 0x8d, 0x00, 0xc0, // LDA #$01 ; STA $C000  latch = 1
      ...(enableIrq ? [0x8d, 0x01, 0xe0] : []), // STA $E001  使能 IRQ（可去掉）
      0xa9, 0x00, 0x8d, 0x00, 0x03, // LDA #$00 ; STA $0300  计数器清零
      0xa9, 0x1e, 0x8d, 0x01, 0x20, // LDA #$1E ; STA $2001  打开背景与精灵
      0x58, // CLI
      0x4c, 0x00, 0xe0, // JMP $E000 之前的死循环位置
    ];
    // 去掉最后的 JMP 目标偏移，改成自跳
    program[program.length - 2] = 0x1a;
    program[program.length - 1] = 0xe0;

    rom.set(program, base);

    // IRQ handler：INC $0300 → 应答 → 重新使能 → RTI
    const handler = [
      0x48, // PHA
      0xee, 0x00, 0x03, // INC $0300
      0xa9, 0x00, 0x8d, 0x00, 0xe0, // LDA #$00 ; STA $E000
      0x8d, 0x01, 0xe0, // STA $E001
      0x68, // PLA
      0x40, // RTI
    ];
    rom.set(handler, base + 0x20);

    // 向量：NMI / RESET / IRQ
    const vectors = base + 0x1ffa;
    rom[vectors] = 0x00;
    rom[vectors + 1] = 0xe0;
    rom[vectors + 2] = 0x00;
    rom[vectors + 3] = 0xe0;
    rom[vectors + 4] = 0x20;
    rom[vectors + 5] = 0xe0;

    return rom;
  }

  it("扫描线 IRQ 能穿过 PPU → Mapper → CPU 并被处理", () => {
    const nes = new NES();
    nes.loadROM(buildIrqRom(true));

    nes.runFrame();
    const count = nes.bus.read(0x0300);

    // 每两条可见扫描线触发一次，一帧 240 行 → 约 120 次
    expect(count).toBeGreaterThan(50);
    expect(count).toBeLessThanOrEqual(240);
  });

  it("不写 $E001 使能时不会产生 IRQ", () => {
    const nes = new NES();
    nes.loadROM(buildIrqRom(false));

    nes.runFrame();
    expect(nes.bus.read(0x0300)).toBe(0);
  });
});
