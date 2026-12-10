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

/** 触屏按钮 → 手柄位。位序与 `Controller.buttons` 一致。 */
export const TOUCH_BUTTONS: Record<string, { bit: number }> = {
  a: { bit: 0 },
  b: { bit: 1 },
  select: { bit: 2 },
  start: { bit: 3 },
  up: { bit: 4 },
  down: { bit: 5 },
  left: { bit: 6 },
  right: { bit: 7 },
};

/** 设置/清除某个手柄位；触屏与键盘共用同一套状态。 */
export function setControllerBit(controller: Controller, bit: number, pressed: boolean) {
  if (pressed) {
    controller.state |= 1 << bit;
  } else {
    controller.state &= ~(1 << bit);
  }
}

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

/** 记录一根手指当前按住的按钮，pointerup 时精确释放。 */
interface TouchPress {
  button: HTMLElement;
  bit: number;
}

/**
 * 把触屏按钮绑定到 1P。
 *
 * 用 Pointer Events 而不是 touchstart：一根手指滑出按钮后仍能收到 pointerup，
 * 多个手指可以同时按住方向键和 A/B。返回解绑函数。
 */
export function bindTouch(controllers: Controller[], root: HTMLElement) {
  const active = new Map<number, TouchPress>();

  const buttonFrom = (target: EventTarget | null): HTMLElement | null => {
    if (!(target instanceof Element)) return null;
    return target.closest<HTMLElement>("[data-touch-btn]");
  };

  const release = (pointerId: number) => {
    const press = active.get(pointerId);
    if (!press) return;

    active.delete(pointerId);

    // 同一根手指之外的其它手指可能还按着同一个键
    const others = [...active.values()];
    if (!others.some((other) => other.button === press.button)) {
      press.button.classList.remove("is-pressed");
    }
    const controller = controllers[0];
    if (controller && !others.some((other) => other.bit === press.bit)) {
      setControllerBit(controller, press.bit, false);
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    const button = buttonFrom(event.target);
    if (!button) return;

    const name = button.dataset.touchBtn;
    const mapping = name ? TOUCH_BUTTONS[name] : undefined;
    const controller = controllers[0];
    if (!mapping || !controller) return;

    event.preventDefault();
    active.set(event.pointerId, { button, bit: mapping.bit });
    button.classList.add("is-pressed");
    setControllerBit(controller, mapping.bit, true);

    // 捕获指针：手指滑出按钮范围后仍能收到 up/cancel
    try {
      button.setPointerCapture(event.pointerId);
    } catch {
      // 某些浏览器在被动事件里不允许捕获，忽略即可
    }
  };

  const onPointerUp = (event: PointerEvent) => release(event.pointerId);
  const onPointerCancel = (event: PointerEvent) => release(event.pointerId);
  const onContextMenu = (event: Event) => event.preventDefault();

  root.addEventListener("pointerdown", onPointerDown);
  root.addEventListener("pointerup", onPointerUp);
  root.addEventListener("pointercancel", onPointerCancel);
  root.addEventListener("contextmenu", onContextMenu);

  return () => {
    for (const pointerId of [...active.keys()]) release(pointerId);
    root.removeEventListener("pointerdown", onPointerDown);
    root.removeEventListener("pointerup", onPointerUp);
    root.removeEventListener("pointercancel", onPointerCancel);
    root.removeEventListener("contextmenu", onContextMenu);
  };
}
