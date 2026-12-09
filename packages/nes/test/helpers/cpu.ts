import { NES } from "../../src/index";
import { buildRom } from "./rom";

/**
 * 测试用 CPU 夹具：把程序写进 PRG RAM（$6000 起）并从那里开始执行。
 *
 * 走 PRG RAM 而不是 PRG ROM，测试里就能随手改「内存里的程序」，
 * 也不必关心 32KB PRG 的窗口镜像。
 */
export function createCPU(program: number[], start = 0x6000): NES {
  const nes = new NES();
  nes.loadROM(buildRom());
  program.forEach((byte, index) => nes.bus.write(start + index, byte));
  nes.cpu.PC = start;
  nes.cpu.SP = 0xfd;
  nes.cpu.P = 0x24;
  return nes;
}
