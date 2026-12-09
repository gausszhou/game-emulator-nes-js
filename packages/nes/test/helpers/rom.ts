/** 构造合成 iNES 镜像，供卡带/总线测试使用。 */
export interface RomOptions {
  prgUnits?: number;
  chrUnits?: number;
  flags6?: number;
  flags7?: number;
  /** NES 2.0 的 flags8（mapper 高位等）。 */
  nes2Flags8?: number;
  prgFill?: number;
  chrFill?: number;
}

export function buildRom(options: RomOptions = {}): Uint8Array {
  const prgUnits = options.prgUnits ?? 2;
  const chrUnits = options.chrUnits ?? 1;
  const flags6 = options.flags6 ?? 0;
  const flags7 = options.flags7 ?? 0;
  const hasTrainer = (flags6 & 0x04) !== 0;

  const bodyOffset = 16 + (hasTrainer ? 512 : 0);
  const prgSize = prgUnits * 0x4000;
  const chrSize = chrUnits * 0x2000;
  const rom = new Uint8Array(bodyOffset + prgSize + chrSize);

  rom.set([0x4e, 0x45, 0x53, 0x1a, prgUnits, chrUnits, flags6, flags7, options.nes2Flags8 ?? 0, 0, 0, 0, 0, 0, 0, 0], 0);
  rom.fill(options.prgFill ?? 0xaa, bodyOffset, bodyOffset + prgSize);
  rom.fill(options.chrFill ?? 0x11, bodyOffset + prgSize, bodyOffset + prgSize + chrSize);

  return rom;
}
