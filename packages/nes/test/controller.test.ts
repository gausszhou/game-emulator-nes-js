import { describe, expect, it } from "vitest";
import { NES } from "../src/index";
import { buildRom } from "./helpers/rom";

function createNES() {
  const nes = new NES();
  nes.loadROM(buildRom());
  return nes;
}

/** 按 A→B→Select→Start→Up→Down→Left→Right 依次读出 8 位。 */
function readAll(nes: NES, port = 0x4016): number[] {
  nes.bus.write(0x4016, 1);
  nes.bus.write(0x4016, 0);

  const bits: number[] = [];
  for (let i = 0; i < 8; i++) bits.push(nes.bus.read(port));
  return bits;
}

describe("Controller / 移位读取", () => {
  it("未按键时读出全 0，第 8 位之后恒为 1", () => {
    const nes = createNES();
    expect(readAll(nes)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);

    // 硬件在第 9 位起固定返回 1，不会回卷成 A
    expect(nes.bus.read(0x4016)).toBe(1);
    expect(nes.bus.read(0x4016)).toBe(1);
  });

  it("按键出现在正确的位次", () => {
    const nes = createNES();
    const controller = nes.controllers[0]!;
    controller.state = 1 << controller.buttons.START; // 第 4 位

    expect(readAll(nes)).toEqual([0, 0, 0, 1, 0, 0, 0, 0]);
  });

  it("A 与 RIGHT 同时按下时两端都为 1", () => {
    const nes = createNES();
    const controller = nes.controllers[0]!;
    controller.state = (1 << controller.buttons.A) | (1 << controller.buttons.RIGHT);

    expect(readAll(nes)).toEqual([1, 0, 0, 0, 0, 0, 0, 1]);
  });

  it("strobe 高电平期间恒定返回 A", () => {
    const nes = createNES();
    const controller = nes.controllers[0]!;
    controller.state = 1 << controller.buttons.A;

    nes.bus.write(0x4016, 1);
    expect(nes.bus.read(0x4016)).toBe(1);
    expect(nes.bus.read(0x4016)).toBe(1); // 状态机不前进

    nes.bus.write(0x4016, 0);
    expect(readAll(nes).slice(1)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it("重新拉高 strobe 会重置读取序号", () => {
    const nes = createNES();
    const controller = nes.controllers[0]!;
    controller.state = 1 << controller.buttons.B;

    readAll(nes); // 读满 8 位
    expect(readAll(nes)).toEqual([0, 1, 0, 0, 0, 0, 0, 0]); // 仍从 A 位开始
  });

  it("2P 走 $4017，与 1P 相互独立", () => {
    const nes = createNES();
    nes.controllers[1]!.state = 1 << nes.controllers[1]!.buttons.LEFT;

    expect(readAll(nes, 0x4017)).toEqual([0, 0, 0, 0, 0, 0, 1, 0]);
    expect(readAll(nes, 0x4016)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
});
