import { describe, expect, it } from "vitest";
import { NES } from "../src/index";
import { PALETTE } from "../src/Palette";
import { buildRom } from "./helpers/rom";

/**
 * 端到端测试：一段手写的 6502 程序，通过写 PPU 寄存器把画面画出来。
 *
 * 它同时覆盖 CPU 执行、总线解码、PPU 地址/调色板/名称表写入、背景渲染与滚动同步，
 * 比单独测某个模块更接近「真的跑起来一个 ROM」。
 *
 * 程序做的事：
 *   $3F00 = 0x0F（背景色）、$3F01 = 0x16（图案色）
 *   $2000 起连续写 8 个图块索引 1，其余名称表保持 0
 *   开启背景、滚动清零后死循环
 */
function buildProgramRom(): Uint8Array {
  const rom = buildRom({ prgUnits: 1, chrUnits: 1, chrFill: 0x00 });
  const prg = 16;

  const code = [
    0xa9, 0x3f, 0x8d, 0x06, 0x20, // LDA #$3F ; STA $2006
    0xa9, 0x00, 0x8d, 0x06, 0x20, // LDA #$00 ; STA $2006
    0xa9, 0x0f, 0x8d, 0x07, 0x20, // LDA #$0F ; STA $2007  调色板 0 背景色
    0xa9, 0x16, 0x8d, 0x07, 0x20, // LDA #$16 ; STA $2007  调色板 0 第 1 色
    0xa9, 0x20, 0x8d, 0x06, 0x20, // LDA #$20 ; STA $2006
    0xa9, 0x00, 0x8d, 0x06, 0x20, // LDA #$00 ; STA $2006  指向 $2000
    0xa2, 0x08, // LDX #$08
    0xa9, 0x01, 0x8d, 0x07, 0x20, // LDA #$01 ; STA $2007  图块 1
    0xca, // DEX
    0xd0, 0xf8, // BNE -8
    0xa9, 0x0a, 0x8d, 0x01, 0x20, // LDA #$0A ; STA $2001  开背景
    0xa9, 0x00, 0x8d, 0x05, 0x20, // LDA #$00 ; STA $2005
    0x8d, 0x05, 0x20, // STA $2005             滚动清零
    0x4c, 0x35, 0x80, // JMP $8035             原地循环
  ];
  rom.set(code, prg);

  // 复位 / NMI / IRQ 向量都指向 $8000
  for (const offset of [0x3ffa, 0x3ffc, 0x3ffe]) {
    rom[prg + offset] = 0x00;
    rom[prg + offset + 1] = 0x80;
  }

  // CHR 图块 1：低平面全 1、高平面全 0 → 颜色索引 1
  const chrTile1 = prg + 0x4000 + 16;
  for (let row = 0; row < 8; row++) {
    rom[chrTile1 + row] = 0xff;
    rom[chrTile1 + 8 + row] = 0x00;
  }

  return rom;
}

describe("端到端 / 手写 6502 程序驱动 PPU", () => {
  it("程序写出的调色板与图块被正确渲染到帧缓冲", () => {
    const nes = new NES();
    nes.loadROM(buildProgramRom());

    nes.runFrame();
    nes.runFrame();

    const pattern = PALETTE[0x16];
    const backdrop = PALETTE[0x0f];

    // 名称表前 8 个图块用的是图块 1（整块实心）
    expect(nes.frameBuffer[0]).toBe(pattern);
    expect(nes.frameBuffer[63]).toBe(pattern);
    expect(nes.frameBuffer[256 + 63]).toBe(pattern); // 第二行

    // 第 9 个图块起是图块 0（空白）→ 背景色
    expect(nes.frameBuffer[64]).toBe(backdrop);
    expect(nes.frameBuffer[255]).toBe(backdrop);

    // 名称表第 2 行全是图块 0
    expect(nes.frameBuffer[8 * 256]).toBe(backdrop);
  });

  it("整块图案行颜色一致（8×8 实心块）", () => {
    const nes = new NES();
    nes.loadROM(buildProgramRom());
    nes.runFrame();
    nes.runFrame();

    const pattern = PALETTE[0x16];
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 64; x++) {
        expect(nes.frameBuffer[y * 256 + x]).toBe(pattern);
      }
    }
  });
});

/**
 * 第二个程序：用 $4014 OAM DMA 把一个精灵送进 PPU 并显示出来。
 *
 * 覆盖 DMA 路径（CPU 阻塞 513 周期）、OAM 布局与精灵合成。
 */
function buildSpriteRom(): Uint8Array {
  const rom = buildRom({ prgUnits: 1, chrUnits: 1, chrFill: 0x00 });
  const prg = 16;

  const code = [
    0xa9, 0x31, 0x8d, 0x00, 0x02, // LDA #$31 ; STA $0200   Y-1=49 → 屏幕第 50 行
    0xa9, 0x01, 0x8d, 0x01, 0x02, // LDA #$01 ; STA $0201   图块 1
    0xa9, 0x00, 0x8d, 0x02, 0x02, // LDA #$00 ; STA $0202   属性 0
    0xa9, 0x1e, 0x8d, 0x03, 0x02, // LDA #$1E ; STA $0203   X=30
    0xa9, 0x02, 0x8d, 0x14, 0x40, // LDA #$02 ; STA $4014   OAM DMA
    0xa9, 0x14, 0x8d, 0x01, 0x20, // LDA #$14 ; STA $2001   只显示精灵
    0x4c, 0x1e, 0x80, // JMP $801E            原地循环
  ];
  rom.set(code, prg);

  for (const offset of [0x3ffa, 0x3ffc, 0x3ffe]) {
    rom[prg + offset] = 0x00;
    rom[prg + offset + 1] = 0x80;
  }

  // 图块 1：整块不透明
  const chrTile1 = prg + 0x4000 + 16;
  for (let row = 0; row < 8; row++) {
    rom[chrTile1 + row] = 0xff;
    rom[chrTile1 + 8 + row] = 0x00;
  }

  return rom;
}

describe("端到端 / OAM DMA 与精灵显示", () => {
  it("程序通过 DMA 提交的精灵被渲染到正确位置", () => {
    const nes = new NES();
    nes.loadROM(buildSpriteRom());

    // 背景色与精灵调色板 0 的第 1 色
    nes.ppu.writeRegister(6, 0x3f);
    nes.ppu.writeRegister(6, 0x00); // $3F00 背景色
    nes.ppu.writeRegister(7, 0x0f);
    nes.ppu.writeRegister(6, 0x3f);
    nes.ppu.writeRegister(6, 0x11); // $3F11 精灵调色板 0 第 1 色
    nes.ppu.writeRegister(7, 0x16);

    nes.runFrame();
    nes.runFrame();

    const color = PALETTE[0x16];
    const backdrop = PALETTE[0x0f];

    expect(nes.frameBuffer[50 * 256 + 30]).toBe(color);
    expect(nes.frameBuffer[57 * 256 + 37]).toBe(color);
    expect(nes.frameBuffer[49 * 256 + 30]).toBe(backdrop);
  });
});
