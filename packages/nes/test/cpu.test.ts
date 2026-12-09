import { describe, expect, it } from "vitest";
import { NES } from "../src/index";
import { buildRom } from "./helpers/rom";

/** 把程序写进 PRG RAM（$6000 起）并从那里开始执行。 */
function createCPU(program: number[], start = 0x6000) {
  const nes = new NES();
  nes.loadROM(buildRom());
  program.forEach((byte, index) => nes.bus.write(start + index, byte));
  nes.cpu.PC = start;
  nes.cpu.SP = 0xfd;
  nes.cpu.P = 0x24;
  return nes;
}

describe("CPU / 指令与标志位", () => {
  it("LDA 立即数：设置 N/Z 并返回 2 周期", () => {
    const nes = createCPU([0xa9, 0x80]); // LDA #$80
    expect(nes.cpu.step()).toBe(2);
    expect(nes.cpu.A).toBe(0x80);
    expect(nes.cpu.P & 0x80).toBe(0x80); // N
    expect(nes.cpu.P & 0x02).toBe(0); // Z

    const zero = createCPU([0xa9, 0x00]);
    zero.cpu.step();
    expect(zero.cpu.P & 0x02).toBe(0x02); // Z
  });

  it("ADC：进位与溢出标志", () => {
    const nes = createCPU([0x69, 0x50]); // ADC #$50
    nes.cpu.A = 0x50;
    nes.cpu.step();
    expect(nes.cpu.A).toBe(0xa0);
    expect(nes.cpu.P & 0x40).toBe(0x40); // V：正 + 正 = 负
    expect(nes.cpu.P & 0x01).toBe(0); // C

    const carry = createCPU([0x69, 0x01]);
    carry.cpu.A = 0xff;
    carry.cpu.step();
    expect(carry.cpu.A).toBe(0x00);
    expect(carry.cpu.P & 0x01).toBe(0x01); // C
    expect(carry.cpu.P & 0x02).toBe(0x02); // Z
  });

  it("SBC：借位与结果", () => {
    const nes = createCPU([0xe9, 0x01]); // SBC #$01
    nes.cpu.A = 0x00;
    nes.cpu.P |= 0x01; // 借用位取反：C=1 表示无借位
    nes.cpu.step();
    expect(nes.cpu.A).toBe(0xff);
    expect(nes.cpu.P & 0x01).toBe(0); // 借位发生
    expect(nes.cpu.P & 0x80).toBe(0x80); // N
  });

  it("CMP：比较结果只影响标志位", () => {
    const nes = createCPU([0xc9, 0x10]); // CMP #$10
    nes.cpu.A = 0x20;
    nes.cpu.step();
    expect(nes.cpu.A).toBe(0x20);
    expect(nes.cpu.P & 0x01).toBe(0x01); // A >= M

    const less = createCPU([0xc9, 0x10]);
    less.cpu.A = 0x0f;
    less.cpu.step();
    expect(less.cpu.P & 0x01).toBe(0);
    expect(less.cpu.P & 0x80).toBe(0x80);
  });

  it("BIT：把最高两位移入 N/V", () => {
    const nes = createCPU([0x24, 0x10]); // BIT $10
    nes.bus.write(0x0010, 0xc0);
    nes.cpu.A = 0x01;
    nes.cpu.step();
    expect(nes.cpu.P & 0x80).toBe(0x80); // N
    expect(nes.cpu.P & 0x40).toBe(0x40); // V
    expect(nes.cpu.P & 0x02).toBe(0x02); // Z：A & M == 0
  });

  it("JSR / RTS 正确往返", () => {
    // $6000: JSR $6010 ; $6003: NOP ; $6010: RTS
    const nes = createCPU([0x20, 0x10, 0x60, 0xea]);
    nes.bus.write(0x6010, 0x60);
    expect(nes.cpu.step()).toBe(6);
    expect(nes.cpu.PC).toBe(0x6010);
    nes.cpu.step(); // RTS
    expect(nes.cpu.PC).toBe(0x6003);
  });

  it("JMP ($xxFF) 复现跨页缺陷", () => {
    const nes = createCPU([0x6c, 0xff, 0x12]); // JMP ($12FF)
    nes.bus.write(0x12ff, 0x34); // 低字节
    nes.bus.write(0x1200, 0xab); // 高字节取自同一页开头
    nes.bus.write(0x1300, 0xcd); // 正确实现会读到这里
    expect(nes.cpu.step()).toBe(5);
    expect(nes.cpu.PC).toBe(0xab34);
  });

  it("分支：命中 +1 周期，跨页再 +1", () => {
    // 起始 $60FC：取完操作数后 PC=$60FE，+$7F 到 $617D → 跨页，共 4 周期
    const nes = createCPU([0xf0, 0x7f], 0x60fc);
    nes.cpu.P |= 0x02; // Z=1
    expect(nes.cpu.step()).toBe(4);
    expect(nes.cpu.PC).toBe(0x617d);

    // 不命中 → 2 周期
    const notTaken = createCPU([0xf0, 0x7f], 0x60fc);
    expect(notTaken.cpu.step()).toBe(2);

    // 命中但不跨页 → 3 周期（$6000：取完操作数 PC=$6002，+2 → $6004）
    const samePage = createCPU([0xf0, 0x02]);
    samePage.cpu.P |= 0x02;
    expect(samePage.cpu.step()).toBe(3);
  });

  it("(zp,X) 在零页内回卷", () => {
    const nes = createCPU([0xa1, 0xff]); // LDA ($FF,X)
    nes.cpu.X = 0x01; // $FF + 1 = $00
    nes.bus.write(0x0000, 0x34);
    nes.bus.write(0x0001, 0x12);
    nes.bus.write(0x1234, 0x5a);
    nes.cpu.step();
    expect(nes.cpu.A).toBe(0x5a);
  });

  it("未定义操作码按 2 周期 NOP 处理而不越界", () => {
    const nes = createCPU([0x02, 0xff]);
    const pc = nes.cpu.PC;
    expect(nes.cpu.step()).toBe(2);
    expect(nes.cpu.PC).toBe(pc + 1);
  });

  it("ASL 累加器：进位来自最高位", () => {
    const nes = createCPU([0x0a]); // ASL A
    nes.cpu.A = 0x81;
    nes.cpu.step();
    expect(nes.cpu.A).toBe(0x02);
    expect(nes.cpu.P & 0x01).toBe(0x01);
  });

  it("PHA / PLA 通过栈往返", () => {
    const nes = createCPU([0x48, 0xa9, 0x00, 0x68]); // PHA; LDA #0; PLA
    nes.cpu.A = 0x7f;
    nes.cpu.step(); // PHA
    expect(nes.cpu.SP).toBe(0xfc);
    nes.cpu.step(); // LDA #0
    expect(nes.cpu.A).toBe(0x00);
    nes.cpu.step(); // PLA
    expect(nes.cpu.A).toBe(0x7f);
    expect(nes.cpu.SP).toBe(0xfd);
  });
});
