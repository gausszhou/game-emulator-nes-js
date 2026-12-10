import type { Bus } from "../Bus";
import type { Cartridge } from "../device/Cartridge";
import type { Mapper } from "../mapper/Mapper";
import { PALETTE } from "../Palette";

/**
 * NES的图形处理由理光 2C02 处理器负责，该处理器被称为图像处理单元（PPU），主频为 5.37 MHz。
 * 它拥有 2 KB 的视频 VRAM、256 字节的片上「对象属性存储器」（OAM），用于存储最多 64 个精灵的
 * 显示信息，以及 32 字节的调色板 RAM；主机最多可以同时显示 54 种可用颜色中的 25 种。
 *
 * 本实现按「点（dot）」推进：262 条扫描线 × 341 点。背景与精灵都在每个可见点上合成，
 * 因此扫描线中途写 PPU 寄存器会立即影响该行后续像素；精灵在上一行的 dot 65-256
 * 逐个评估，dot 257 提交给下一行——与硬件的「逐 dot 评估」时序一致。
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

/** 评估阶段复制到 secondary OAM 的精灵快照。 */
interface SpriteEntry {
  index: number;
  /** OAM 原始 Y 值（屏幕位置 = Y + 1）。 */
  y: number;
  tile: number;
  attr: number;
  x: number;
}

/** PPU 的可持久化状态。 */
export interface PPUState {
  vram: number[];
  paletteRam: number[];
  oam: number[];
  ctrl: number;
  mask: number;
  status: number;
  oamAddr: number;
  v: number;
  t: number;
  fineX: number;
  writeLatch: number;
  scanline: number;
  dot: number;
  readBuffer: number;
  nmiPending: boolean;
  sprites: SpriteEntry[];
  nextSprites: SpriteEntry[];
  bgOpaque: boolean;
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
  /** 当前行要显示的精灵；在上一行 dot 257 从 nextSprites 提交。 */
  private sprites: SpriteEntry[] = [];
  /** 正在为下一行评估的精灵。 */
  private nextSprites: SpriteEntry[] = [];
  /** 当前点背景是否不透明；同一 dot 的精灵优先级与 sprite 0 hit 要用。 */
  private bgOpaque = false;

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
    this.sprites = [];
    this.nextSprites = [];
    this.bgOpaque = false;
  }

  /** 取出并清除挂起的 NMI。 */
  takeNmi(): boolean {
    if (!this.nmiPending) return false;
    this.nmiPending = false;
    return true;
  }

  /** 导出 PPU 状态（帧缓冲不需要保存，恢复后会重新渲染）。 */
  saveState(): PPUState {
    return {
      vram: Array.from(this.vram),
      paletteRam: Array.from(this.paletteRam),
      oam: Array.from(this.oam),
      ctrl: this.ctrl,
      mask: this.mask,
      status: this.status,
      oamAddr: this.oamAddr,
      v: this.v,
      t: this.t,
      fineX: this.fineX,
      writeLatch: this.writeLatch,
      scanline: this.scanline,
      dot: this.dot,
      readBuffer: this.readBuffer,
      nmiPending: this.nmiPending,
      sprites: this.sprites.map((sprite) => ({ ...sprite })),
      nextSprites: this.nextSprites.map((sprite) => ({ ...sprite })),
      bgOpaque: this.bgOpaque,
    };
  }

  /** 恢复 PPU 状态。数组长度与当前硬件不一致时视为损坏。 */
  loadState(state: PPUState): void {
    if (
      state.vram.length !== this.vram.length ||
      state.paletteRam.length !== this.paletteRam.length ||
      state.oam.length !== this.oam.length
    ) {
      throw new Error("PPU 状态尺寸不匹配");
    }

    this.vram.set(state.vram);
    this.paletteRam.set(state.paletteRam);
    this.oam.set(state.oam);
    this.ctrl = state.ctrl & 0xff;
    this.mask = state.mask & 0xff;
    this.status = state.status & 0xff;
    this.oamAddr = state.oamAddr & 0xff;
    this.v = state.v & 0x7fff;
    this.t = state.t & 0x7fff;
    this.fineX = state.fineX & 0x07;
    this.writeLatch = state.writeLatch & 1;
    this.scanline = state.scanline % SCANLINES;
    this.dot = state.dot % DOTS_PER_SCANLINE;
    this.readBuffer = state.readBuffer & 0xff;
    this.nmiPending = state.nmiPending;
    this.sprites = state.sprites.map((sprite) => ({ ...sprite }));
    this.nextSprites = state.nextSprites.map((sprite) => ({ ...sprite }));
    this.bgOpaque = state.bgOpaque;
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
      if (dot === 0) {
        this.nextSprites = [];
        if (rendering) this.mapper?.tickScanline();
      }

      if (rendering && dot < 256) {
        this.renderPixel(dot);
      }

      // 精灵在 dot 65-256 逐个评估（每 3 个点一个 OAM 条目），为下一行做准备
      if (rendering && dot >= 65 && dot <= 256 && (dot - 65) % 3 === 0) {
        this.evaluateSprite((dot - 65) / 3);
      }

      if (rendering) {
        if (dot === 256) {
          this.incrementScrollY();
        } else if (dot === 257) {
          this.copyScrollX();
          this.sprites = this.nextSprites;
          this.nextSprites = [];
        }
      }
    } else if (scanline === PRERENDER_SCANLINE) {
      if (dot === 0) {
        this.nextSprites = [];
      } else if (dot === 1) {
        this.status &= ~0xe0; // 清 VBlank / sprite 0 hit / 精灵溢出
      } else if (rendering && dot >= 65 && dot <= 256 && (dot - 65) % 3 === 0) {
        this.evaluateSprite((dot - 65) / 3);
      } else if (rendering && dot >= 280 && dot <= 304) {
        this.copyScrollY();
      } else if (rendering && dot === 257) {
        this.copyScrollX();
        this.sprites = this.nextSprites;
        this.nextSprites = [];
      }
    }

    if (scanline === 241 && dot === 1) {
      this.status |= 0x80;
      if ((this.ctrl & 0x80) !== 0) {
        this.nmiPending = true;
      }
    }
  }

  // ---- 逐点渲染 ----

  /** 合成屏幕坐标 x 处的一个点（背景 + 精灵）。 */
  private renderPixel(x: number): void {
    const backdrop = PALETTE[this.readPaletteRam(0x3f00) & 0x3f];
    let pixel = this.renderBackgroundPixel(x) ?? backdrop;

    const sprite = this.renderSpritePixel(x);
    if (sprite !== null) pixel = sprite;

    this.frameBuffer[this.scanline * 256 + x] = pixel;
  }

  /** 返回当前点的不透明背景色；透明或背景关闭时返回 null。 */
  private renderBackgroundPixel(x: number): number | null {
    if ((this.mask & 0x08) === 0) {
      this.bgOpaque = false;
      return null;
    }

    const fineX = this.fineX;
    const absolute = x + fineX;
    const tileOffset = absolute >> 3;

    let coarseX = (this.v & 0x1f) + tileOffset;
    let nametable = this.v & 0x0c00;
    while (coarseX >= 32) {
      coarseX -= 32;
      nametable ^= 0x0400;
    }

    const coarseY = (this.v >> 5) & 0x1f;
    const fineY = (this.v >> 12) & 0x07;

    const nameAddress = 0x2000 | nametable | (coarseY << 5) | coarseX;
    const attributeAddress = 0x23c0 | nametable | ((coarseY >> 2) << 3) | (coarseX >> 2);
    const tileIndex = this.readVram(nameAddress);
    const attribute = this.readVram(attributeAddress);
    const paletteIndex = (attribute >> (((coarseY & 0x02) << 1) | (coarseX & 0x02))) & 0x03;

    const patternAddress = ((this.ctrl & 0x10) << 8) + tileIndex * 16 + fineY;
    const low = this.mapper ? this.mapper.readPpu(patternAddress) : 0;
    const high = this.mapper ? this.mapper.readPpu(patternAddress + 8) : 0;

    const shift = 7 - (absolute & 0x07);
    const colorIndex = ((low >> shift) & 1) | (((high >> shift) & 1) << 1);
    const clipped = (this.mask & 0x02) === 0 && x < 8;

    if (colorIndex === 0 || clipped) {
      this.bgOpaque = false;
      return null;
    }

    this.bgOpaque = true;
    return PALETTE[this.readPaletteRam(0x3f00 + (paletteIndex << 2) + colorIndex) & 0x3f];
  }

  /**
   * 返回当前点最优先的不透明精灵色；没有精灵、被背景挡住或透明时返回 null。
   *
   * 同一像素上 OAM 序号最小的精灵优先；如果它被标记为「背景之后」且背景不透明，
   * 背景直接胜出，后面的精灵不会顶上来（与硬件优先级一致）。
   */
  private renderSpritePixel(x: number): number | null {
    if ((this.mask & 0x10) === 0 || this.sprites.length === 0) return null;
    if ((this.mask & 0x04) === 0 && x < 8) return null;

    const height = (this.ctrl & 0x20) !== 0 ? 16 : 8;

    for (const sprite of this.sprites) {
      const top = sprite.y + 1;
      if (this.scanline < top || this.scanline >= top + height) continue;

      const bit = x - sprite.x;
      if (bit < 0 || bit >= 8) continue;

      const rowInSprite = this.scanline - top;
      const patternRow = (sprite.attr & 0x80) !== 0 ? height - 1 - rowInSprite : rowInSprite;

      let patternAddress: number;
      if (height === 16) {
        const table = (sprite.tile & 0x01) << 12;
        const tileIndex = (sprite.tile & 0xfe) + (patternRow >= 8 ? 1 : 0);
        patternAddress = table + tileIndex * 16 + (patternRow & 0x07);
      } else {
        patternAddress = ((this.ctrl & 0x08) << 9) + sprite.tile * 16 + patternRow;
      }

      let low = this.mapper ? this.mapper.readPpu(patternAddress) : 0;
      let high = this.mapper ? this.mapper.readPpu(patternAddress + 8) : 0;

      if ((sprite.attr & 0x40) !== 0) {
        low = FLIP_BYTE[low]!;
        high = FLIP_BYTE[high]!;
      }

      const shift = 7 - bit;
      const colorIndex = ((low >> shift) & 1) | (((high >> shift) & 1) << 1);
      if (colorIndex === 0) continue;

      // sprite 0 hit：不透明精灵压在不透明背景上（最右侧像素不触发）
      if (sprite.index === 0 && this.bgOpaque && x !== 255) {
        this.status |= 0x40;
      }

      if ((sprite.attr & 0x20) !== 0 && this.bgOpaque) return null;

      return PALETTE[this.readPaletteRam(0x3f10 + (sprite.attr & 0x03) * 4 + colorIndex) & 0x3f];
    }

    return null;
  }

  /** 为下一扫描线评估第 index 个 OAM 条目。 */
  private evaluateSprite(index: number): void {
    const target = this.scanline === PRERENDER_SCANLINE ? 0 : this.scanline + 1;
    if (target >= VISIBLE_SCANLINES) return;

    const base = index * 4;
    const top = this.oam[base]! + 1;
    const height = (this.ctrl & 0x20) !== 0 ? 16 : 8;
    if (target < top || target >= top + height) return;

    if (this.nextSprites.length >= 8) {
      this.status |= 0x20; // 精灵溢出
      return;
    }

    this.nextSprites.push({
      index,
      y: this.oam[base]!,
      tile: this.oam[base + 1]!,
      attr: this.oam[base + 2]!,
      x: this.oam[base + 3]!,
    });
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
