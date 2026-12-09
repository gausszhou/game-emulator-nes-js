import { describe, expect, it } from "vitest";
import {
  batteryKey,
  clearBattery,
  loadBattery,
  saveBattery,
  type StorageLike,
} from "../src/save-store";

/** 内存版 localStorage，避免测试依赖浏览器环境。 */
function createStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

describe("电池存档持久化", () => {
  it("按 ROM 名与大小区分存档", () => {
    expect(batteryKey("zelda.nes", 131072)).toBe("nes-battery:zelda.nes:131072");
  });

  it("写入后能原样读回", () => {
    const storage = createStorage();
    const data = new Uint8Array([0, 1, 2, 0xfe, 0xff]);

    expect(saveBattery(storage, "a.nes", 100, data)).toBe(true);

    const loaded = loadBattery(storage, "a.nes", 100);
    expect(loaded).not.toBeNull();
    expect([...loaded!]).toEqual([0, 1, 2, 0xfe, 0xff]);
  });

  it("没有存档时返回 null", () => {
    const storage = createStorage();
    expect(loadBattery(storage, "b.nes", 100)).toBeNull();
  });

  it("不同 ROM 名或大小互不影响", () => {
    const storage = createStorage();
    saveBattery(storage, "a.nes", 100, new Uint8Array([1]));
    expect(loadBattery(storage, "a.nes", 200)).toBeNull();
    expect(loadBattery(storage, "b.nes", 100)).toBeNull();
  });

  it("数据损坏时当作没有存档", () => {
    const storage = createStorage();
    storage.setItem(batteryKey("c.nes", 100), "这不是 base64!!");
    expect(loadBattery(storage, "c.nes", 100)).toBeNull();
  });

  it("写入失败（配额满）时返回 false 而不抛异常", () => {
    const storage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    };

    expect(saveBattery(storage, "d.nes", 100, new Uint8Array([1]))).toBe(false);
  });

  it("可以清除存档", () => {
    const storage = createStorage();
    saveBattery(storage, "e.nes", 100, new Uint8Array([9]));
    clearBattery(storage, "e.nes", 100);
    expect(loadBattery(storage, "e.nes", 100)).toBeNull();
  });
});
