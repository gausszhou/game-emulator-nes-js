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
