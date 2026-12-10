import { Mapper, type MapperState } from "./Mapper";

/**
 * UxROM（Mapper 002）：UNROM / UOROM。
 *
 * - `$8000-$BFFF` 由 bank 寄存器选择，`$C000-$FFFF` 固定为最后一个 16 KB 块。
 * - 写任意 `$8000-$FFFF` 地址即切换 bank（取低 4 位，再按实际块数取模）。
 * - 图案表是 8 KB CHR RAM，由卡带自己写入。
 */
export class UxROM extends Mapper {
  private bank = 0;

  readCpu(address: number): number {
    const count = this.prgBankCount;
    const bank = (address & 0x4000) !== 0 ? count - 1 : this.bank % count;
    return this.cartridge.prgRom[bank * 0x4000 + (address & 0x3fff)] ?? 0;
  }

  writeCpu(_address: number, value: number): void {
    this.bank = value & 0x0f;
  }

  readPpu(address: number): number {
    return this.cartridge.readChr(address);
  }

  writePpu(address: number, value: number): void {
    this.cartridge.writeChr(address, value);
  }

  override saveState(): MapperState {
    return { bank: this.bank };
  }

  override loadState(state: MapperState): void {
    this.bank = typeof state.bank === "number" ? state.bank : 0;
  }
}
