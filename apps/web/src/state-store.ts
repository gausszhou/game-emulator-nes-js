import type { StorageLike } from "./save-store";

/**
 * 即时存档（save state）的持久化。
 *
 * core 的 `NES.saveState()` 返回纯 JSON 数据；存到哪个槽位由宿主决定。
 * 与电池存档分开命名空间，避免「重置后读电池存档」和「读即时存档」互相覆盖。
 */

const PREFIX = "nes-state:";

/** 用 ROM 名 + 大小做 key，和电池存档保持一致。 */
export function stateKey(romName: string, size: number): string {
  return `${PREFIX}${romName}:${size}`;
}

export function saveState(
  storage: StorageLike,
  romName: string,
  size: number,
  state: unknown,
): boolean {
  try {
    storage.setItem(stateKey(romName, size), JSON.stringify(state));
    return true;
  } catch {
    return false; // 配额满 / 隐私模式，静默失败
  }
}

export function loadState<T = unknown>(
  storage: StorageLike,
  romName: string,
  size: number,
): T | null {
  const raw = storage.getItem(stateKey(romName, size));
  if (!raw) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return null;
    return parsed as T;
  } catch {
    return null; // 损坏的数据当作没有存档
  }
}

export function hasState(storage: StorageLike, romName: string, size: number): boolean {
  return storage.getItem(stateKey(romName, size)) !== null;
}

export function clearState(storage: StorageLike, romName: string, size: number): void {
  storage.removeItem(stateKey(romName, size));
}
