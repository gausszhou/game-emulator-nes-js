import type { Cartridge } from "./Cartridge";

/**
 * Mapper（卡带内存映射控制器）：把 CPU/PPU 地址翻译到卡带 ROM/RAM。
 *
 * CPU 侧只关心 $4020-$FFFF 中映射到卡带的部分（PRG RAM 由 Bus 直接访问）。
 * PPU 侧是 $0000-$1FFF 的图案表。
 */
export abstract class Mapper {
  protected cartridge: Cartridge;

  constructor(cartridge: Cartridge) {
    this.cartridge = cartridge;
  }

  /** CPU 读：$8000-$FFFF。 */
  abstract readCpu(address: number): number;

  /** CPU 写：用于 bank 切换，NROM 忽略。 */
  abstract writeCpu(address: number, value: number): void;

  /** PPU 读：$0000-$1FFF 图案表。 */
  abstract readPpu(address: number): number;

  /** PPU 写：只有 CHR RAM 卡带需要。 */
  writePpu(_address: number, _value: number): void {
    // 默认无 CHR RAM
  }

  static create(cartridge: Cartridge): Mapper {
    switch (cartridge.mapperId) {
      case 0:
        return new NRom(cartridge);
      default:
        throw new Error(`暂不支持的 Mapper：${cartridge.mapperId}（当前仅支持 0 / NROM）`);
    }
  }
}

/**
 * NROM（Mapper 000）：最简单的卡带。
 * - PRG 16 KB 时镜像到 $8000-$FFFF，32 KB 时两段各自独立。
 * - CHR 8 KB 直接映射，无 bank 切换。
 */
export class NRom extends Mapper {
  readCpu(address: number): number {
    const prg = this.cartridge.prgRom;
    const mask = prg.length > 0x4000 ? 0x7fff : 0x3fff;
    return prg[address & mask];
  }

  writeCpu(_address: number, _value: number): void {
    // NROM 没有任何可写的 mapper 寄存器
  }

  readPpu(address: number): number {
    return this.cartridge.readChr(address);
  }

  writePpu(address: number, value: number): void {
    this.cartridge.writeChr(address, value);
  }
}
