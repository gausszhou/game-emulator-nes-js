import { describe, expect, it } from "vitest";
import { NES } from "../src/index";
import { PALETTE } from "../src/Palette";
import { buildRom } from "./helpers/rom";

/** CHR RAM 卡带 + 全 1 的图块 0，并把调色板/名称表铺好。 */
function setupPPU() {
  const nes = new NES();
  nes.loadROM(buildRom({ prgUnits: 1, chrUnits: 0 })); // CHR RAM

  const cartridge = nes.cartridge;
  if (!cartridge) throw new Error("卡带未装载");

  // 图块 0：低平面全 1、高平面全 0 → 颜色索引 1
  for (let row = 0; row < 8; row++) {
    cartridge.writeChr(row, 0xff);
    cartridge.writeChr(row + 8, 0x00);
  }

  const ppu = nes.ppu;

  const writeVramByte = (address: number, value: number) => {
    ppu.writeRegister(6, (address >> 8) & 0x3f);
    ppu.writeRegister(6, address & 0xff);
    ppu.writeRegister(7, value);
  };

  writeVramByte(0x3f00, 0x0f); // 背景色
  writeVramByte(0x3f01, 0x22); // 调色板 0 的第 1 色

  // 名称表 + 属性表清零（全部使用图块 0、调色板 0）
  for (let i = 0; i < 0x400; i++) {
    writeVramByte(0x2000 + i, 0x00);
  }

  return { nes, ppu, cartridge };
}

/** 推进 count 个点。 */
function stepDots(ppu: { step: () => void }, count: number) {
  for (let i = 0; i < count; i++) ppu.step();
}

describe("PPU / 背景渲染与时序", () => {
  it("开启背景后按调色板输出像素", () => {
    const { ppu } = setupPPU();
    ppu.writeRegister(1, 0x0a); // 显示背景 + 显示左侧 8 像素

    stepDots(ppu, 341 * 2); // 渲染完前两条扫描线

    expect(ppu.frameBuffer[0]).toBe(PALETTE[0x22]);
    expect(ppu.frameBuffer[255]).toBe(PALETTE[0x22]);
    expect(ppu.frameBuffer[256]).toBe(PALETTE[0x22]); // 第二行
  });

  it("关闭背景时整屏为背景色", () => {
    const { ppu } = setupPPU();
    // 不写 PPUMASK，渲染保持关闭
    stepDots(ppu, 341 * 2);

    expect(ppu.frameBuffer[0]).toBe(0); // 从未渲染
  });

  it("VBlank 标志在扫描线 241 置位，读 PPUSTATUS 后清除", () => {
    const { ppu } = setupPPU();
    expect(ppu.status & 0x80).toBe(0);

    stepDots(ppu, 341 * 241 + 2);
    expect(ppu.status & 0x80).toBe(0x80);

    ppu.readRegister(2);
    expect(ppu.status & 0x80).toBe(0);
  });

  it("开启 NMI 后 VBlank 会挂起中断", () => {
    const { ppu } = setupPPU();
    ppu.writeRegister(0, 0x80); // 允许 NMI

    stepDots(ppu, 341 * 241 + 2);
    expect(ppu.takeNmi()).toBe(true);
    expect(ppu.takeNmi()).toBe(false); // 只取一次
  });

  it("$3F10 是 $3F00 的镜像", () => {
    const { ppu } = setupPPU();
    ppu.writeRegister(6, 0x3f);
    ppu.writeRegister(6, 0x10);
    ppu.writeRegister(7, 0x30);

    ppu.writeRegister(6, 0x3f);
    ppu.writeRegister(6, 0x00);
    ppu.readRegister(7); // 丢弃调色板读取前的缓冲
    ppu.writeRegister(6, 0x3f);
    ppu.writeRegister(6, 0x00);

    expect(ppu.readRegister(7)).toBe(0x30 & 0x3f);
  });

  it("水平镜像下 $2400 与 $2000 是同一块内存", () => {
    const { ppu } = setupPPU();
    ppu.writeRegister(6, 0x20);
    ppu.writeRegister(6, 0x00);
    ppu.writeRegister(7, 0x42);

    ppu.writeRegister(6, 0x24);
    ppu.writeRegister(6, 0x00);
    ppu.readRegister(7); // 填充读取缓冲
    ppu.writeRegister(6, 0x24);
    ppu.writeRegister(6, 0x00);

    expect(ppu.readRegister(7)).toBe(0x42);
  });

  it("OAM DMA 复制一整页", () => {
    const { nes, ppu } = setupPPU();
    for (let i = 0; i < 256; i++) {
      nes.bus.write(0x0200 + i, i & 0xff);
    }
    nes.bus.write(0x4014, 0x02);

    expect(ppu.oam[0]).toBe(0);
    expect(ppu.oam[42]).toBe(42);
    expect(ppu.oam[255]).toBe(255);
  });
});

describe("PPU / 子扫描线精度", () => {
  it("扫描线中途写 PPUMASK，只影响该行后续像素", () => {
    const { ppu } = setupPPU();

    // 前 100 个点渲染仍关闭，画面保持未写入状态
    stepDots(ppu, 100);
    ppu.writeRegister(1, 0x0a); // 打开背景 + 左侧 8 像素
    stepDots(ppu, 156); // 渲染 x = 100..255

    expect(ppu.frameBuffer[99]).toBe(0);
    expect(ppu.frameBuffer[100]).toBe(PALETTE[0x22]);
    expect(ppu.frameBuffer[255]).toBe(PALETTE[0x22]);
  });

  it("扫描线中途切换 PPUCTRL 图案表，后续像素立即换图块", () => {
    const { ppu, cartridge } = setupPPU();

    // 图案表 1 的图块 0 全透明：切过去后应露出背景色
    for (let row = 0; row < 8; row++) {
      cartridge.writeChr(0x1000 + row, 0x00);
      cartridge.writeChr(0x1008 + row, 0x00);
    }

    ppu.writeRegister(1, 0x0a);
    stepDots(ppu, 100);
    ppu.writeRegister(0, 0x10); // 背景图案表切到 $1000
    stepDots(ppu, 156);

    expect(ppu.frameBuffer[99]).toBe(PALETTE[0x22]);
    expect(ppu.frameBuffer[100]).toBe(PALETTE[0x0f]);
  });

  it("扫描线中途写 PPUSCROLL 的 fine X，后续像素按新偏移取样", () => {
    const { ppu, cartridge } = setupPPU();

    // 图块 0 改成竖条纹：0xAA = 1010_1010，偶数点不透明
    for (let row = 0; row < 8; row++) {
      cartridge.writeChr(row, 0xaa);
      cartridge.writeChr(row + 8, 0x00);
    }

    ppu.writeRegister(1, 0x0a);
    stepDots(ppu, 4); // x = 0..3：亮、暗、亮、暗
    ppu.writeRegister(5, 0x01); // 第一次写 $2005，fine X = 1
    stepDots(ppu, 4); // x = 4..7

    expect(ppu.frameBuffer[0]).toBe(PALETTE[0x22]);
    expect(ppu.frameBuffer[1]).toBe(PALETTE[0x0f]);
    // 偏移 1 后，x=4 取到原第 5 列（暗），x=5 取到原第 6 列（亮）
    expect(ppu.frameBuffer[4]).toBe(PALETTE[0x0f]);
    expect(ppu.frameBuffer[5]).toBe(PALETTE[0x22]);
  });
});
