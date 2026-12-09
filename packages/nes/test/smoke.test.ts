import { describe, expect, it } from "vitest";
import { NES } from "../src/index";

describe("@gausszhou/nes", () => {
  it("能在无 DOM 环境下实例化", () => {
    const nes = new NES();
    expect(nes.controllers).toHaveLength(2);
    expect(nes.cartridge).toBeNull();
  });

  it("帧缓冲尺寸为 256×240", () => {
    const nes = new NES();
    expect(nes.frameBuffer).toHaveLength(256 * 240);
  });

  it("控制器按硬件位序移位读取", () => {
    const nes = new NES();
    const controller = nes.controllers[0];
    if (!controller) throw new Error("缺少 1P 手柄");

    controller.state = 0b0000_0001; // A
    const bits = Array.from({ length: 9 }, () => controller.read());
    expect(bits.slice(0, 8)).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
  });
});
