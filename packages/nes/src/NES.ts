import { Bus } from "./Bus";
import { Cartridge } from "./device/Cartridge";
import { Controller } from "./device/Controller";
import { Mapper } from "./device/Mapper";
import { APU } from "./processor/APU";
import { CPU } from "./processor/CPU";
import { PPU } from "./processor/PPU";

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
    const mapper = Mapper.create(cartridge);

    this.cartridge = cartridge;
    this.bus.loadCartridge(cartridge, mapper);
    this.ppu.loadCartridge(cartridge, mapper);
    this.cycles = 0;
  }

  /** 当前帧的像素缓冲：256×240，每像素 0xRRGGBB。 */
  get frameBuffer(): Uint32Array {
    return this.ppu.getFrameBuffer();
  }

  runFrame() {
    // 每帧执行约29780个CPU周期
    const cyclesPerFrame = 29780;

    while (this.cycles < cyclesPerFrame) {
      const cpuCycles = this.cpu.execute();
      this.cycles += cpuCycles;

      // 每3个CPU周期 = 1个PPU周期
      for (let i = 0; i < cpuCycles * 3; i++) {
        this.ppu.tick();
      }

      this.apu.tick(cpuCycles);
    }

    this.cycles -= cyclesPerFrame;
    this.ppu.render();
  }
}
