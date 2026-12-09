/**
 * Canvas 屏幕：把 PPU 的帧缓冲绘制到 DOM。
 *
 * 帧缓冲是 256×240 的小端 RGBA（`0xAABBGGRR`），所以可以先整体 `set()` 进
 * `ImageData` 的 32 位视图，再用 `drawImage` 一次性放大——而不是逐像素 `fillRect`。
 */
export class Screen {
  readonly canvas: HTMLCanvasElement;
  readonly width = 256;
  readonly height = 240;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly scale: number;
  private readonly buffer: HTMLCanvasElement;
  private readonly bufferCtx: CanvasRenderingContext2D;
  private readonly imageData: ImageData;
  private readonly pixels: Uint32Array;

  constructor(container: HTMLElement, scale = 3) {
    this.scale = scale;

    this.canvas = document.createElement("canvas");
    this.canvas.className = "screen";
    // 位图按 3 倍放大，显示尺寸交给 CSS：小窗口下要能缩，否则会把界面挤出可视区
    this.canvas.width = this.width * scale;
    this.canvas.height = this.height * scale;

    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("无法获取 2D 绘图上下文");
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;

    // 离屏的 1:1 画布，putImageData 之后整体放大
    this.buffer = document.createElement("canvas");
    this.buffer.width = this.width;
    this.buffer.height = this.height;

    const bufferCtx = this.buffer.getContext("2d");
    if (!bufferCtx) throw new Error("无法获取离屏 2D 绘图上下文");
    this.bufferCtx = bufferCtx;

    this.imageData = bufferCtx.createImageData(this.width, this.height);
    this.pixels = new Uint32Array(this.imageData.data.buffer);

    // 插到最前面：CRT 扫描线与待机提示要压在画面之上
    container.prepend(this.canvas);
  }

  /** 关机时清成黑屏。 */
  clear() {
    this.ctx.fillStyle = "#000";
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
  }

  render(frameBuffer: Uint32Array) {
    this.pixels.set(frameBuffer);
    this.bufferCtx.putImageData(this.imageData, 0, 0);

    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(this.buffer, 0, 0, this.width * this.scale, this.height * this.scale);
  }
}
