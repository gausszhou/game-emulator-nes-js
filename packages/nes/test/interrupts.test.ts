import { describe, expect, it } from "vitest";
import { NES } from "../src/index";
import { buildRom } from "./helpers/rom";

/** 装载一个 32KB PRG 的 NROM，并把三个中断向量指向指定地址。 */
function loadWithVectors(vectors: { nmi: number; reset: number; irq: number }): NES {
  const rom = buildRom({ prgUnits: 2 });
  const prg = 16;

  const write = (offset: number, address: number) => {
    rom[prg + offset] = address & 0xff;
    rom[prg + offset + 1] = (address >> 8) & 0xff;
  };
  write(0x7ffa, vectors.nmi);
  write(0x7ffc, vectors.reset);
  write(0x7ffe, vectors.irq);

  const nes = new NES();
  nes.loadROM(rom);
  return nes;
}

describe("CPU / 中断与复位", () => {
  it("复位从 $FFFC 取 PC，SP=0xFD，置 I 标志，累加 7 周期", () => {
    const nes = loadWithVectors({ nmi: 0x9000, reset: 0xc000, irq: 0xa000 });

    expect(nes.cpu.PC).toBe(0xc000);
    expect(nes.cpu.SP).toBe(0xfd);
    expect(nes.cpu.P & 0x04).toBe(0x04); // I
    expect(nes.cpu.P & 0x20).toBe(0x20); // 未使用位恒为 1
    expect(nes.cpu.cycles).toBe(7);
  });

  it("BRK 压入返回地址与带 B 标志的状态字", () => {
    const nes = loadWithVectors({ nmi: 0x9000, reset: 0xc000, irq: 0x7000 });

    nes.bus.write(0x6000, 0x00); // BRK
    nes.cpu.PC = 0x6000;
    nes.cpu.SP = 0xfd;
    const before = nes.cpu.P;

    expect(nes.cpu.step()).toBe(7);
    expect(nes.cpu.PC).toBe(0x7000); // IRQ 向量
    expect(nes.cpu.SP).toBe(0xfa);
    expect(nes.cpu.P & 0x04).toBe(0x04); // 置 I

    // 返回地址是 BRK 的 padding 之后，即 $6002
    const pushedHigh = nes.bus.read(0x01fd);
    const pushedLow = nes.bus.read(0x01fc);
    expect((pushedHigh << 8) | pushedLow).toBe(0x6002);

    const pushedStatus = nes.bus.read(0x01fb);
    expect(pushedStatus & 0x10).toBe(0x10); // B
    expect(pushedStatus & 0x20).toBe(0x20); // U
    expect(pushedStatus & 0x04).toBe(before & 0x04);
  });

  it("NMI 压入当前 PC，状态字不带 B 标志", () => {
    const nes = loadWithVectors({ nmi: 0x9000, reset: 0xc000, irq: 0xa000 });

    nes.bus.write(0x6000, 0xea); // NOP
    nes.cpu.PC = 0x6000;
    nes.cpu.SP = 0xfd;
    // 中断在指令执行前被处理
    nes.cpu.nmi();

    expect(nes.cpu.step()).toBe(7);
    expect(nes.cpu.PC).toBe(0x9000);
    expect(((nes.bus.read(0x01fd) << 8) | nes.bus.read(0x01fc))).toBe(0x6000);
    expect(nes.bus.read(0x01fb) & 0x10).toBe(0); // 不带 B
    expect(nes.cpu.P & 0x04).toBe(0x04); // 置 I
  });

  it("IRQ 在 I 置位时被屏蔽，清零后才响应", () => {
    const nes = loadWithVectors({ nmi: 0x9000, reset: 0xc000, irq: 0xa000 });

    nes.bus.write(0x6000, 0xea); // NOP（PRG RAM 默认是 0，也就是 BRK）
    nes.cpu.PC = 0x6000;
    nes.cpu.P |= 0x04; // I=1
    nes.cpu.irq();
    expect(nes.cpu.step()).toBe(2); // 被忽略，继续执行 NOP
    expect(nes.cpu.PC).toBe(0x6001);

    nes.cpu.P &= ~0x04; // I=0
    nes.cpu.irq();
    expect(nes.cpu.step()).toBe(7);
    expect(nes.cpu.PC).toBe(0xa000);
  });

  it("BRK → RTI 往返后恢复 PC 与状态字", () => {
    const nes = loadWithVectors({ nmi: 0x9000, reset: 0xc000, irq: 0x6010 });

    nes.bus.write(0x6000, 0x00); // BRK
    nes.bus.write(0x6010, 0x40); // RTI
    nes.cpu.PC = 0x6000;
    nes.cpu.SP = 0xfd;
    const before = nes.cpu.P;

    nes.cpu.step(); // BRK
    expect(nes.cpu.PC).toBe(0x6010);

    expect(nes.cpu.step()).toBe(6); // RTI
    expect(nes.cpu.PC).toBe(0x6002);
    expect(nes.cpu.SP).toBe(0xfd);
    expect(nes.cpu.P & 0x10).toBe(before & 0x10); // B 被清掉（入栈副本才有）
    expect(nes.cpu.P & 0x20).toBe(0x20); // U 恒为 1
  });
});
