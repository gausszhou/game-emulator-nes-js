import { describe, expect, it } from "vitest";
import { formatHud } from "../src/hud";

describe("性能面板文字", () => {
  it("显示四舍五入后的 FPS、两位小数的帧耗时与倍速", () => {
    expect(formatHud({ fps: 59.6, frameMs: 1.234, speed: 2, paused: false })).toEqual({
      fps: "60 FPS",
      frame: "1.23 ms",
      speed: "2×",
    });
  });

  it("暂停时 FPS 位置显示 PAUSED", () => {
    expect(formatHud({ fps: 0, frameMs: 1, speed: 1, paused: true }).fps).toBe("PAUSED");
  });
});
