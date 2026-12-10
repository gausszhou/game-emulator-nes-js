import { describe, expect, it } from "vitest";
import { NES } from "../src/index";
import { PALETTE } from "../src/Palette";
import { buildRom } from "./helpers/rom";

type PPU = NES["ppu"];
type Cartridge = NonNullable<NES["cartridge"]>;

/** CHR RAM 卡带 + 清空的调色板/名称表，方便单独观察精灵。 */
function setup() {
  const nes = new NES();
  nes.loadROM(buildRom({ prgUnits: 1, chrUnits: 0 }));

  const cartridge = nes.cartridge;
  if (!cartridge) throw new Error("卡带未装载");
  const ppu = nes.ppu;

  ppu.paletteRam.fill(0);
  ppu.paletteRam[0x00] = 0x0f; // 背景色
  ppu.oam.fill(0);

  return { nes, ppu, cartridge };
}

/** 把某个图块的 8 行都设成同一组位平面。 */
function fillTile(cartridge: Cartridge, index: number, low: number, high: number) {
  for (let row = 0; row < 8; row++) {
    cartridge.writeChr(index * 16 + row, low);
    cartridge.writeChr(index * 16 + 8 + row, high);
  }
}

/** 只设置某个图块的某一行。 */
function setTileRow(cartridge: Cartridge, index: number, row: number, low: number, high: number) {
  cartridge.writeChr(index * 16 + row, low);
  cartridge.writeChr(index * 16 + 8 + row, high);
}

/** 通过 $2003/$2004 写入一个精灵（y 是 OAM 里的原始值，屏幕位置 = y + 1）。 */
function writeOam(ppu: PPU, index: number, y: number, tile: number, attr: number, x: number) {
  ppu.writeRegister(3, index * 4);
  for (const byte of [y, tile, attr, x]) {
    ppu.writeRegister(4, byte);
  }
}

/** 推进 n 条扫描线（精灵在每条可见扫描线的 dot 0 绘制）。 */
function renderLines(ppu: PPU, n: number) {
  for (let i = 0; i < 341 * n; i++) ppu.step();
}

/** 只用名称表里的图块 0 铺满背景。 */
function fillBackground(cartridge: Cartridge, ppu: PPU) {
  fillTile(cartridge, 0, 0xff, 0x00); // 不透明
  for (let i = 0; i < 0x400; i++) {
    ppu.writeRegister(6, ((0x2000 + i) >> 8) & 0x3f);
    ppu.writeRegister(6, (0x2000 + i) & 0xff);
    ppu.writeRegister(7, 0x00);
  }
}

describe("PPU / 精灵渲染", () => {
  it("按 OAM 的 Y/X 定位并使用精灵调色板", () => {
    const { ppu, cartridge } = setup();
    fillTile(cartridge, 1, 0xff, 0x00);
    ppu.paletteRam[0x11] = 0x16; // 精灵调色板 0 的第 1 色

    writeOam(ppu, 0, 19, 1, 0x00, 10); // 屏幕 y = 20..27，x = 10..17
    ppu.writeRegister(1, 0x14); // 显示精灵（含左侧 8 像素）
    renderLines(ppu, 29);

    expect(ppu.frameBuffer[20 * 256 + 10]).toBe(PALETTE[0x16]);
    expect(ppu.frameBuffer[27 * 256 + 17]).toBe(PALETTE[0x16]);
    expect(ppu.frameBuffer[19 * 256 + 10]).toBe(PALETTE[0x0f]); // 上方未绘制
    expect(ppu.frameBuffer[20 * 256 + 18]).toBe(PALETTE[0x0f]); // 右侧未绘制
  });

  it("颜色索引 0 的像素保持透明", () => {
    const { ppu, cartridge } = setup();
    fillTile(cartridge, 1, 0x80, 0x00); // 只有最左一列不透明
    ppu.paletteRam[0x11] = 0x16;

    writeOam(ppu, 0, 99, 1, 0x00, 20);
    ppu.writeRegister(1, 0x14);
    renderLines(ppu, 106);

    expect(ppu.frameBuffer[100 * 256 + 20]).toBe(PALETTE[0x16]);
    expect(ppu.frameBuffer[100 * 256 + 21]).toBe(PALETTE[0x0f]); // 透明处仍是背景色
  });

  it("同一点上 OAM 序号小的精灵优先", () => {
    const { ppu, cartridge } = setup();
    fillTile(cartridge, 1, 0xff, 0x00);
    ppu.paletteRam[0x11] = 0x16; // 调色板 0
    ppu.paletteRam[0x15] = 0x1a; // 调色板 1

    writeOam(ppu, 0, 49, 1, 0x00, 30); // 序号 0，调色板 0
    writeOam(ppu, 1, 49, 1, 0x01, 30); // 序号 1，调色板 1
    ppu.writeRegister(1, 0x14);
    renderLines(ppu, 56);

    expect(ppu.frameBuffer[50 * 256 + 30]).toBe(PALETTE[0x16]);
  });

  it("属性位 5 让精灵显示在背景之后", () => {
    const { ppu, cartridge } = setup();
    fillTile(cartridge, 1, 0xff, 0x00);
    ppu.paletteRam[0x01] = 0x22; // 背景第 1 色
    ppu.paletteRam[0x11] = 0x16; // 精灵第 1 色

    fillBackground(cartridge, ppu);
    writeOam(ppu, 0, 49, 1, 0x20, 30); // 属性位 5：在背景之后
    ppu.writeRegister(1, 0x1e); // 背景 + 精灵
    renderLines(ppu, 56);

    expect(ppu.frameBuffer[50 * 256 + 30]).toBe(PALETTE[0x22]); // 背景胜出
  });

  it("属性位 6 水平翻转精灵", () => {
    const { ppu, cartridge } = setup();
    fillTile(cartridge, 1, 0x80, 0x00); // 原本最左列不透明
    ppu.paletteRam[0x11] = 0x16;

    writeOam(ppu, 0, 99, 1, 0x40, 20);
    ppu.writeRegister(1, 0x14);
    renderLines(ppu, 106);

    expect(ppu.frameBuffer[100 * 256 + 27]).toBe(PALETTE[0x16]); // 翻到最右列
    expect(ppu.frameBuffer[100 * 256 + 20]).toBe(PALETTE[0x0f]);
  });

  it("属性位 7 垂直翻转精灵", () => {
    const { ppu, cartridge } = setup();
    fillTile(cartridge, 1, 0x00, 0x00);
    setTileRow(cartridge, 1, 0, 0xff, 0x00); // 只有第 0 行不透明
    ppu.paletteRam[0x11] = 0x16;

    writeOam(ppu, 0, 99, 1, 0x80, 20); // 屏幕 y = 100..107
    ppu.writeRegister(1, 0x14);
    renderLines(ppu, 108);

    expect(ppu.frameBuffer[107 * 256 + 20]).toBe(PALETTE[0x16]); // 翻到最底行
    expect(ppu.frameBuffer[100 * 256 + 20]).toBe(PALETTE[0x0f]);
  });

  it("PPUCTRL 位 5 切到 8×16，图块序号最低位选图案表", () => {
    const { ppu, cartridge } = setup();
    fillTile(cartridge, 2, 0xff, 0x00); // 图案表 0 的图块 2
    fillTile(cartridge, 3, 0x00, 0x00); // 图块 3 透明
    ppu.paletteRam[0x11] = 0x16;

    writeOam(ppu, 0, 99, 0x02, 0x00, 20); // 8×16：tile 位 0 = 0 → 图案表 0
    ppu.writeRegister(0, 0x20); // 8×16 模式
    ppu.writeRegister(1, 0x14);
    renderLines(ppu, 117);

    // 上半 8 行来自图块 2（不透明），下半来自图块 3（透明）
    expect(ppu.frameBuffer[100 * 256 + 20]).toBe(PALETTE[0x16]);
    expect(ppu.frameBuffer[107 * 256 + 20]).toBe(PALETTE[0x16]);
    expect(ppu.frameBuffer[108 * 256 + 20]).toBe(PALETTE[0x0f]);
  });

  it("PPUMASK 位 2 关闭时隐藏左侧 8 像素内的精灵", () => {
    const { ppu, cartridge } = setup();
    fillTile(cartridge, 1, 0xff, 0x00);
    ppu.paletteRam[0x11] = 0x16;

    writeOam(ppu, 0, 99, 1, 0x00, 2);
    writeOam(ppu, 1, 99, 1, 0x00, 20);
    ppu.writeRegister(1, 0x10); // 只有精灵，不含左侧
    renderLines(ppu, 106);

    expect(ppu.frameBuffer[100 * 256 + 2]).toBe(PALETTE[0x0f]); // 被裁掉
    expect(ppu.frameBuffer[100 * 256 + 20]).toBe(PALETTE[0x16]);
  });
});

describe("PPU / sprite 0 hit 与精灵溢出", () => {
  it("精灵 0 与不透明背景重叠时置 PPUSTATUS 位 6", () => {
    const { ppu, cartridge } = setup();
    fillTile(cartridge, 1, 0xff, 0x00);
    fillBackground(cartridge, ppu);

    writeOam(ppu, 0, 49, 1, 0x00, 30); // 屏幕 y = 50..57，与背景重叠
    ppu.writeRegister(1, 0x1e); // 背景 + 精灵（含左侧）
    renderLines(ppu, 52);

    expect(ppu.status & 0x40).toBe(0x40);

    // 走到预渲染扫描线的 dot 2：硬件在这里清掉 sprite 0 hit
    let guard = 0;
    while ((ppu.scanline !== 261 || ppu.dot < 2) && guard < 400 * 341) {
      ppu.step();
      guard++;
    }
    expect(ppu.status & 0x40).toBe(0);
  });

  it("背景不透明处才命中，透明背景不触发", () => {
    const { ppu } = setup();

    // 不写背景（全透明），只画精灵 0
    ppu.writeRegister(3, 0);
    for (const byte of [99, 1, 0x00, 20]) ppu.writeRegister(4, byte);
    ppu.writeRegister(1, 0x14);
    renderLines(ppu, 106);

    expect(ppu.status & 0x40).toBe(0);
  });

  it("同一扫描线超过 8 个精灵时置溢出标志", () => {
    const { ppu, cartridge } = setup();
    fillTile(cartridge, 1, 0xff, 0x00);

    for (let i = 0; i < 9; i++) {
      writeOam(ppu, i, 99, 1, 0x00, i * 8);
    }
    ppu.writeRegister(1, 0x10);
    renderLines(ppu, 104);

    expect(ppu.status & 0x20).toBe(0x20);

    // 第 9 个精灵不显示
    expect(ppu.frameBuffer[100 * 256 + 8 * 8]).toBe(PALETTE[0x0f]);
  });
});

describe("PPU / 逐 dot 精灵评估", () => {
  it("在 dot 100 改 OAM：已评估的槽位不影响下一行，未评估的槽位会生效", () => {
    const { ppu, cartridge } = setup();
    fillTile(cartridge, 1, 0xff, 0x00);
    ppu.paletteRam[0x11] = 0x16;

    // 两个精灵一开始都在屏幕外
    writeOam(ppu, 0, 200, 1, 0x00, 20); // 序号 0：dot 65 评估
    writeOam(ppu, 63, 200, 1, 0x00, 50); // 序号 63：dot 254 评估
    ppu.writeRegister(1, 0x10);

    // 走到第 100 行 dot 100
    let guard = 0;
    while ((ppu.scanline !== 100 || ppu.dot < 100) && guard < 400 * 341) {
      ppu.step();
      guard++;
    }

    // 此时序号 0 已经评估完，序号 63 还没轮到
    writeOam(ppu, 0, 99, 1, 0x00, 20);
    writeOam(ppu, 63, 99, 1, 0x00, 50);

    // 第 101 行：序号 0 缺席，序号 63 已在 dot 254 被评估进来
    while ((ppu.scanline !== 101 || ppu.dot < 256) && guard < 400 * 341) {
      ppu.step();
      guard++;
    }
    // 第 101 行：序号 0 缺席，序号 63 已经生效
    expect(ppu.frameBuffer[101 * 256 + 20]).toBe(PALETTE[0x0f]);
    expect(ppu.frameBuffer[101 * 256 + 50]).toBe(PALETTE[0x16]);

    // 第 102 行：第 101 行重新评估时两个精灵都已经在屏幕内
    while ((ppu.scanline !== 102 || ppu.dot < 256) && guard < 400 * 341) {
      ppu.step();
      guard++;
    }
    expect(ppu.frameBuffer[102 * 256 + 20]).toBe(PALETTE[0x16]);
    expect(ppu.frameBuffer[102 * 256 + 50]).toBe(PALETTE[0x16]);
  });
});
