import { Cartridge } from "./device/Cartridge";
import { Controller } from "./device/Controller";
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
  cpu: CPU;
  ppu: PPU;
  apu: APU;
  cartridge: Cartridge | null = null;
  controllers: Controller[] = [];
  cycles = 0;

  constructor() {
    this.cpu = new CPU();
    this.ppu = new PPU();
    this.apu = new APU();
    this.cartridge = null;
    this.controllers = [new Controller(), new Controller()];
    this.cycles = 0;
  }

  loadROM(data: Uint8Array) {
    this.cartridge = new Cartridge(data);
    this.cpu.loadROM(data);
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
