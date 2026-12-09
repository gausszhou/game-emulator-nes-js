import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NES } from "../src/index";

/**
 * nestest 指令级一致性测试。
 *
 * ROM 与参考日志不进仓库（见 Q8 的约定），用 `pnpm fetch:nestest` 拉取；
 * 缺少资产时整组 skip，保证 `git clone && pnpm test` 永远不依赖网络。
 *
 * 日志里每行是「执行该指令之前」的寄存器快照。日志的 CYC 列是 PPU 点（CPU 周期 × 3），
 * 且按 8 位回卷，因此这里只比较相邻两行之间的增量。
 */
const here = dirname(fileURLToPath(import.meta.url));
const romPath = join(here, "../../../.tmp/nestest/nestest.nes");
const logPath = join(here, "../../../.tmp/nestest/nestest.log");

const hasAssets = existsSync(romPath) && existsSync(logPath);
const describeIf = hasAssets ? describe : describe.skip;

/**
 * nestest 官方指令部分的条数上限：第 5260 条起是带 `*` 的非法操作码（LAX 等），
 * 本项目暂不实现，见 ROADMAP 阶段 2 的 P1 项。
 */
const OFFICIAL_INSTRUCTIONS = 5259;

interface Snapshot {
  pc: number;
  a: number;
  x: number;
  y: number;
  p: number;
  sp: number;
  /** 帧内绝对点数 = SL × 341 + CYC，用于跨扫描线比较周期。 */
  dots: number;
}

const LINE_RE =
  /^([0-9A-Fa-f]{4})\s+.*?A:([0-9A-Fa-f]{2}) X:([0-9A-Fa-f]{2}) Y:([0-9A-Fa-f]{2}) P:([0-9A-Fa-f]{2}) SP:([0-9A-Fa-f]{2}) CYC:\s*(\d+) SL:\s*(-?\d+)/;

const DOTS_PER_SCANLINE = 341;
const DOTS_PER_FRAME = 341 * 262;

/** 预渲染扫描线在日志里记为 -1，等价于 261。 */
function normaliseScanline(scanline: number): number {
  return scanline < 0 ? scanline + 262 : scanline;
}

function parseLine(line: string): Snapshot | null {
  const match = LINE_RE.exec(line);
  if (!match) return null;
  return {
    pc: parseInt(match[1], 16),
    a: parseInt(match[2], 16),
    x: parseInt(match[3], 16),
    y: parseInt(match[4], 16),
    p: parseInt(match[5], 16),
    sp: parseInt(match[6], 16),
    dots: normaliseScanline(parseInt(match[8], 10)) * DOTS_PER_SCANLINE + parseInt(match[7], 10),
  };
}

function hex(value: number, digits = 2): string {
  return value.toString(16).toUpperCase().padStart(digits, "0");
}

function describeState(state: Omit<Snapshot, "dots">): string {
  return `PC:${hex(state.pc, 4)} A:${hex(state.a)} X:${hex(state.x)} Y:${hex(state.y)} P:${hex(state.p)} SP:${hex(state.sp)}`;
}

describeIf("nestest / CPU 指令级一致性", () => {
  it(`前 ${OFFICIAL_INSTRUCTIONS} 条官方指令与参考日志完全一致`, () => {
    const nes = new NES();
    nes.loadROM(new Uint8Array(readFileSync(romPath)));

    const cpu = nes.cpu;
    cpu.PC = 0xc000; // nestest 自动化入口
    cpu.SP = 0xfd;
    cpu.A = 0;
    cpu.X = 0;
    cpu.Y = 0;
    cpu.P = 0x24;
    cpu.cycles = 0;

    const lines = readFileSync(logPath, "utf8")
      .split(/\r?\n/)
      .filter((line) => line.length > 0);

    const total = Math.min(OFFICIAL_INSTRUCTIONS, lines.length);
    const failures: string[] = [];

    let previousExpected: Snapshot | null = null;
    let previousCycles = cpu.cycles;

    for (let i = 0; i < total; i++) {
      const expected = parseLine(lines[i]);
      if (!expected) throw new Error(`nestest 日志第 ${i + 1} 行无法解析：${lines[i]}`);

      const actual = { pc: cpu.PC, a: cpu.A, x: cpu.X, y: cpu.Y, p: cpu.P, sp: cpu.SP };

      if (describeState(actual) !== describeState(expected)) {
        failures.push(`#${i + 1} 期望 ${describeState(expected)}，实际 ${describeState(actual)}`);
        if (failures.length >= 5) break;
      }

      if (previousExpected) {
        let expectedDelta = expected.dots - previousExpected.dots;
        if (expectedDelta < 0) expectedDelta += DOTS_PER_FRAME; // 跨帧回卷
        const actualDelta = (cpu.cycles - previousCycles) * 3;
        if (expectedDelta !== actualDelta) {
          failures.push(
            `#${i + 1} 周期不符：期望 ${expectedDelta / 3} 个 CPU 周期（${expectedDelta} 点），实际 ${(cpu.cycles - previousCycles)} 个（${actualDelta} 点）`,
          );
          if (failures.length >= 5) break;
        }
      }

      previousExpected = expected;
      previousCycles = cpu.cycles;
      cpu.step();
    }

    expect(failures).toEqual([]);
  });
});
