import type { Cartridge } from "../device/Cartridge";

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

  /** PRG ROM 的 16 KB 块数。 */
  protected get prgBankCount(): number {
    return Math.max(1, Math.floor(this.cartridge.prgRom.length / 0x4000));
  }

  /** CHR 的 8 KB 块数（CHR RAM 恒为 1）。 */
  protected get chrBankCount(): number {
    return Math.max(1, Math.floor(this.cartridge.chr.length / 0x2000));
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

  /** Mapper 是否正在向 CPU 请求 IRQ（MMC3 用）。 */
  get irqPending(): boolean {
    return false;
  }

  /** PPU 取图（含精灵）时的地址通知，MMC3 用它计 A12 上升沿。 */
  notifyPpuAddress(_address: number): void {
    // 默认不关心
  }

  /** 每渲染完一条可见扫描线调用一次，MMC3 用作 IRQ 计数的兜底时钟。 */
  tickScanline(): void {
    // 默认不关心
  }

  /** 导出 mapper 私有的 bank / IRQ 状态。 */
  saveState(): MapperState {
    return {};
  }

  /** 恢复 mapper 状态；字段由各 mapper 自己解释。 */
  loadState(_state: MapperState): void {
    // 默认没有状态
  }
}

/** Mapper 状态是一组纯数据，便于 JSON 序列化。 */
export type MapperState = Record<string, unknown>;
