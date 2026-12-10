import type { PlayerStats } from "./player";

/** 性能面板要显示的三段文字；暂停时 FPS 用 PAUSED 代替。 */
export interface HudText {
  fps: string;
  frame: string;
  speed: string;
}

export function formatHud(stats: PlayerStats): HudText {
  return {
    fps: stats.paused ? "PAUSED" : `${stats.fps.toFixed(0)} FPS`,
    frame: `${stats.frameMs.toFixed(2)} ms`,
    speed: `${stats.speed}×`,
  };
}
