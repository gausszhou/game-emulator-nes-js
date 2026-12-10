import type { NES } from "@gausszhou/nes";
import type { Audio } from "./audio";
import type { Screen } from "./screen";

/** NTSC 帧间隔（毫秒）。 */
const FRAME_MS = 1000 / 60;
/** 标签页切回来时的最大补偿量，避免一次跑上百帧。 */
const MAX_CATCH_UP_MS = 100;
/** 单次 rAF 最多补几帧；4 倍速下也够用。 */
const MAX_FRAMES_PER_LOOP = 16;
const SPEEDS = [1, 2, 4] as const;

/** 面板要显示的运行时指标。 */
export interface PlayerStats {
  /** 最近 0.5 秒内实际模拟的帧数 / 秒（快进时会大于 60）。 */
  fps: number;
  /** 每模拟帧的平均耗时（毫秒）。 */
  frameMs: number;
  /** 当前倍速。 */
  speed: number;
  /** 是否暂停。 */
  paused: boolean;
}

/**
 * 播放器：把无头的 `@gausszhou/nes` 接到浏览器上。
 *
 * 用时间累加器驱动固定步长，屏幕刷新率是 60Hz 还是 144Hz 都不会让游戏变速。
 * 暂停、快进与运行指标也在这里维护，宿主只负责按钮接线。
 */
export class Player {
  private readonly nes: NES;
  private readonly screen: Screen;
  private readonly audio: Audio | null;
  private rafId = 0;
  private running = false;
  private paused = false;
  private speed = 1;
  private lastTime = 0;
  private accumulator = 0;

  private framesInWindow = 0;
  private windowStart = 0;
  private frameTimeEma = 0;

  readonly stats: PlayerStats = { fps: 0, frameMs: 0, speed: 1, paused: false };

  constructor(nes: NES, screen: Screen, audio: Audio | null = null) {
    this.nes = nes;
    this.screen = screen;
    this.audio = audio;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get currentSpeed(): number {
    return this.speed;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.paused = false;
    this.speed = 1;
    this.stats.paused = false;
    this.stats.speed = 1;
    this.stats.fps = 0;
    this.stats.frameMs = 0;
    this.frameTimeEma = 0;
    this.framesInWindow = 0;
    this.lastTime = performance.now();
    this.windowStart = this.lastTime;
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.loop);
  }

  stop() {
    this.running = false;
    this.paused = false;
    this.stats.paused = false;
    this.stats.fps = 0;
    this.stats.frameMs = 0;
    cancelAnimationFrame(this.rafId);
  }

  /** 暂停 / 继续，返回切换后的暂停状态。 */
  togglePause(): boolean {
    if (!this.running) return false;
    this.paused = !this.paused;
    this.stats.paused = this.paused;
    if (this.paused) {
      this.stats.fps = 0;
    } else {
      // 恢复时重置基准，避免把暂停期间的时间补成一大串帧
      this.lastTime = performance.now();
      this.accumulator = 0;
    }
    return this.paused;
  }

  setSpeed(speed: number): number {
    this.speed = SPEEDS.includes(speed as (typeof SPEEDS)[number]) ? speed : 1;
    this.stats.speed = this.speed;
    return this.speed;
  }

  /** 1× → 2× → 4× → 1×。 */
  cycleSpeed(): number {
    const index = SPEEDS.indexOf(this.speed as (typeof SPEEDS)[number]);
    return this.setSpeed(SPEEDS[(index + 1) % SPEEDS.length]!);
  }

  /**
   * 载入存档后刷新画面。
   *
   * 帧缓冲不在存档里；暂停状态下补跑一帧，让画面与新状态一致。
   */
  refresh() {
    if (!this.running) return;
    if (this.paused) this.nes.runFrame();
    this.screen.render(this.nes.frameBuffer);
    this.feedAudio();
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
    this.accumulator += delta * this.speed;

    if (!this.paused) {
      const start = performance.now();
      let frames = 0;

      while (this.accumulator >= FRAME_MS && frames < MAX_FRAMES_PER_LOOP) {
        this.nes.runFrame();
        this.accumulator -= FRAME_MS;
        frames++;
      }

      // 长时间卡顿后不要把欠账一路带下去
      if (this.accumulator > FRAME_MS * 32) this.accumulator = 0;

      if (frames > 0) {
        const perFrame = (performance.now() - start) / frames;
        this.frameTimeEma =
          this.frameTimeEma === 0 ? perFrame : this.frameTimeEma * 0.9 + perFrame * 0.1;
        this.stats.frameMs = this.frameTimeEma;
        this.framesInWindow += frames;
      }
    }

    if (now - this.windowStart >= 500) {
      this.stats.fps = this.paused ? 0 : (this.framesInWindow * 1000) / (now - this.windowStart);
      this.framesInWindow = 0;
      this.windowStart = now;
    }

    this.screen.render(this.nes.frameBuffer);
    this.feedAudio();
    this.rafId = requestAnimationFrame(this.loop);
  };
}
