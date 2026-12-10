import { describe, expect, it } from "vitest";
import { Controller } from "@gausszhou/nes";
import { DEFAULT_KEYMAP_1, TOUCH_BUTTONS, setControllerBit } from "../src/input";

describe("触屏 / 键盘输入映射", () => {
  it("触屏按钮覆盖全部 8 个手柄位且不重复", () => {
    const bits = Object.values(TOUCH_BUTTONS).map((mapping) => mapping.bit);
    expect(bits.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("键盘 1P 的 A/B/Start/Select 与触屏位一致", () => {
    expect(DEFAULT_KEYMAP_1.KeyZ).toBe(TOUCH_BUTTONS.a!.bit);
    expect(DEFAULT_KEYMAP_1.KeyX).toBe(TOUCH_BUTTONS.b!.bit);
    expect(DEFAULT_KEYMAP_1.Enter).toBe(TOUCH_BUTTONS.start!.bit);
    expect(DEFAULT_KEYMAP_1.ShiftRight).toBe(TOUCH_BUTTONS.select!.bit);
  });

  it("按下与松开只改对应位，不影响其他按键", () => {
    const controller = new Controller();

    setControllerBit(controller, TOUCH_BUTTONS.a!.bit, true);
    setControllerBit(controller, TOUCH_BUTTONS.right!.bit, true);
    expect(controller.state).toBe(0b1000_0001);

    setControllerBit(controller, TOUCH_BUTTONS.a!.bit, false);
    expect(controller.state).toBe(0b1000_0000);
  });
});
