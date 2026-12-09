import type { NES } from "@gausszhou/nes";
import type { Audio } from "./audio";
import type { Screen } from "./screen";

/** NTSC 帧间隔（毫秒）。 */
const FRAME_MS = 1000 / 60;
/** 标签页切回来时的最大补偿量，避免一次跑上百帧。 */
const MAX_CATCH_UP_MS = 100;

/**
 * 播放器：把无头的 `@gausszhou/nes` 接到浏览器上。
 *
 * 用时间累加器驱动固定步长，屏幕刷新率是 60Hz 还是 144Hz 都不会让游戏变速。
 */
export class Player {
  private readonly nes: NES;
  private readonly screen: Screen;
  private readonly audio: Audio | null;
  private rafId = 0;
  private running = false;
  private lastTime = 0;
  private accumulator = 0;

  constructor(nes: NES, screen: Screen, audio: Audio | null = null) {
    this.nes = nes;
    this.screen = screen;
    this.audio = audio;
  }

  get isRunning(): boolean {
    return this.running;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  /** 把这一帧生成的采样交给音频链路；没有音频时同样要取走，避免环形缓冲堆满。 */
  private feedAudio() {
    const samples = this.nes.apu.drainSamples();
    if (samples.length > 0) this.audio?.push(samples);
  }

  private readonly loop = (now: number) => {
    if (!this.running) return;

    const delta = Math.min(now - this.lastTime, MAX_CATCH_UP_MS);
    this.lastTime = now;
    this.accumulator += delta;

    while (this.accumulator >= FRAME_MS) {
      this.nes.runFrame();
      this.accumulator -= FRAME_MS;
    }

    this.screen.render(this.nes.frameBuffer);
    this.feedAudio();
    this.rafId = requestAnimationFrame(this.loop);
  };
}
