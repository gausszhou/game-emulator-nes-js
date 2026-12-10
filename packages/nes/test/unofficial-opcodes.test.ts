import { describe, expect, it } from "vitest";
import { createCPU } from "./helpers/cpu";

/**
 * 未定义操作码中行为相对稳定的那一批。
 *
 * 覆盖 ROADMAP 阶段 2 剩下的 KIL/JAM、ANC、ALR、ARR、AXS、ANE、
 * LAS、SHA/SHX/SHY/TAS。语义按 nesdev 与主流 6502 实现的「稳定行为」处理。
 */
describe("CPU / 未定义操作码：算术与逻辑", () => {
  it("ANC：AND 立即数，结果最高位送进 C", () => {
    const nes = createCPU([0x0b, 0x80]); // ANC #$80
    nes.cpu.A = 0x80;
    nes.cpu.P &= ~0x01;

    expect(nes.cpu.step()).toBe(2);
    expect(nes.cpu.A).toBe(0x80);
    expect(nes.cpu.P & 0x01).toBe(0x01);
    expect(nes.cpu.P & 0x80).toBe(0x80);
  });

  it("ALR：AND 后逻辑右移，最低位送进 C", () => {
    const nes = createCPU([0x4b, 0x01]); // ALR #$01
    nes.cpu.A = 0x03;

    expect(nes.cpu.step()).toBe(2);
    expect(nes.cpu.A).toBe(0x00);
    expect(nes.cpu.P & 0x01).toBe(0x01);
    expect(nes.cpu.P & 0x02).toBe(0x02);
  });

  it("ARR：AND 后带进位右移，C/V 取结果的位 6/5", () => {
    const nes = createCPU([0x6b, 0x80]); // ARR #$80
    nes.cpu.A = 0x80;
    nes.cpu.P &= ~0x01;

    expect(nes.cpu.step()).toBe(2);
    expect(nes.cpu.A).toBe(0x40);
    expect(nes.cpu.P & 0x01).toBe(0x01); // 结果位 6
    expect(nes.cpu.P & 0x40).toBe(0x40); // 位 6 xor 位 5
    expect(nes.cpu.P & 0x80).toBe(0x00);
  });

  it("AXS：X = (A & X) - 立即数", () => {
    const nes = createCPU([0xcb, 0x05]); // AXS #$05
    nes.cpu.A = 0x10;
    nes.cpu.X = 0x0f;
    nes.cpu.P |= 0x01;

    expect(nes.cpu.step()).toBe(2);
    expect(nes.cpu.X).toBe(0xfb);
    expect(nes.cpu.P & 0x01).toBe(0x00); // 借位
    expect(nes.cpu.P & 0x80).toBe(0x80);
  });

  it("ANE：A = (A | 0xEE) & X & 立即数", () => {
    const nes = createCPU([0x8b, 0xff]); // ANE #$FF
    nes.cpu.A = 0x00;
    nes.cpu.X = 0xff;

    expect(nes.cpu.step()).toBe(2);
    expect(nes.cpu.A).toBe(0xee);
  });
});

describe("CPU / 未定义操作码：读写类", () => {
  it("LAS：A = X = S = 内存 & S", () => {
    const nes = createCPU([0xbb, 0x34, 0x12]); // LAS $1234,Y
    nes.bus.write(0x1234, 0x0f);
    nes.cpu.SP = 0xf0;

    expect(nes.cpu.step()).toBe(4);
    expect(nes.cpu.A).toBe(0x00);
    expect(nes.cpu.X).toBe(0x00);
    expect(nes.cpu.SP).toBe(0x00);
    expect(nes.cpu.P & 0x02).toBe(0x02);
  });

  it("SHA：写 A & X & (地址高 + 1)", () => {
    const nes = createCPU([0x9f, 0x34, 0x12]); // SHA $1234,Y
    nes.cpu.A = 0xff;
    nes.cpu.X = 0x0f;

    expect(nes.cpu.step()).toBe(5);
    // 0x12 + 1 = 0x13；0xFF & 0x0F & 0x13 = 0x03
    expect(nes.bus.read(0x1234)).toBe(0x03);
  });

  it("SHX：写 X & (地址高 + 1)", () => {
    const nes = createCPU([0x9e, 0x00, 0x12]); // SHX $1200,Y
    nes.cpu.X = 0xff;
    nes.cpu.Y = 0xff;

    expect(nes.cpu.step()).toBe(5);
    expect(nes.bus.read(0x12ff)).toBe(0x13);
  });

  it("SHY：写 Y & (地址高 + 1)", () => {
    const nes = createCPU([0x9c, 0x00, 0x12]); // SHY $1200,X
    nes.cpu.X = 0xff;
    nes.cpu.Y = 0xff;

    expect(nes.cpu.step()).toBe(5);
    expect(nes.bus.read(0x12ff)).toBe(0x13);
  });

  it("TAS：S = A & X，再写 S & (地址高 + 1)", () => {
    const nes = createCPU([0x9b, 0x00, 0x12]); // TAS $1200,Y
    nes.cpu.A = 0xff;
    nes.cpu.X = 0x0f;

    expect(nes.cpu.step()).toBe(5);
    expect(nes.cpu.SP).toBe(0x0f);
    expect(nes.bus.read(0x1200)).toBe(0x03); // 0x0F & 0x13
  });
});

describe("CPU / KIL（JAM）", () => {
  it("KIL 之后停止取指，只有复位恢复", () => {
    const nes = createCPU([0x02, 0xea]); // KIL
    const pc = nes.cpu.PC;

    expect(nes.cpu.step()).toBe(2);
    expect(nes.cpu.halted).toBe(true);
    // 操作码已经取出，PC 停在 KIL 的下一个字节；之后不再前进
    expect(nes.cpu.PC).toBe(pc + 1);

    // 不取指、也不前进 PC，但周期仍往前走，避免外层死循环
    expect(nes.cpu.step()).toBe(1);
    expect(nes.cpu.PC).toBe(pc + 1);
    expect(nes.cpu.halted).toBe(true);
  });
});
