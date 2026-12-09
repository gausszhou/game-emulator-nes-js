import type { Bus } from "../Bus";
import type { Cartridge } from "../device/Cartridge";
import type { Mapper } from "../mapper/Mapper";
import { PALETTE } from "../Palette";

/**
 * NES的图形处理由理光 2C02 处理器负责，该处理器被称为图像处理单元（PPU），主频为 5.37 MHz。
 * 它拥有 2 KB 的视频 VRAM、256 字节的片上「对象属性存储器」（OAM），用于存储最多 64 个精灵的
 * 显示信息，以及 32 字节的调色板 RAM；主机最多可以同时显示 54 种可用颜色中的 25 种。
 *
 * 本实现按「点（dot）」推进：262 条扫描线 × 341 点。背景在每条可见扫描线起点整行绘制，
 * 精灵渲染尚未实现（见 ROADMAP 阶段 3）。
 */
const SCANLINES = 262;
const DOTS_PER_SCANLINE = 341;
const VISIBLE_SCANLINES = 240;
const PRERENDER_SCANLINE = 261;

/** 精灵水平翻转用的按字节位反转表。 */
const FLIP_BYTE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let flipped = 0;
  for (let bit = 0; bit < 8; bit++) {
    if ((i & (1 << bit)) !== 0) flipped |= 0x80 >> bit;
  }
  FLIP_BYTE[i] = flipped;
}

export class PPU {
  /** 名称表 VRAM：$2000-$2FFF，4 KB（四屏镜像时才用满）。 */
  readonly vram = new Uint8Array(0x1000);
  /** 调色板 RAM：$3F00-$3F1F。 */
  readonly paletteRam = new Uint8Array(0x20);
  /** 对象属性存储器：64 个精灵 × 4 字节。 */
  readonly oam = new Uint8Array(0x100);
  /** 帧缓冲：256×240，小端 RGBA，可直接交给 ImageData。 */
  readonly frameBuffer = new Uint32Array(256 * 240);

  cartridge: Cartridge | null = null;
  mapper: Mapper | null = null;

  // 寄存器
  ctrl = 0; // $2000
  mask = 0; // $2001
  status = 0; // $2002
  oamAddr = 0; // $2003

  // loopy 滚动寄存器
  v = 0; // 当前 VRAM 地址（渲染用）
  t = 0; // 临时 VRAM 地址（$2005/$2006 写入）
  fineX = 0;
  private writeLatch = 0; // $2005/$2006 的两次写入切换

  scanline = 0;
  dot = 0;

  private readBuffer = 0;
  private nmiPending = false;
  /** 当前扫描线的背景不透明度（0 = 透明），精灵优先级与 sprite 0 hit 都要用。 */
  private readonly bgOpaque = new Uint8Array(256);

  constructor() {}

  loadCartridge(cartridge: Cartridge, mapper: Mapper) {
    this.cartridge = cartridge;
    this.mapper = mapper;
  }

  reset() {
    this.ctrl = 0;
    this.mask = 0;
    this.status = 0;
    this.oamAddr = 0;
    this.v = 0;
    this.t = 0;
    this.fineX = 0;
    this.writeLatch = 0;
    this.scanline = 0;
    this.dot = 0;
    this.readBuffer = 0;
    this.nmiPending = false;
  }

  /** 取出并清除挂起的 NMI。 */
  takeNmi(): boolean {
    if (!this.nmiPending) return false;
    this.nmiPending = false;
    return true;
  }

  getFrameBuffer(): Uint32Array {
    return this.frameBuffer;
  }

  // ---- CPU 侧寄存器 ----

  readRegister(register: number): number {
    switch (register & 0x07) {
      case 0x02: {
        const value = this.status;
        this.status &= ~0x80; // 读 PPUSTATUS 会清除 VBlank 标志
        this.writeLatch = 0;
        return value;
      }
      case 0x04:
        return this.oam[this.oamAddr];
      case 0x07: {
        const address = this.v & 0x3fff;
        let value: number;

        if (address >= 0x3f00) {
          // 调色板读取立即返回，缓冲里放的是其下方 $2xxx 的数据
          value = this.readPaletteRam(address);
          this.readBuffer = this.readVram(address - 0x1000);
        } else {
          value = this.readBuffer;
          this.readBuffer = this.readVram(address);
        }

        this.incrementVram();
        return value;
      }
      default:
        return 0;
    }
  }

  writeRegister(register: number, value: number): void {
    switch (register & 0x07) {
      case 0x00:
        this.ctrl = value;
        this.t = (this.t & ~0x0c00) | ((value & 0x03) << 10);
        // 在 VBlank 期间重新开启 NMI 会立刻再触发一次
        if ((value & 0x80) !== 0 && (this.status & 0x80) !== 0) {
          this.nmiPending = true;
        }
        break;
      case 0x01:
        this.mask = value;
        break;
      case 0x03:
        this.oamAddr = value;
        break;
      case 0x04:
        this.oam[this.oamAddr] = value;
        this.oamAddr = (this.oamAddr + 1) & 0xff;
        break;
      case 0x05:
        if (this.writeLatch === 0) {
          this.t = (this.t & ~0x001f) | ((value & 0xf8) >> 3);
          this.fineX = value & 0x07;
          this.writeLatch = 1;
        } else {
          this.t = (this.t & ~0x73e0) | ((value & 0x07) << 12) | ((value & 0xf8) << 2);
          this.writeLatch = 0;
        }
        break;
      case 0x06:
        if (this.writeLatch === 0) {
          this.t = (this.t & 0x00ff) | ((value & 0x3f) << 8);
          this.writeLatch = 1;
        } else {
          this.t = (this.t & 0xff00) | value;
          this.v = this.t;
          this.writeLatch = 0;
        }
        break;
      case 0x07:
        this.writeVram(this.v & 0x3fff, value);
        this.incrementVram();
        break;
      default:
        break;
    }
  }

  /** $4014 OAM DMA：把 CPU 的一整页复制进 OAM。 */
  oamDma(page: number, bus: Bus): void {
    const base = (page & 0xff) << 8;
    for (let i = 0; i < 256; i++) {
      this.oam[(this.oamAddr + i) & 0xff] = bus.read(base + i);
    }
  }

  // ---- 时序 ----

  /** 推进一个点（dot）。 */
  step(): void {
    this.runEvents();

    this.dot++;
    if (this.dot >= DOTS_PER_SCANLINE) {
      this.dot = 0;
      this.scanline++;
      if (this.scanline >= SCANLINES) {
        this.scanline = 0;
      }
    }
  }

  private runEvents(): void {
    const scanline = this.scanline;
    const dot = this.dot;
    const rendering = (this.mask & 0x18) !== 0;

    if (scanline < VISIBLE_SCANLINES) {
      if (rendering) {
        // 只有渲染开启时 PPU 才会推进 v，否则会踩坏 CPU 正在使用的 PPUADDR
        if (dot === 0) {
          this.renderScanline(scanline);
          this.mapper?.tickScanline();
        } else if (dot === 256) {
          this.incrementScrollY();
        } else if (dot === 257) {
          this.copyScrollX();
        }
      }
    } else if (scanline === PRERENDER_SCANLINE) {
      if (dot === 1) {
        this.status &= ~0xe0; // 清 VBlank / sprite 0 hit / 精灵溢出
      } else if (rendering && dot >= 280 && dot <= 304) {
        this.copyScrollY();
      }
    }

    if (scanline === 241 && dot === 1) {
      this.status |= 0x80;
      if ((this.ctrl & 0x80) !== 0) {
        this.nmiPending = true;
      }
    }
  }

  // ---- 背景渲染 ----

  private renderScanline(y: number): void {
    const row = y * 256;
    const showBackground = (this.mask & 0x08) !== 0;
    const showSprites = (this.mask & 0x10) !== 0;
    const clipLeftBackground = (this.mask & 0x02) === 0;
    const clipLeftSprites = (this.mask & 0x04) === 0;
    const backdrop = PALETTE[this.readPaletteRam(0x3f00) & 0x3f];

    this.bgOpaque.fill(0);

    if (showBackground) {
      const basePattern = (this.ctrl & 0x10) << 8; // $0000 或 $1000
      const fineY = (this.v >> 12) & 0x07;

      let address = this.v;
      let x = -this.fineX;

      // 33 个图块：第一个只显示右侧 fineX 像素，最后一个是换行后的第一个图块
      for (let tile = 0; tile < 33; tile++) {
        const tileIndex = this.readVram(0x2000 | (address & 0x0fff));
        const attribute = this.readVram(
          0x23c0 | (address & 0x0c00) | ((address >> 4) & 0x38) | ((address >> 2) & 0x07),
        );
        const paletteIndex = (attribute >> (((address & 0x40) >> 4) | (address & 0x02))) & 0x03;

        const patternAddress = basePattern + tileIndex * 16 + fineY;
        const low = this.mapper ? this.mapper.readPpu(patternAddress) : 0;
        const high = this.mapper ? this.mapper.readPpu(patternAddress + 8) : 0;

        for (let bit = 0; bit < 8; bit++) {
          const px = x + bit;
          if (px < 0 || px >= 256) continue;

          const shift = 7 - bit;
          const colorIndex = ((low >> shift) & 1) | (((high >> shift) & 1) << 1);
          const clipped = clipLeftBackground && px < 8;

          if (colorIndex !== 0 && !clipped) {
            this.bgOpaque[px] = 1;
          }

          this.frameBuffer[row + px] =
            colorIndex === 0 || clipped
              ? backdrop
              : PALETTE[this.readPaletteRam(0x3f00 + (paletteIndex << 2) + colorIndex) & 0x3f];
        }

        x += 8;
        address = this.nextTileX(address);
      }
    } else {
      this.frameBuffer.fill(backdrop, row, row + 256);
    }

    if (!showSprites) return;

    // 先按 OAM 顺序取本行要显示的精灵（最多 8 个），超出则置溢出标志
    const height = (this.ctrl & 0x20) !== 0 ? 16 : 8;
    const inLine: number[] = [];

    for (let index = 0; index < 64; index++) {
      const top = this.oam[index * 4] + 1;
      if (y < top || y >= top + height) continue;

      if (inLine.length >= 8) {
        this.status |= 0x20; // 精灵溢出
        break;
      }
      inLine.push(index);
    }

    // 从后往前画：低 OAM 序号后画，自然获得更高优先级
    for (let i = inLine.length - 1; i >= 0; i--) {
      this.drawSprite(row, y, inLine[i]!, height, clipLeftSprites);
    }
  }

  /** 把第 index 个精灵在扫描线 y 上的 8 个像素合成到帧缓冲。 */
  private drawSprite(row: number, y: number, index: number, height: number, clipLeft: boolean): void {
    const oam = this.oam;
    const top = oam[index * 4] + 1;
    const tile = oam[index * 4 + 1];
    const attr = oam[index * 4 + 2];
    const spriteX = oam[index * 4 + 3];

    const rowInSprite = y - top;
    const patternRow = (attr & 0x80) !== 0 ? height - 1 - rowInSprite : rowInSprite;

    let patternAddress: number;
    if (height === 16) {
      // 8×16 模式：图块序号的最低位选图案表，相邻两个图块组成 16 行
      const table = (tile & 0x01) << 12;
      const tileIndex = (tile & 0xfe) + (patternRow >= 8 ? 1 : 0);
      patternAddress = table + tileIndex * 16 + (patternRow & 0x07);
    } else {
      patternAddress = ((this.ctrl & 0x08) << 9) + tile * 16 + patternRow;
    }

    let low = this.mapper ? this.mapper.readPpu(patternAddress) : 0;
    let high = this.mapper ? this.mapper.readPpu(patternAddress + 8) : 0;

    if ((attr & 0x40) !== 0) {
      low = FLIP_BYTE[low]!;
      high = FLIP_BYTE[high]!;
    }

    const paletteBase = 0x3f10 + (attr & 0x03) * 4;
    const behindBackground = (attr & 0x20) !== 0;

    for (let bit = 0; bit < 8; bit++) {
      const px = spriteX + bit;
      if (px >= 256) continue;

      const shift = 7 - bit;
      const colorIndex = ((low >> shift) & 1) | (((high >> shift) & 1) << 1);
      if (colorIndex === 0) continue; // 颜色 0 透明
      if (clipLeft && px < 8) continue;

      // sprite 0 hit：不透明精灵压在不透明背景上（最右侧像素不触发）
      if (index === 0 && px !== 255 && this.bgOpaque[px] !== 0) {
        this.status |= 0x40;
      }

      if (behindBackground && this.bgOpaque[px] !== 0) continue;

      this.frameBuffer[row + px] = PALETTE[this.readPaletteRam(paletteBase + colorIndex) & 0x3f];
    }
  }

  private nextTileX(address: number): number {
    if ((address & 0x1f) === 31) {
      return (address & ~0x1f) ^ 0x0400;
    }
    return address + 1;
  }

  private incrementScrollY(): void {
    if ((this.v & 0x7000) !== 0x7000) {
      this.v = (this.v + 0x1000) & 0x7fff;
      return;
    }

    this.v &= ~0x7000;
    let coarseY = (this.v >> 5) & 0x1f;

    if (coarseY === 29) {
      coarseY = 0;
      this.v ^= 0x0800; // 切到下一张名称表
    } else if (coarseY === 31) {
      coarseY = 0; // 属性表区域后回卷，不切名称表
    } else {
      coarseY++;
    }

    this.v = (this.v & ~0x03e0) | (coarseY << 5);
  }

  private copyScrollX(): void {
    this.v = (this.v & ~0x041f) | (this.t & 0x041f);
  }

  private copyScrollY(): void {
    this.v = (this.v & ~0x7be0) | (this.t & 0x7be0);
  }

  private incrementVram(): void {
    this.v = (this.v + ((this.ctrl & 0x04) !== 0 ? 32 : 1)) & 0x7fff;
  }

  // ---- VRAM ----

  private readVram(address: number): number {
    const addr = address & 0x3fff;
    if (addr < 0x2000) return this.mapper ? this.mapper.readPpu(addr) : 0;
    if (addr < 0x3f00) return this.vram[this.mirrorNametable(addr)];
    return this.readPaletteRam(addr);
  }

  private writeVram(address: number, value: number): void {
    const addr = address & 0x3fff;
    if (addr < 0x2000) {
      this.mapper?.writePpu(addr, value);
    } else if (addr < 0x3f00) {
      this.vram[this.mirrorNametable(addr)] = value;
    } else {
      this.paletteRam[this.mirrorPalette(addr)] = value & 0x3f;
    }
  }

  private mirrorNametable(address: number): number {
    const offset = address & 0x0fff;
    const index = (offset >> 10) & 0x03;
    const base = this.cartridge ? this.cartridge.mirrorNametable(index) : index;
    return (base << 10) | (offset & 0x03ff);
  }

  private mirrorPalette(address: number): number {
    let index = address & 0x1f;
    // $3F10/$3F14/$3F18/$3F1C 是 $3F00/$3F04/$3F08/$3F0C 的镜像
    if (index >= 0x10 && (index & 0x03) === 0) {
      index &= 0x0f;
    }
    return index;
  }

  private readPaletteRam(address: number): number {
    return this.paletteRam[this.mirrorPalette(address)];
  }
}
