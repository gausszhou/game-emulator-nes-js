import { Bus } from "./Bus";
import { Cartridge } from "./device/Cartridge";
import { Controller } from "./device/Controller";
import { createMapper } from "./mapper/factory";
import { APU } from "./processor/APU";
import { CPU } from "./processor/CPU";
import { PPU } from "./processor/PPU";

/** NTSC 下每帧的 CPU 周期数。 */
const CYCLES_PER_FRAME = 29780;

/**
 * NES 顶层编排：驱动 CPU/PPU/APU 同步运行。
 *
 * 本类不依赖任何 DOM API，可以在 Node 中直接实例化（单元测试与 CI 不加载浏览器环境）。
 * 屏幕绘制、键盘输入与音频输出均由宿主应用（apps/web）负责。
 */
export class NES {
  readonly bus: Bus;
  readonly cpu: CPU;
  readonly ppu: PPU;
  readonly apu: APU;
  cartridge: Cartridge | null = null;
  controllers: Controller[] = [];
  cycles = 0;

  constructor() {
    this.ppu = new PPU();
    this.apu = new APU();
    this.controllers = [new Controller(), new Controller()];
    this.bus = new Bus(this.ppu, this.apu, this.controllers);
    this.apu.readMemory = (address) => this.bus.read(address);
    this.cpu = new CPU(this.bus);
    this.bus.connectCPU(this.cpu);
    this.cartridge = null;
    this.cycles = 0;
  }

  loadROM(data: Uint8Array) {
    const cartridge = new Cartridge(data);
    const mapper = createMapper(cartridge);

    this.cartridge = cartridge;
    this.bus.loadCartridge(cartridge, mapper);
    this.ppu.loadCartridge(cartridge, mapper);
    this.cpu.reset();
    this.apu.reset();
    this.cycles = 0;
  }

  /**
   * 电池存档：只有带电池的卡带才返回 PRG RAM 快照。
   *
   * 持久化由宿主负责（core 不碰 localStorage）。
   */
  getBatteryData(): Uint8Array | null {
    if (!this.cartridge?.hasBattery) return null;
    return new Uint8Array(this.cartridge.prgRam);
  }

  /** 把存档数据写回 PRG RAM；没有电池的卡带直接忽略。 */
  setBatteryData(data: Uint8Array): void {
    if (!this.cartridge?.hasBattery) return;
    this.cartridge.prgRam.fill(0);
    this.cartridge.prgRam.set(data.subarray(0, this.cartridge.prgRam.length));
  }

  /** 当前帧的像素缓冲：256×240，小端 RGBA，可直接交给 ImageData。 */
  get frameBuffer(): Uint32Array {
    return this.ppu.getFrameBuffer();
  }

  /** 跑一帧：CPU 与 PPU 按 1:3 推进，APU 跟随 CPU 周期。 */
  runFrame() {
    while (this.cycles < CYCLES_PER_FRAME) {
      if (this.ppu.takeNmi()) this.cpu.nmi();
      if (this.apu.irqPending) this.cpu.irq();
      if (this.bus.mapper?.irqPending) this.cpu.irq();

      const cpuCycles = this.cpu.step();
      this.cycles += cpuCycles;

      for (let i = 0; i < cpuCycles * 3; i++) {
        this.ppu.step();
      }

      this.apu.tick(cpuCycles);
    }

    this.cycles -= CYCLES_PER_FRAME;
  }
}
