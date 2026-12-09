import type { Cartridge } from "./device/Cartridge";
import type { Controller } from "./device/Controller";
import type { Mapper } from "./device/Mapper";
import type { APU } from "./processor/APU";
import type { CPU } from "./processor/CPU";
import type { PPU } from "./processor/PPU";

/**
 * CPU 内存总线：把 6502 的 16 位地址空间分发到实际硬件。
 *
 *   $0000-$1FFF  2 KB 工作 RAM（4 次镜像）
 *   $2000-$3FFF  PPU 寄存器（8 字节镜像）
 *   $4000-$401F  APU / 手柄 / OAM DMA
 *   $4020-$5FFF  扩展区（未实现，读 0）
 *   $6000-$7FFF  卡带 PRG RAM
 *   $8000-$FFFF  卡带 PRG ROM（经 Mapper）
 */
export class Bus {
  readonly ram = new Uint8Array(0x0800);
  cartridge: Cartridge | null = null;
  mapper: Mapper | null = null;

  readonly ppu: PPU;
  readonly apu: APU;
  readonly controllers: Controller[];

  private cpu: CPU | null = null;

  constructor(ppu: PPU, apu: APU, controllers: Controller[]) {
    this.ppu = ppu;
    this.apu = apu;
    this.controllers = controllers;
  }

  /** 供 OAM DMA 扣 CPU 周期用。 */
  connectCPU(cpu: CPU): void {
    this.cpu = cpu;
  }

  loadCartridge(cartridge: Cartridge, mapper: Mapper): void {
    this.cartridge = cartridge;
    this.mapper = mapper;
  }

  read(address: number): number {
    const addr = address & 0xffff;

    if (addr < 0x2000) return this.ram[addr & 0x07ff];
    if (addr < 0x4000) return this.ppu.readRegister(addr & 0x07);
    if (addr === 0x4015) return this.apu.readStatus();
    if (addr === 0x4016) return this.readController(0);
    if (addr === 0x4017) return this.readController(1);
    if (addr >= 0x6000 && addr < 0x8000) {
      return this.cartridge ? this.cartridge.readPrgRam(addr) : 0;
    }
    if (addr >= 0x8000 && this.mapper) return this.mapper.readCpu(addr);
    return 0;
  }

  write(address: number, value: number): void {
    const addr = address & 0xffff;

    if (addr < 0x2000) {
      this.ram[addr & 0x07ff] = value;
      return;
    }
    if (addr < 0x4000) {
      this.ppu.writeRegister(addr & 0x07, value);
      return;
    }
    if (addr === 0x4014) {
      this.ppu.oamDma(value, this);
      this.cpu?.stall(513);
      return;
    }
    if (addr === 0x4016) {
      for (const controller of this.controllers) controller.writeStrobe(value);
      return;
    }
    if (addr < 0x4020) {
      this.apu.writeRegister(addr, value);
      return;
    }
    if (addr >= 0x6000 && addr < 0x8000 && this.cartridge) {
      this.cartridge.writePrgRam(addr, value);
      return;
    }
    if (addr >= 0x8000 && this.mapper) this.mapper.writeCpu(addr, value);
  }

  private readController(index: number): number {
    const controller = this.controllers[index];
    return controller ? controller.read() : 0;
  }
}
