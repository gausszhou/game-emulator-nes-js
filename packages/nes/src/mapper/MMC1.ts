import type { Cartridge } from "../device/Cartridge";
import { Mirroring } from "../device/Cartridge";
import { Mapper, type MapperState } from "./Mapper";

/**
 * MMC1（Mapper 001）：任天堂 SxROM。
 *
 * 寄存器是通过**串行口**写的：向 `$8000-$FFFF` 连续写 5 次，每次只带 1 位（先低后高），
 * 凑满 5 位后按地址高 2 位决定写进哪个寄存器：
 *   - `$8000-$9FFF` → 控制（镜像方式 / PRG 模式 / CHR 模式）
 *   - `$A000-$BFFF` → CHR bank 0
 *   - `$C000-$DFFF` → CHR bank 1
 *   - `$E000-$FFFF` → PRG bank
 * 向任意地址写带 bit7 的值会复位串行口，并把 PRG 模式恢复成 3。
 */
export class MMC1 extends Mapper {
  private shiftRegister = 0;
  private shiftCount = 0;
  private control = 0x0c;
  private chrBank0 = 0;
  private chrBank1 = 0;
  private prgBank = 0;

  constructor(cartridge: Cartridge) {
    super(cartridge);
    // 上电时用头部声明的镜像方式兜底，等游戏初始化时再被覆盖
    const mirroringBits =
      cartridge.mirroring === Mirroring.Vertical
        ? 0x02
        : cartridge.mirroring === Mirroring.Horizontal
          ? 0x03
          : cartridge.mirroring === Mirroring.SingleScreenUpper
            ? 0x01
            : 0x00;
    this.control = 0x0c | mirroringBits;
  }

  writeCpu(address: number, value: number): void {
    if ((value & 0x80) !== 0) {
      // 复位串行口，并强制 PRG 模式 3（$C000 固定末块）
      this.shiftRegister = 0;
      this.shiftCount = 0;
      this.control |= 0x0c;
      this.applyMirroring();
      return;
    }

    // 先写的位是寄存器的低位，凑满 5 位才提交
    this.shiftRegister |= (value & 1) << this.shiftCount;
    this.shiftCount++;

    if (this.shiftCount < 5) return;

    const data = this.shiftRegister & 0x1f;
    this.shiftRegister = 0;
    this.shiftCount = 0;

    switch ((address >> 13) & 3) {
      case 0:
        this.control = data;
        this.applyMirroring();
        break;
      case 1:
        this.chrBank0 = data;
        break;
      case 2:
        this.chrBank1 = data;
        break;
      case 3:
        this.prgBank = data & 0x0f;
        break;
      default:
        break;
    }
  }

  readCpu(address: number): number {
    const count = this.prgBankCount;
    const mode = (this.control >> 2) & 3;
    const upper = address >= 0xc000;

    let bank: number;
    if (mode === 0 || mode === 1) {
      // 32 KB 模式：忽略 PRG bank 的最低位，整个 $8000-$FFFF 是一块
      const banks32 = Math.max(1, Math.floor(count / 2));
      const pair = Math.floor((this.prgBank & 0x0e) / 2) % banks32;
      bank = pair * 2 + (upper ? 1 : 0);
    } else if (mode === 2) {
      // $8000 固定第 0 块，$C000 可切
      bank = upper ? this.prgBank : 0;
    } else {
      // $8000 可切，$C000 固定最后一块
      bank = upper ? count - 1 : this.prgBank;
    }

    return this.cartridge.prgRom[(bank % count) * 0x4000 + (address & 0x3fff)] ?? 0;
  }

  readPpu(address: number): number {
    if (this.cartridge.hasChrRam) return this.cartridge.readChr(address);

    const chrCount = this.chrBankCount;
    const chr4kMode = (this.control & 0x10) !== 0;

    if (chr4kMode) {
      const bank = address < 0x1000 ? this.chrBank0 : this.chrBank1;
      const units = chrCount * 2; // 4 KB 单位数量
      const offset = (bank % units) * 0x1000 + (address & 0x0fff);
      return this.cartridge.chr[offset] ?? 0;
    }

    // 8 KB 模式：寄存器值以 4 KB 为单位，最低位被忽略
    const bank = Math.floor(this.chrBank0 / 2) % chrCount;
    return this.cartridge.chr[bank * 0x2000 + (address & 0x1fff)] ?? 0;
  }

  writePpu(address: number, value: number): void {
    this.cartridge.writeChr(address, value);
  }

  override saveState(): MapperState {
    return {
      shiftRegister: this.shiftRegister,
      shiftCount: this.shiftCount,
      control: this.control,
      chrBank0: this.chrBank0,
      chrBank1: this.chrBank1,
      prgBank: this.prgBank,
    };
  }

  override loadState(state: MapperState): void {
    this.shiftRegister = typeof state.shiftRegister === "number" ? state.shiftRegister : 0;
    this.shiftCount = typeof state.shiftCount === "number" ? state.shiftCount : 0;
    this.control = typeof state.control === "number" ? state.control : 0x0c;
    this.chrBank0 = typeof state.chrBank0 === "number" ? state.chrBank0 : 0;
    this.chrBank1 = typeof state.chrBank1 === "number" ? state.chrBank1 : 0;
    this.prgBank = typeof state.prgBank === "number" ? state.prgBank : 0;
  }

  private applyMirroring(): void {
    switch (this.control & 0x03) {
      case 0:
        this.cartridge.mirroring = Mirroring.SingleScreenLower;
        break;
      case 1:
        this.cartridge.mirroring = Mirroring.SingleScreenUpper;
        break;
      case 2:
        this.cartridge.mirroring = Mirroring.Vertical;
        break;
      default:
        this.cartridge.mirroring = Mirroring.Horizontal;
        break;
    }
  }
}
