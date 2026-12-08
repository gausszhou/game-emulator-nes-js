import type { NES } from "@gausszhou/nes";
import type { Screen } from "./screen";

/**
 * 播放器：把无头的 `@gausszhou/nes` 接到浏览器上。
 *
 * 职责是「帧循环 + 绘制」，模拟逻辑一概不碰；后续音频输出也从这里挂。
 */
export class Player {
  private nes: NES;
  private screen: Screen;
  private rafId = 0;
  private running = false;

  constructor(nes: NES, screen: Screen) {
    this.nes = nes;
    this.screen = screen;
  }

  /** 跑一帧并绘制。 */
  draw() {
    this.nes.runFrame();
    this.screen.render(this.nes.frameBuffer);
  }

  start() {
    if (this.running) return;
    this.running = true;

    const frame = () => {
      if (!this.running) return;
      this.draw();
      this.rafId = requestAnimationFrame(frame);
    };
    this.rafId = requestAnimationFrame(frame);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }
}
