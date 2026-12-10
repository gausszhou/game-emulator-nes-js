import { Mirroring } from "../device/Cartridge";
import { Mapper, type MapperState } from "./Mapper";

/** 1 KB，MMC3 的 CHR 银行粒度。 */
const CHR_UNIT = 0x400;
/** 8 KB，MMC3 的 PRG 银行粒度。 */
const PRG_UNIT = 0x2000;

/**
 * MMC3（Mapper 004）：任天堂 TxROM。
 *
 * 8 个 bank 寄存器（R0-R7）分给 PRG / CHR，`$8000` 写寄存器编号、`$8001` 写数据。
 * 另外带一个扫描线 IRQ 计数器，是分屏滚动效果（SMB3 的状态栏、Metroid 的电梯）的关键。
 *
 * IRQ 在真实硬件上靠 PPU 的 A12 上升沿推进；这里用「每条可见扫描线一次」近似，
 * 对分屏类用法足够（游戏都是按扫描线数设 latch 的）。
 */
export class MMC3 extends Mapper {
  private bankSelect = 0;
  private readonly banks = new Uint8Array(8);
  private irqLatch = 0;
  private irqCounter = 0;
  private irqEnabled = false;
  private irqAsserted = false;

  /** MMC3 的 IRQ 线是否拉低（电平保持到写 $E000 应答）。 */
  override get irqPending(): boolean {
    return this.irqAsserted;
  }

  writeCpu(address: number, value: number): void {
    const even = (address & 1) === 0;

    if (address < 0xa000) {
      if (even) {
        this.bankSelect = value;
      } else {
        const index = this.bankSelect & 0x07;
        // R0/R1 是 2 KB 粒度，最低位恒为 0
        this.banks[index] = index <= 1 ? value & 0xfe : value;
      }
      return;
    }

    if (address < 0xc000) {
      if (even) {
        this.cartridge.mirroring =
          (value & 0x01) !== 0 ? Mirroring.Horizontal : Mirroring.Vertical;
      }
      return;
    }

    if (address < 0xe000) {
      if (even) {
        this.irqLatch = value;
      } else {
        this.irqCounter = 0; // 重载
      }
      return;
    }

    if (even) {
      this.irqEnabled = false;
      this.irqAsserted = false;
    } else {
      this.irqEnabled = true;
    }
  }

  readCpu(address: number): number {
    const prg = this.cartridge.prgRom;
    const count = Math.max(1, Math.floor(prg.length / PRG_UNIT));
    const last = count - 1;
    const secondLast = Math.max(0, count - 2);
    const prgMode = (this.bankSelect & 0x40) !== 0;

    let bank: number;
    switch ((address >> 13) & 3) {
      case 0:
        bank = prgMode ? secondLast : this.banks[6]!;
        break;
      case 1:
        bank = this.banks[7]!;
        break;
      case 2:
        bank = prgMode ? this.banks[6]! : secondLast;
        break;
      default:
        bank = last;
        break;
    }

    return prg[(bank % count) * PRG_UNIT + (address & 0x1fff)] ?? 0;
  }

  readPpu(address: number): number {
    const chr = this.cartridge.chr;
    const addr = address & 0x1fff;
    const chrMode = (this.bankSelect & 0x80) !== 0;
    const banks = this.banks;

    // 每个窗口：起始地址、bank 编号（1 KB 为单位）
    let start: number;
    let bank: number;

    if (chrMode) {
      if (addr < 0x0400) {
        [start, bank] = [0x0000, banks[2]!, CHR_UNIT];
      } else if (addr < 0x0800) {
        [start, bank] = [0x0400, banks[3]!, CHR_UNIT];
      } else if (addr < 0x0c00) {
        [start, bank] = [0x0800, banks[4]!, CHR_UNIT];
      } else if (addr < 0x1000) {
        [start, bank] = [0x0c00, banks[5]!, CHR_UNIT];
      } else if (addr < 0x1800) {
        [start, bank] = [0x1000, banks[0]!, CHR_UNIT * 2];
      } else {
        [start, bank] = [0x1800, banks[1]!, CHR_UNIT * 2];
      }
    } else {
      if (addr < 0x0800) {
        [start, bank] = [0x0000, banks[0]!, CHR_UNIT * 2];
      } else if (addr < 0x1000) {
        [start, bank] = [0x0800, banks[1]!, CHR_UNIT * 2];
      } else if (addr < 0x1400) {
        [start, bank] = [0x1000, banks[2]!, CHR_UNIT];
      } else if (addr < 0x1800) {
        [start, bank] = [0x1400, banks[3]!, CHR_UNIT];
      } else if (addr < 0x1c00) {
        [start, bank] = [0x1800, banks[4]!, CHR_UNIT];
      } else {
        [start, bank] = [0x1c00, banks[5]!, CHR_UNIT];
      }
    }

    const offset = bank * CHR_UNIT + (addr - start);
    return chr[offset % Math.max(1, chr.length)] ?? 0;
  }

  writePpu(address: number, value: number): void {
    this.cartridge.writeChr(address, value);
  }

  override saveState(): MapperState {
    return {
      bankSelect: this.bankSelect,
      banks: Array.from(this.banks),
      irqLatch: this.irqLatch,
      irqCounter: this.irqCounter,
      irqEnabled: this.irqEnabled,
      irqAsserted: this.irqAsserted,
    };
  }

  override loadState(state: MapperState): void {
    this.bankSelect = typeof state.bankSelect === "number" ? state.bankSelect : 0;
    if (Array.isArray(state.banks)) {
      this.banks.set((state.banks as number[]).slice(0, this.banks.length));
    } else {
      this.banks.fill(0);
    }
    this.irqLatch = typeof state.irqLatch === "number" ? state.irqLatch : 0;
    this.irqCounter = typeof state.irqCounter === "number" ? state.irqCounter : 0;
    this.irqEnabled = state.irqEnabled === true;
    this.irqAsserted = state.irqAsserted === true;
  }

  /** 每条可见扫描线推进一次 IRQ 计数器。 */
  override tickScanline(): void {
    if (this.irqCounter === 0) {
      this.irqCounter = this.irqLatch;
    } else {
      this.irqCounter--;
    }

    if (this.irqCounter === 0 && this.irqEnabled) {
      this.irqAsserted = true;
    }
  }
}
