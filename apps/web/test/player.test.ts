import { afterEach, describe, expect, it, vi } from "vitest";
import { NES } from "@gausszhou/nes";
import { Player } from "../src/player";
import type { Screen } from "../src/screen";

afterEach(() => {
  vi.unstubAllGlobals();
});

function createPlayer() {
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});

  const screen = { render: () => {} } as unknown as Screen;
  return new Player(new NES(), screen);
}

describe("Player 运行控制", () => {
  it("倍速在 1× / 2× / 4× 之间循环", () => {
    const player = createPlayer();
    player.start();

    expect(player.currentSpeed).toBe(1);
    expect(player.cycleSpeed()).toBe(2);
    expect(player.stats.speed).toBe(2);
    expect(player.cycleSpeed()).toBe(4);
    expect(player.cycleSpeed()).toBe(1);
  });

  it("暂停与恢复会同步 stats.paused", () => {
    const player = createPlayer();
    player.start();

    expect(player.togglePause()).toBe(true);
    expect(player.isPaused).toBe(true);
    expect(player.stats.paused).toBe(true);

    expect(player.togglePause()).toBe(false);
    expect(player.isPaused).toBe(false);
    expect(player.stats.paused).toBe(false);
  });

  it("停止后不能暂停，倍速与指标归位", () => {
    const player = createPlayer();
    player.start();
    player.cycleSpeed();
    player.togglePause();
    player.stop();

    expect(player.isRunning).toBe(false);
    expect(player.isPaused).toBe(false);
    expect(player.stats.fps).toBe(0);
    expect(player.togglePause()).toBe(false);
  });
});
