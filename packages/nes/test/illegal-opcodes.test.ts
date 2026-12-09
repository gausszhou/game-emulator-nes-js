import { describe, expect, it } from "vitest";
import { createCPU } from "./helpers/cpu";

/**
 * 非法 / 未定义操作码。
 *
 * 只覆盖 nestest 后半段实际执行、且行为稳定的那一批：
 * LAX、SAX、DCP、ISB、SLO、RLA、SRE、RRA，加上 SBC 的别名 $EB 和剩余的 NOP 变体。
 * KIL/JAM、ARR、ALR、AXS 等不在此列（见 ROADMAP 阶段 2 的说明）。
 */
describe("CPU / 非法操作码", () => {
  it("LAX：同时载入 A 与 X", () => {
    const nes = createCPU([0xa7, 0x10]); // LAX $10
    nes.bus.write(0x0010, 0x42);
    expect(nes.cpu.step()).toBe(3);
    expect(nes.cpu.A).toBe(0x42);
    expect(nes.cpu.X).toBe(0x42);
  });

  it("SAX：写入 A & X", () => {
    const nes = createCPU([0x87, 0x10]); // SAX $10
    nes.cpu.A = 0x0f;
    nes.cpu.X = 0xf0;
    expect(nes.cpu.step()).toBe(3);
    expect(nes.bus.read(0x0010)).toBe(0x00);
  });

  it("DCP：内存减一后再与 A 比较", () => {
    const nes = createCPU([0xc7, 0x10]); // DCP $10
    nes.bus.write(0x0010, 0x05);
    nes.cpu.A = 0x04;
    expect(nes.cpu.step()).toBe(5);
    expect(nes.bus.read(0x0010)).toBe(0x04);
    expect(nes.cpu.P & 0x01).toBe(0x01); // C：A >= 内存
    expect(nes.cpu.P & 0x02).toBe(0x02); // Z：相等
  });

  it("ISB：内存加一后再做 SBC", () => {
    const nes = createCPU([0xe7, 0x10]); // ISB $10
    nes.bus.write(0x0010, 0x01);
    nes.cpu.A = 0x01;
    nes.cpu.P |= 0x01; // 无借位
    expect(nes.cpu.step()).toBe(5);
    expect(nes.bus.read(0x0010)).toBe(0x02);
    expect(nes.cpu.A).toBe(0xff); // 1 - 2
    expect(nes.cpu.P & 0x01).toBe(0); // 借位
    expect(nes.cpu.P & 0x80).toBe(0x80); // N
  });

  it("SLO：内存左移，再把结果或进 A", () => {
    const nes = createCPU([0x07, 0x10]); // SLO $10
    nes.bus.write(0x0010, 0x81);
    nes.cpu.A = 0x01;
    expect(nes.cpu.step()).toBe(5);
    expect(nes.bus.read(0x0010)).toBe(0x02);
    expect(nes.cpu.P & 0x01).toBe(0x01); // 进位来自最高位
    expect(nes.cpu.A).toBe(0x03);
  });

  it("RLA：内存带进位左移，再与 A 做 AND", () => {
    const nes = createCPU([0x27, 0x10]); // RLA $10
    nes.bus.write(0x0010, 0x81);
    nes.cpu.A = 0x0f;
    nes.cpu.P &= ~0x01; // 进位清 0
    expect(nes.cpu.step()).toBe(5);
    expect(nes.bus.read(0x0010)).toBe(0x02);
    expect(nes.cpu.P & 0x01).toBe(0x01); // 新的进位来自原最高位
    expect(nes.cpu.A).toBe(0x02);
  });

  it("SRE：内存右移，再与 A 做 XOR", () => {
    const nes = createCPU([0x47, 0x10]); // SRE $10
    nes.bus.write(0x0010, 0x03);
    nes.cpu.A = 0xff;
    expect(nes.cpu.step()).toBe(5);
    expect(nes.bus.read(0x0010)).toBe(0x01);
    expect(nes.cpu.P & 0x01).toBe(0x01); // 进位来自最低位
    expect(nes.cpu.A).toBe(0xfe);
  });

  it("RRA：内存带进位右移，再做 ADC", () => {
    const nes = createCPU([0x67, 0x10]); // RRA $10
    nes.bus.write(0x0010, 0x03);
    nes.cpu.A = 0x10;
    nes.cpu.P |= 0x01; // 进位为 1，右移时进到最高位
    expect(nes.cpu.step()).toBe(5);
    expect(nes.bus.read(0x0010)).toBe(0x81);
    expect(nes.cpu.A).toBe(0x92); // 0x10 + 0x81 + 1
  });

  it("$EB 是 SBC 立即数的官方别名", () => {
    const nes = createCPU([0xeb, 0x01]); // SBC #$01
    nes.cpu.A = 0x05;
    nes.cpu.P |= 0x01;
    expect(nes.cpu.step()).toBe(2);
    expect(nes.cpu.A).toBe(0x04);
  });

  it("剩余 NOP 变体的周期与操作数长度", () => {
    const implied = createCPU([0x3a]);
    expect(implied.cpu.step()).toBe(2);
    expect(implied.cpu.PC).toBe(0x6001);

    const absolute = createCPU([0x0c, 0x34, 0x12]);
    expect(absolute.cpu.step()).toBe(4);
    expect(absolute.cpu.PC).toBe(0x6003);

    // $601C: NOP $60FF,X，X=1 时跨页 → 5 周期
    const crossPage = createCPU([0x1c, 0xff, 0x60]);
    crossPage.cpu.X = 0x01;
    expect(crossPage.cpu.step()).toBe(5);
    expect(crossPage.cpu.PC).toBe(0x6003);
  });
});
