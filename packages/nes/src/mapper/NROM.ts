import { Mapper } from "./Mapper";

/**
 * NROM（Mapper 000）：最简单的卡带。
 * - PRG 16 KB 时镜像到 $8000-$FFFF，32 KB 时两段各自独立。
 * - CHR 8 KB 直接映射，无 bank 切换。
 */
export class NRom extends Mapper {
  readCpu(address: number): number {
    const prg = this.cartridge.prgRom;
    const mask = prg.length > 0x4000 ? 0x7fff : 0x3fff;
    return prg[address & mask] ?? 0;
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
