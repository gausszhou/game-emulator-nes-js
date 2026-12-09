import type { Controller } from "@gausszhou/nes";

/**
 * 键盘 → 手柄位掩码。
 *
 * 位序必须与 `Controller.buttons` 一致（A=0 … RIGHT=7），这里直接用数字保持零依赖。
 */
export const DEFAULT_KEYMAP_1: Record<string, number> = {
  KeyZ: 0, // A
  KeyX: 1, // B
  ShiftRight: 2, // SELECT
  Enter: 3, // START
  ArrowUp: 4,
  ArrowDown: 5,
  ArrowLeft: 6,
  ArrowRight: 7,
};

/** 2P：左手 WASD + 右手 JK，避免和 1P 抢方向键。 */
export const DEFAULT_KEYMAP_2: Record<string, number> = {
  KeyK: 0, // A
  KeyJ: 1, // B
  Comma: 2, // SELECT
  Period: 3, // START
  KeyW: 4,
  KeyS: 5,
  KeyA: 6,
  KeyD: 7,
};

const DEFAULT_KEYMAPS = [DEFAULT_KEYMAP_1, DEFAULT_KEYMAP_2];

function setPressed(event: KeyboardEvent, keymaps: Record<string, number>[], pressed: boolean) {
  let handled = false;

  for (let index = 0; index < keymaps.length; index++) {
    const keymap = keymaps[index];
    const bit = keymap[event.code];
    if (keymap === undefined || bit === undefined) continue;

    const controller: Controller | undefined = controllersRef[index];
    if (!controller) continue;

    handled = true;
    if (pressed) {
      controller.state |= 1 << bit;
    } else {
      controller.state &= ~(1 << bit);
    }
  }

  // 避免方向键 / 回车把页面滚走
  if (handled) event.preventDefault();
}

/** 当前绑定的手柄列表，供事件回调读取。 */
let controllersRef: Controller[] = [];

/**
 * 把键盘绑定到前两个手柄，返回解绑函数。
 *
 * 映射表按位置对应 `controllers`；只传 1P 映射时就只有 1P 可用。
 */
export function bindKeyboard(
  controllers: Controller[],
  keymaps: Record<string, number>[] = DEFAULT_KEYMAPS,
) {
  controllersRef = controllers;

  const onKeyDown = (event: KeyboardEvent) => setPressed(event, keymaps, true);
  const onKeyUp = (event: KeyboardEvent) => setPressed(event, keymaps, false);

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  return () => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    controllersRef = [];
  };
}
