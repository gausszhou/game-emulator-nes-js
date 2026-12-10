import { Mapper, type MapperState } from "./Mapper";

/**
 * CNROM（Mapper 003）：PRG 固定，CHR 按 8 KB 切换。
 *
 * - PRG 与 NROM 相同：16 KB 镜像或 32 KB 两段独立。
 * - 写任意 `$8000-$FFFF` 地址切换 CHR bank（取低 2 位，再按实际块数取模）。
 * - 图案表是 CHR ROM，只读。
 */
export class CNROM extends Mapper {
  private chrBank = 0;

  readCpu(address: number): number {
    const prg = this.cartridge.prgRom;
    const mask = prg.length > 0x4000 ? 0x7fff : 0x3fff;
    return prg[address & mask] ?? 0;
  }

  writeCpu(_address: number, value: number): void {
    this.chrBank = value & 0x03;
  }

  readPpu(address: number): number {
    if (this.cartridge.hasChrRam) return this.cartridge.readChr(address);

    const bank = this.chrBank % this.chrBankCount;
    return this.cartridge.chr[bank * 0x2000 + (address & 0x1fff)] ?? 0;
  }

  writePpu(address: number, value: number): void {
    this.cartridge.writeChr(address, value);
  }

  override saveState(): MapperState {
    return { chrBank: this.chrBank };
  }

  override loadState(state: MapperState): void {
    this.chrBank = typeof state.chrBank === "number" ? state.chrBank : 0;
  }
}
