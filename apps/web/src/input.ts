import type { Controller } from "@gausszhou/nes";

/**
 * 键盘 → 手柄位掩码。
 *
 * 位序必须与 `Controller.buttons` 一致（A=0 … RIGHT=7），这里直接用数字保持零依赖。
 */
const DEFAULT_KEYMAP: Record<string, number> = {
  KeyZ: 0, // A
  KeyX: 1, // B
  ShiftRight: 2, // SELECT
  Enter: 3, // START
  ArrowUp: 4,
  ArrowDown: 5,
  ArrowLeft: 6,
  ArrowRight: 7,
};

function setPressed(
  event: KeyboardEvent,
  controllers: Controller[],
  keymap: Record<string, number>,
  pressed: boolean,
) {
  const bit = keymap[event.code];
  const controller = controllers[0];
  if (bit === undefined || controller === undefined) return;

  event.preventDefault();
  if (pressed) {
    controller.state |= 1 << bit;
  } else {
    controller.state &= ~(1 << bit);
  }
}

/** 绑定键盘到 1P 手柄，返回解绑函数。 */
export function bindKeyboard(controllers: Controller[], keymap: Record<string, number> = DEFAULT_KEYMAP) {
  const onKeyDown = (event: KeyboardEvent) => setPressed(event, controllers, keymap, true);
  const onKeyUp = (event: KeyboardEvent) => setPressed(event, controllers, keymap, false);

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  return () => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
  };
}
