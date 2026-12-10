import { Bus } from "./Bus";
import { Cartridge } from "./device/Cartridge";
import { Controller } from "./device/Controller";
import { createMapper } from "./mapper/factory";
import type { MapperState } from "./mapper/Mapper";
import { APU, type APUState } from "./processor/APU";
import { CPU, type CPUState } from "./processor/CPU";
import { PPU, type PPUState } from "./processor/PPU";

/** NTSC 下每帧的 CPU 周期数。 */
const CYCLES_PER_FRAME = 29780;

/** 存档格式版本；字段变化时递增，旧存档会被拒绝。 */
export const SAVE_STATE_VERSION = 1;

export interface ControllerState {
  state: number;
  strobe: boolean;
  index: number;
}

export interface CartridgeState {
  prgRam: number[];
  /** 只有 CHR RAM 卡带才需要保存图案表。 */
  chr: number[] | null;
  mirroring: string;
}

export interface NESState {
  version: number;
  cycles: number;
  cpu: CPUState;
  ppu: PPUState;
  apu: APUState;
  mapper: MapperState;
  cartridge: CartridgeState;
  controllers: ControllerState[];
}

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
    this.ppu.reset();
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

  /**
   * 导出完整模拟器状态（CPU / PPU / APU / Mapper / 卡带 RAM / 手柄）。
   *
   * 返回纯 JSON 数据，宿主可以自己决定存 localStorage、文件还是别处；
   * 帧缓冲与音频环形缓冲不保存，恢复后会重新生成。
   */
  saveState(): NESState {
    if (!this.cartridge) throw new Error("没有卡带，无法保存状态");
    const mapper = this.bus.mapper;

    return {
      version: SAVE_STATE_VERSION,
      cycles: this.cycles,
      cpu: this.cpu.saveState(),
      ppu: this.ppu.saveState(),
      apu: this.apu.saveState(),
      mapper: mapper ? mapper.saveState() : {},
      cartridge: {
        prgRam: Array.from(this.cartridge.prgRam),
        chr: this.cartridge.hasChrRam ? Array.from(this.cartridge.chr) : null,
        mirroring: this.cartridge.mirroring,
      },
      controllers: this.controllers.map((controller) => ({
        state: controller.state,
        strobe: controller.strobe,
        index: controller.index,
      })),
    };
  }

  /** 恢复 `saveState()` 产生的状态；版本或尺寸不符时抛出明确错误。 */
  loadState(state: NESState): void {
    if (!state || state.version !== SAVE_STATE_VERSION) {
      throw new Error(`不支持的存档版本：${state?.version ?? "未知"}`);
    }
    if (!this.cartridge || !this.bus.mapper) throw new Error("没有卡带，无法读取状态");

    const prgRam = state.cartridge?.prgRam;
    if (!Array.isArray(prgRam) || prgRam.length !== this.cartridge.prgRam.length) {
      throw new Error("存档中的 PRG RAM 尺寸不匹配");
    }

    const chr = state.cartridge.chr;
    if (this.cartridge.hasChrRam) {
      if (!Array.isArray(chr) || chr.length !== this.cartridge.chr.length) {
        throw new Error("存档中的 CHR RAM 尺寸不匹配");
      }
    }

    this.cpu.loadState(state.cpu);
    this.ppu.loadState(state.ppu);
    this.apu.loadState(state.apu);
    this.bus.mapper.loadState(state.mapper ?? {});
    this.cycles = state.cycles;

    this.cartridge.prgRam.set(prgRam);
    if (this.cartridge.hasChrRam && chr) this.cartridge.chr.set(chr);
    this.cartridge.mirroring = state.cartridge.mirroring as typeof this.cartridge.mirroring;

    state.controllers.forEach((saved, index) => {
      const controller = this.controllers[index];
      if (!controller) return;
      controller.state = saved.state & 0xff;
      controller.strobe = saved.strobe;
      controller.index = saved.index;
    });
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
