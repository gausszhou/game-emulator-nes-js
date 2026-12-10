import { describe, expect, it } from "vitest";
import type { StorageLike } from "../src/save-store";
import {
  clearState,
  hasState,
  loadState,
  saveState,
  stateKey,
} from "../src/state-store";

function createStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

describe("即时存档持久化", () => {
  it("按 ROM 名与大小区分，且与电池存档使用不同前缀", () => {
    expect(stateKey("mario.nes", 40960)).toBe("nes-state:mario.nes:40960");
  });

  it("对象写入后能原样读回", () => {
    const storage = createStorage();
    const state = { version: 1, cpu: { PC: 0x8000 }, ram: [1, 2, 3] };

    expect(saveState(storage, "a.nes", 100, state)).toBe(true);
    expect(loadState(storage, "a.nes", 100)).toEqual(state);
  });

  it("没有存档时返回 null，hasState 为 false", () => {
    const storage = createStorage();
    expect(loadState(storage, "b.nes", 100)).toBeNull();
    expect(hasState(storage, "b.nes", 100)).toBe(false);
  });

  it("不同 ROM 名或大小互不影响", () => {
    const storage = createStorage();
    saveState(storage, "a.nes", 100, { value: 1 });
    expect(loadState(storage, "a.nes", 200)).toBeNull();
    expect(loadState(storage, "b.nes", 100)).toBeNull();
  });

  it("数据损坏或不是对象时当作没有存档", () => {
    const storage = createStorage();
    storage.setItem(stateKey("c.nes", 100), "not json");
    expect(loadState(storage, "c.nes", 100)).toBeNull();

    storage.setItem(stateKey("c.nes", 100), "42");
    expect(loadState(storage, "c.nes", 100)).toBeNull();
  });

  it("写入失败（配额满）时返回 false 而不抛异常", () => {
    const storage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    };

    expect(saveState(storage, "d.nes", 100, { value: 1 })).toBe(false);
  });

  it("可以清除与查询状态", () => {
    const storage = createStorage();
    saveState(storage, "e.nes", 100, { value: 9 });
    expect(hasState(storage, "e.nes", 100)).toBe(true);

    clearState(storage, "e.nes", 100);
    expect(hasState(storage, "e.nes", 100)).toBe(false);
  });
});
