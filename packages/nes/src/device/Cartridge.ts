/**
 * 卡带：解析 iNES 头部并持有 PRG / CHR 数据。
 *
 * iNES 头部 16 字节：
 *   0-3   魔数 "NES\x1A"
 *   4     PRG ROM 大小（16 KB 单位）
 *   5     CHR ROM 大小（8 KB 单位，0 表示使用 CHR RAM）
 *   6     bit0 镜像方式 / bit1 电池存档 / bit2 trainer / bit3 四屏 / 高 4 位 mapper 低 4 位
 *   7     bit2-3 == 0b10 表示 NES 2.0 / 高 4 位 mapper 高 4 位
 *   8     NES 2.0 时的 mapper 更高位
 */

const HEADER_SIZE = 16;
const TRAINER_SIZE = 512;
const PRG_BANK_SIZE = 0x4000; // 16 KB
const CHR_BANK_SIZE = 0x2000; // 8 KB

/** 名称表镜像方式。 */
export const Mirroring = {
  Horizontal: "horizontal",
  Vertical: "vertical",
  FourScreen: "four-screen",
  SingleScreenLower: "single-screen-lower",
  SingleScreenUpper: "single-screen-upper",
} as const;

export type Mirroring = (typeof Mirroring)[keyof typeof Mirroring];

export class Cartridge {
  /** PRG ROM：程序数据，16 KB 的整数倍。 */
  readonly prgRom: Uint8Array;
  /** CHR 数据：有 CHR ROM 时是只读图案表，否则是 8 KB 可写 CHR RAM。 */
  readonly chr: Uint8Array;
  readonly hasChrRam: boolean;
  /** 紧跟在头部之后的 512 字节 trainer，通常为 null。 */
  readonly trainer: Uint8Array | null;
  /** 8 KB PRG RAM（$6000-$7FFF）。 */
  readonly prgRam = new Uint8Array(0x2000);
  readonly mapperId: number;
  /** 镜像方式：NROM/UxROM/CNROM 由头部固定，MMC1/MMC3 会在运行时改写。 */
  mirroring: Mirroring;
  readonly hasBattery: boolean;
  readonly isNes2: boolean;

  constructor(data: Uint8Array) {
    if (data.length < HEADER_SIZE) {
      throw new Error(`ROM 太短：${data.length} 字节，iNES 头部需要 16 字节`);
    }
    if (data[0] !== 0x4e || data[1] !== 0x45 || data[2] !== 0x53 || data[3] !== 0x1a) {
      throw new Error("不是有效的 iNES 文件：缺少 NES\\x1A 魔数");
    }

    const prgUnits = data[4];
    const chrUnits = data[5];
    const flags6 = data[6];
    const flags7 = data[7];

    const hasTrainer = (flags6 & 0x04) !== 0;
    const prgSize = prgUnits * PRG_BANK_SIZE;
    const chrSize = chrUnits * CHR_BANK_SIZE;
    const bodyOffset = HEADER_SIZE + (hasTrainer ? TRAINER_SIZE : 0);
    const expectedSize = bodyOffset + prgSize + chrSize;

    if (prgSize === 0) {
      throw new Error("ROM 不含 PRG ROM，无法运行");
    }
    if (data.length < expectedSize) {
      throw new Error(`ROM 数据不完整：头部声明需要 ${expectedSize} 字节，实际只有 ${data.length} 字节`);
    }

    this.isNes2 = (flags7 & 0x0c) === 0x08;
    this.mapperId = ((flags6 >> 4) | (flags7 & 0xf0)) | (this.isNes2 ? (data[8] & 0x0f) << 8 : 0);
    this.hasBattery = (flags6 & 0x02) !== 0;

    const fourScreen = (flags6 & 0x08) !== 0;
    this.mirroring = fourScreen
      ? Mirroring.FourScreen
      : (flags6 & 0x01) !== 0
        ? Mirroring.Vertical
        : Mirroring.Horizontal;

    this.trainer = hasTrainer ? data.subarray(HEADER_SIZE, bodyOffset) : null;
    this.prgRom = data.subarray(bodyOffset, bodyOffset + prgSize);
    this.hasChrRam = chrSize === 0;
    this.chr = this.hasChrRam
      ? new Uint8Array(CHR_BANK_SIZE)
      : data.subarray(bodyOffset + prgSize, expectedSize);
  }

  /** CHR 只读镜像（$0000-$1FFF）。 */
  readChr(address: number): number {
    return this.chr[address & 0x1fff];
  }

  /** 仅 CHR RAM 卡带允许写入。 */
  writeChr(address: number, value: number): void {
    if (this.hasChrRam) {
      this.chr[address & 0x1fff] = value;
    }
  }

  /** PRG RAM（$6000-$7FFF）读取。 */
  readPrgRam(address: number): number {
    return this.prgRam[(address - 0x6000) & 0x1fff];
  }

  /** PRG RAM（$6000-$7FFF）写入。 */
  writePrgRam(address: number, value: number): void {
    this.prgRam[(address - 0x6000) & 0x1fff] = value;
  }

  /** 把虚拟名称表编号（0-3）映射到实体的 2 KB VRAM 偏移。 */
  mirrorNametable(index: number): number {
    const nt = index & 3;
    if (this.mirroring === Mirroring.FourScreen) return nt;
    if (this.mirroring === Mirroring.Vertical) return nt & 1;
    if (this.mirroring === Mirroring.Horizontal) return nt >> 1;
    return this.mirroring === Mirroring.SingleScreenUpper ? 1 : 0;
  }
}
