import type { Bus } from "../Bus";

/**
 * NES 的 CPU 核心基于 MOS6502 处理器，运行频率约为 1.79 MHz（PAL 制式 NES 为 1.66 MHz）。
 * 它由理光公司制造，并且缺少 MOS6502 的十进制模式。
 * 在 NTSC 制式 NES 中， RP2A03 芯片包含 CPU 和 APU；
 * 在 PAL 制式 NES 中，CPU 和 APU 则集成在 RP2A07 芯片中。
 * 这里我们按标准的 MOS6502 来实现
 */

// 状态寄存器标志位
const FLAG_C = 0x01; // 进位
const FLAG_Z = 0x02; // 零
const FLAG_I = 0x04; // 中断禁止
const FLAG_D = 0x08; // 十进制（NES 上无效）
const FLAG_B = 0x10; // BRK 标记（只存在于压栈的副本）
const FLAG_U = 0x20; // 未使用位，恒为 1
const FLAG_V = 0x40; // 溢出
const FLAG_N = 0x80; // 负数

/** CPU 的可持久化状态。 */
export interface CPUState {
  PC: number;
  SP: number;
  A: number;
  X: number;
  Y: number;
  P: number;
  cycles: number;
  stallCycles: number;
  nmiPending: boolean;
  irqPending: boolean;
  halted: boolean;
}

/** 寻址模式。 */
const MODE = {
  IMP: 0, // 隐含
  ACC: 1, // 累加器
  IMM: 2, // 立即
  ZP: 3, // 零页
  ZPX: 4, // 零页 X 变址
  ZPY: 5, // 零页 Y 变址
  ABS: 6, // 绝对
  ABX: 7, // 绝对 X 变址
  ABY: 8, // 绝对 Y 变址
  IND: 9, // 间接（仅 JMP）
  IZX: 10, // 先索引间接 (zp,X)
  IZY: 11, // 后索引间接 (zp),Y
  REL: 12, // 相对（仅分支）
} as const;

type Mode = (typeof MODE)[keyof typeof MODE];

/** 操作码。 */
const OP = {
  ADC: 1,
  AND: 2,
  ASL: 3,
  BCC: 4,
  BCS: 5,
  BEQ: 6,
  BIT: 7,
  BMI: 8,
  BNE: 9,
  BPL: 10,
  BRK: 11,
  BVC: 12,
  BVS: 13,
  CLC: 14,
  CLD: 15,
  CLI: 16,
  CLV: 17,
  CMP: 18,
  CPX: 19,
  CPY: 20,
  DEC: 21,
  DEX: 22,
  DEY: 23,
  EOR: 24,
  INC: 25,
  INX: 26,
  INY: 27,
  JMP: 28,
  JSR: 29,
  LDA: 30,
  LDX: 31,
  LDY: 32,
  LSR: 33,
  NOP: 34,
  ORA: 35,
  PHA: 36,
  PHP: 37,
  PLA: 38,
  PLP: 39,
  ROL: 40,
  ROR: 41,
  RTI: 42,
  RTS: 43,
  SBC: 44,
  SEC: 45,
  SED: 46,
  SEI: 47,
  STA: 48,
  STX: 49,
  STY: 50,
  TAX: 51,
  TAY: 52,
  TSX: 53,
  TXA: 54,
  TXS: 55,
  TYA: 56,

  // ---- 非法/未定义操作码（nestest 覆盖的那一批）----
  /** 读操作数同时写入 A 与 X。 */
  LAX: 57,
  /** 写入 A & X。 */
  SAX: 58,
  /** 内存减一后再与 A 比较。 */
  DCP: 59,
  /** 内存加一后再做 SBC。 */
  ISB: 60,
  /** 内存左移后与 A 做 OR。 */
  SLO: 61,
  /** 内存带进位左移后与 A 做 AND。 */
  RLA: 62,
  /** 内存右移后与 A 做 XOR。 */
  SRE: 63,
  /** 内存带进位右移后再做 ADC。 */
  RRA: 64,
  /** 与立即数做 AND，并把结果的最高位送进 C。 */
  ANC: 65,
  /** 与立即数做 AND 后逻辑右移一位。 */
  ALR: 66,
  /** 与立即数做 AND 后带进位右移，并把结果的位 6/5 分别送进 C/V。 */
  ARR: 67,
  /** (A & X) - 立即数，结果写入 X。 */
  AXS: 68,
  /** 用 (A | 0xEE) & X & 立即数 载入 A。 */
  ANE: 69,
  /** A = X = S = 内存 & S。 */
  LAS: 70,
  /** 写 A & X & (地址高字节 + 1)。 */
  SHA: 71,
  /** 写 X & (地址高字节 + 1)。 */
  SHX: 72,
  /** 写 Y & (地址高字节 + 1)。 */
  SHY: 73,
  /** S = A & X，再写 S & (地址高字节 + 1)。 */
  TAS: 74,
  /** 锁死 CPU（KIL/JAM）。 */
  KIL: 75,
} as const;

type Operation = (typeof OP)[keyof typeof OP];

export interface OpcodeInfo {
  readonly op: Operation;
  readonly mode: Mode;
  /** 基础周期数（不含跨页/分支惩罚）。 */
  readonly cycles: number;
  /** 读指令跨页时是否 +1 周期。 */
  readonly cross: boolean;
}

const OPCODES: (OpcodeInfo | null)[] = new Array<OpcodeInfo | null>(256).fill(null);

function add(opcode: number, op: Operation, mode: Mode, cycles: number, cross = false): void {
  OPCODES[opcode] = { op, mode, cycles, cross };
}

// ---- 官方指令表（含作为 NOP 的常见非法操作码）----

// 0x00 - 0x0F
add(0x00, OP.BRK, MODE.IMP, 7);
add(0x01, OP.ORA, MODE.IZX, 6);
add(0x04, OP.NOP, MODE.ZP, 3);
add(0x05, OP.ORA, MODE.ZP, 3);
add(0x06, OP.ASL, MODE.ZP, 5);
add(0x08, OP.PHP, MODE.IMP, 3);
add(0x09, OP.ORA, MODE.IMM, 2);
add(0x0a, OP.ASL, MODE.ACC, 2);
add(0x0c, OP.NOP, MODE.ABS, 4);
add(0x0d, OP.ORA, MODE.ABS, 4);
add(0x0e, OP.ASL, MODE.ABS, 6);

// 0x10 - 0x1F
add(0x10, OP.BPL, MODE.REL, 2);
add(0x11, OP.ORA, MODE.IZY, 5, true);
add(0x14, OP.NOP, MODE.ZPX, 4);
add(0x15, OP.ORA, MODE.ZPX, 4);
add(0x16, OP.ASL, MODE.ZPX, 6);
add(0x18, OP.CLC, MODE.IMP, 2);
add(0x19, OP.ORA, MODE.ABY, 4, true);
add(0x1a, OP.NOP, MODE.IMP, 2);
add(0x1c, OP.NOP, MODE.ABX, 4, true);
add(0x1d, OP.ORA, MODE.ABX, 4, true);
add(0x1e, OP.ASL, MODE.ABX, 7);

// 0x20 - 0x2F
add(0x20, OP.JSR, MODE.ABS, 6);
add(0x21, OP.AND, MODE.IZX, 6);
add(0x24, OP.BIT, MODE.ZP, 3);
add(0x25, OP.AND, MODE.ZP, 3);
add(0x26, OP.ROL, MODE.ZP, 5);
add(0x28, OP.PLP, MODE.IMP, 4);
add(0x29, OP.AND, MODE.IMM, 2);
add(0x2a, OP.ROL, MODE.ACC, 2);
add(0x2c, OP.BIT, MODE.ABS, 4);
add(0x2d, OP.AND, MODE.ABS, 4);
add(0x2e, OP.ROL, MODE.ABS, 6);

// 0x30 - 0x3F
add(0x30, OP.BMI, MODE.REL, 2);
add(0x31, OP.AND, MODE.IZY, 5, true);
add(0x34, OP.NOP, MODE.ZPX, 4);
add(0x35, OP.AND, MODE.ZPX, 4);
add(0x36, OP.ROL, MODE.ZPX, 6);
add(0x38, OP.SEC, MODE.IMP, 2);
add(0x39, OP.AND, MODE.ABY, 4, true);
add(0x3a, OP.NOP, MODE.IMP, 2);
add(0x3c, OP.NOP, MODE.ABX, 4, true);
add(0x3d, OP.AND, MODE.ABX, 4, true);
add(0x3e, OP.ROL, MODE.ABX, 7);

// 0x40 - 0x4F
add(0x40, OP.RTI, MODE.IMP, 6);
add(0x41, OP.EOR, MODE.IZX, 6);
add(0x44, OP.NOP, MODE.ZP, 3);
add(0x45, OP.EOR, MODE.ZP, 3);
add(0x46, OP.LSR, MODE.ZP, 5);
add(0x48, OP.PHA, MODE.IMP, 3);
add(0x49, OP.EOR, MODE.IMM, 2);
add(0x4a, OP.LSR, MODE.ACC, 2);
add(0x4c, OP.JMP, MODE.ABS, 3);
add(0x4d, OP.EOR, MODE.ABS, 4);
add(0x4e, OP.LSR, MODE.ABS, 6);

// 0x50 - 0x5F
add(0x50, OP.BVC, MODE.REL, 2);
add(0x51, OP.EOR, MODE.IZY, 5, true);
add(0x54, OP.NOP, MODE.ZPX, 4);
add(0x55, OP.EOR, MODE.ZPX, 4);
add(0x56, OP.LSR, MODE.ZPX, 6);
add(0x58, OP.CLI, MODE.IMP, 2);
add(0x59, OP.EOR, MODE.ABY, 4, true);
add(0x5a, OP.NOP, MODE.IMP, 2);
add(0x5c, OP.NOP, MODE.ABX, 4, true);
add(0x5d, OP.EOR, MODE.ABX, 4, true);
add(0x5e, OP.LSR, MODE.ABX, 7);

// 0x60 - 0x6F
add(0x60, OP.RTS, MODE.IMP, 6);
add(0x61, OP.ADC, MODE.IZX, 6);
add(0x64, OP.NOP, MODE.ZP, 3);
add(0x65, OP.ADC, MODE.ZP, 3);
add(0x66, OP.ROR, MODE.ZP, 5);
add(0x68, OP.PLA, MODE.IMP, 4);
add(0x69, OP.ADC, MODE.IMM, 2);
add(0x6a, OP.ROR, MODE.ACC, 2);
add(0x6c, OP.JMP, MODE.IND, 5);
add(0x6d, OP.ADC, MODE.ABS, 4);
add(0x6e, OP.ROR, MODE.ABS, 6);

// 0x70 - 0x7F
add(0x70, OP.BVS, MODE.REL, 2);
add(0x71, OP.ADC, MODE.IZY, 5, true);
add(0x74, OP.NOP, MODE.ZPX, 4);
add(0x75, OP.ADC, MODE.ZPX, 4);
add(0x76, OP.ROR, MODE.ZPX, 6);
add(0x78, OP.SEI, MODE.IMP, 2);
add(0x79, OP.ADC, MODE.ABY, 4, true);
add(0x7a, OP.NOP, MODE.IMP, 2);
add(0x7c, OP.NOP, MODE.ABX, 4, true);
add(0x7d, OP.ADC, MODE.ABX, 4, true);
add(0x7e, OP.ROR, MODE.ABX, 7);

// 0x80 - 0x8F
add(0x80, OP.NOP, MODE.IMM, 2);
add(0x81, OP.STA, MODE.IZX, 6);
add(0x82, OP.NOP, MODE.IMM, 2);
add(0x84, OP.STY, MODE.ZP, 3);
add(0x85, OP.STA, MODE.ZP, 3);
add(0x86, OP.STX, MODE.ZP, 3);
add(0x88, OP.DEY, MODE.IMP, 2);
add(0x89, OP.NOP, MODE.IMM, 2);
add(0x8a, OP.TXA, MODE.IMP, 2);
add(0x8c, OP.STY, MODE.ABS, 4);
add(0x8d, OP.STA, MODE.ABS, 4);
add(0x8e, OP.STX, MODE.ABS, 4);

// 0x90 - 0x9F
add(0x90, OP.BCC, MODE.REL, 2);
add(0x91, OP.STA, MODE.IZY, 6);
add(0x94, OP.STY, MODE.ZPX, 4);
add(0x95, OP.STA, MODE.ZPX, 4);
add(0x96, OP.STX, MODE.ZPY, 4);
add(0x98, OP.TYA, MODE.IMP, 2);
add(0x99, OP.STA, MODE.ABY, 5);
add(0x9a, OP.TXS, MODE.IMP, 2);
add(0x9d, OP.STA, MODE.ABX, 5);

// 0xA0 - 0xAF
add(0xa0, OP.LDY, MODE.IMM, 2);
add(0xa1, OP.LDA, MODE.IZX, 6);
add(0xa2, OP.LDX, MODE.IMM, 2);
add(0xa4, OP.LDY, MODE.ZP, 3);
add(0xa5, OP.LDA, MODE.ZP, 3);
add(0xa6, OP.LDX, MODE.ZP, 3);
add(0xa8, OP.TAY, MODE.IMP, 2);
add(0xa9, OP.LDA, MODE.IMM, 2);
add(0xaa, OP.TAX, MODE.IMP, 2);
add(0xac, OP.LDY, MODE.ABS, 4);
add(0xad, OP.LDA, MODE.ABS, 4);
add(0xae, OP.LDX, MODE.ABS, 4);

// 0xB0 - 0xBF
add(0xb0, OP.BCS, MODE.REL, 2);
add(0xb1, OP.LDA, MODE.IZY, 5, true);
add(0xb4, OP.LDY, MODE.ZPX, 4);
add(0xb5, OP.LDA, MODE.ZPX, 4);
add(0xb6, OP.LDX, MODE.ZPY, 4);
add(0xb8, OP.CLV, MODE.IMP, 2);
add(0xb9, OP.LDA, MODE.ABY, 4, true);
add(0xba, OP.TSX, MODE.IMP, 2);
add(0xbc, OP.LDY, MODE.ABX, 4, true);
add(0xbd, OP.LDA, MODE.ABX, 4, true);
add(0xbe, OP.LDX, MODE.ABY, 4, true);

// 0xC0 - 0xCF
add(0xc0, OP.CPY, MODE.IMM, 2);
add(0xc1, OP.CMP, MODE.IZX, 6);
add(0xc2, OP.NOP, MODE.IMM, 2);
add(0xc4, OP.CPY, MODE.ZP, 3);
add(0xc5, OP.CMP, MODE.ZP, 3);
add(0xc6, OP.DEC, MODE.ZP, 5);
add(0xc8, OP.INY, MODE.IMP, 2);
add(0xc9, OP.CMP, MODE.IMM, 2);
add(0xca, OP.DEX, MODE.IMP, 2);
add(0xcc, OP.CPY, MODE.ABS, 4);
add(0xcd, OP.CMP, MODE.ABS, 4);
add(0xce, OP.DEC, MODE.ABS, 6);

// 0xD0 - 0xDF
add(0xd0, OP.BNE, MODE.REL, 2);
add(0xd1, OP.CMP, MODE.IZY, 5, true);
add(0xd4, OP.NOP, MODE.ZPX, 4);
add(0xd5, OP.CMP, MODE.ZPX, 4);
add(0xd6, OP.DEC, MODE.ZPX, 6);
add(0xd8, OP.CLD, MODE.IMP, 2);
add(0xd9, OP.CMP, MODE.ABY, 4, true);
add(0xda, OP.NOP, MODE.IMP, 2);
add(0xdc, OP.NOP, MODE.ABX, 4, true);
add(0xdd, OP.CMP, MODE.ABX, 4, true);
add(0xde, OP.DEC, MODE.ABX, 7);

// 0xE0 - 0xEF
add(0xe0, OP.CPX, MODE.IMM, 2);
add(0xe1, OP.SBC, MODE.IZX, 6);
add(0xe2, OP.NOP, MODE.IMM, 2);
add(0xe4, OP.CPX, MODE.ZP, 3);
add(0xe5, OP.SBC, MODE.ZP, 3);
add(0xe6, OP.INC, MODE.ZP, 5);
add(0xe8, OP.INX, MODE.IMP, 2);
add(0xe9, OP.SBC, MODE.IMM, 2);
add(0xea, OP.NOP, MODE.IMP, 2);
add(0xec, OP.CPX, MODE.ABS, 4);
add(0xed, OP.SBC, MODE.ABS, 4);
add(0xee, OP.INC, MODE.ABS, 6);

// 0xF0 - 0xFF
add(0xf0, OP.BEQ, MODE.REL, 2);
add(0xf1, OP.SBC, MODE.IZY, 5, true);
add(0xf4, OP.NOP, MODE.ZPX, 4);
add(0xf5, OP.SBC, MODE.ZPX, 4);
add(0xf6, OP.INC, MODE.ZPX, 6);
add(0xf8, OP.SED, MODE.IMP, 2);
add(0xf9, OP.SBC, MODE.ABY, 4, true);
add(0xfa, OP.NOP, MODE.IMP, 2);
add(0xfc, OP.NOP, MODE.ABX, 4, true);
add(0xfd, OP.SBC, MODE.ABX, 4, true);
add(0xfe, OP.INC, MODE.ABX, 7);

// ---- 非法/未定义操作码 ----
//
// 这一批是 nestest 后半段实际会执行的指令（日志里带 `*` 标记），
// 再加上社区整理的「稳定」未定义指令。读改写类指令没有跨页惩罚，写指令同理。
// 仍有少数操作码在真实 6502 变体上行为不一致，这里按主流 NES 行为实现；
// 完全没有定义的地址会落到 step() 的兜底分支，按 2 周期 NOP 处理。

// SBC 的官方别名
add(0xeb, OP.SBC, MODE.IMM, 2);

// 剩余的 NOP 变体（隐含寻址，2 周期）
add(0x3a, OP.NOP, MODE.IMP, 2);
add(0x5a, OP.NOP, MODE.IMP, 2);
add(0x7a, OP.NOP, MODE.IMP, 2);
add(0xda, OP.NOP, MODE.IMP, 2);
add(0xfa, OP.NOP, MODE.IMP, 2);

// LAX ($A7/$AF/$B3/$B7/$BF/$A3/$AB)
add(0xa7, OP.LAX, MODE.ZP, 3);
add(0xaf, OP.LAX, MODE.ABS, 4);
add(0xb3, OP.LAX, MODE.IZY, 5, true);
add(0xb7, OP.LAX, MODE.ZPY, 4);
add(0xbf, OP.LAX, MODE.ABY, 4, true);
add(0xa3, OP.LAX, MODE.IZX, 6);
add(0xab, OP.LAX, MODE.IMM, 2);

// SAX ($87/$8F/$97/$83)
add(0x87, OP.SAX, MODE.ZP, 3);
add(0x8f, OP.SAX, MODE.ABS, 4);
add(0x97, OP.SAX, MODE.ZPY, 4);
add(0x83, OP.SAX, MODE.IZX, 6);

// DCP ($C7/$CF/$D7/$DF/$DB/$C3/$D3)
add(0xc7, OP.DCP, MODE.ZP, 5);
add(0xcf, OP.DCP, MODE.ABS, 6);
add(0xd7, OP.DCP, MODE.ZPX, 6);
add(0xdf, OP.DCP, MODE.ABX, 7);
add(0xdb, OP.DCP, MODE.ABY, 7);
add(0xc3, OP.DCP, MODE.IZX, 8);
add(0xd3, OP.DCP, MODE.IZY, 8);

// ISB ($E7/$EF/$F7/$FF/$FB/$E3/$F3)
add(0xe7, OP.ISB, MODE.ZP, 5);
add(0xef, OP.ISB, MODE.ABS, 6);
add(0xf7, OP.ISB, MODE.ZPX, 6);
add(0xff, OP.ISB, MODE.ABX, 7);
add(0xfb, OP.ISB, MODE.ABY, 7);
add(0xe3, OP.ISB, MODE.IZX, 8);
add(0xf3, OP.ISB, MODE.IZY, 8);

// SLO ($07/$0F/$17/$1F/$1B/$03/$13)
add(0x07, OP.SLO, MODE.ZP, 5);
add(0x0f, OP.SLO, MODE.ABS, 6);
add(0x17, OP.SLO, MODE.ZPX, 6);
add(0x1f, OP.SLO, MODE.ABX, 7);
add(0x1b, OP.SLO, MODE.ABY, 7);
add(0x03, OP.SLO, MODE.IZX, 8);
add(0x13, OP.SLO, MODE.IZY, 8);

// RLA ($27/$2F/$37/$3F/$3B/$23/$33)
add(0x27, OP.RLA, MODE.ZP, 5);
add(0x2f, OP.RLA, MODE.ABS, 6);
add(0x37, OP.RLA, MODE.ZPX, 6);
add(0x3f, OP.RLA, MODE.ABX, 7);
add(0x3b, OP.RLA, MODE.ABY, 7);
add(0x23, OP.RLA, MODE.IZX, 8);
add(0x33, OP.RLA, MODE.IZY, 8);

// SRE ($47/$4F/$57/$5F/$5B/$43/$53)
add(0x47, OP.SRE, MODE.ZP, 5);
add(0x4f, OP.SRE, MODE.ABS, 6);
add(0x57, OP.SRE, MODE.ZPX, 6);
add(0x5f, OP.SRE, MODE.ABX, 7);
add(0x5b, OP.SRE, MODE.ABY, 7);
add(0x43, OP.SRE, MODE.IZX, 8);
add(0x53, OP.SRE, MODE.IZY, 8);

// RRA ($67/$6F/$77/$7F/$7B/$63/$73)
add(0x67, OP.RRA, MODE.ZP, 5);
add(0x6f, OP.RRA, MODE.ABS, 6);
add(0x77, OP.RRA, MODE.ZPX, 6);
add(0x7f, OP.RRA, MODE.ABX, 7);
add(0x7b, OP.RRA, MODE.ABY, 7);
add(0x63, OP.RRA, MODE.IZX, 8);
add(0x73, OP.RRA, MODE.IZY, 8);

// ANC ($0B/$2B)：AND 立即数，结果的最高位进 C
add(0x0b, OP.ANC, MODE.IMM, 2);
add(0x2b, OP.ANC, MODE.IMM, 2);

// ALR ($4B)：AND 立即数后 LSR A
add(0x4b, OP.ALR, MODE.IMM, 2);

// ARR ($6B)：AND 立即数后带进位 ROR，C/V 取结果的位 6/5
add(0x6b, OP.ARR, MODE.IMM, 2);

// AXS/SBX ($CB)：(A & X) - 立即数 → X
add(0xcb, OP.AXS, MODE.IMM, 2);

// ANE/XAA ($8B)：(A | 0xEE) & X & 立即数 → A
add(0x8b, OP.ANE, MODE.IMM, 2);

// LAS ($BB)：内存 & S → A/X/S
add(0xbb, OP.LAS, MODE.ABY, 4, true);

// SHA/AHX ($9F 绝对,Y / $93 间接,Y)：写 A & X & (地址高 + 1)
add(0x9f, OP.SHA, MODE.ABY, 5);
add(0x93, OP.SHA, MODE.IZY, 6);

// SHX ($9E)：写 X & (地址高 + 1)
add(0x9e, OP.SHX, MODE.ABY, 5);

// SHY ($9C)：写 Y & (地址高 + 1)
add(0x9c, OP.SHY, MODE.ABX, 5);

// TAS ($9B)：S = A & X，再写 S & (地址高 + 1)
add(0x9b, OP.TAS, MODE.ABY, 5);

// KIL/JAM：锁死 CPU，直到复位
for (const opcode of [0x02, 0x12, 0x22, 0x32, 0x42, 0x52, 0x62, 0x72, 0x92, 0xb2, 0xd2, 0xf2]) {
  add(opcode, OP.KIL, MODE.IMP, 2);
}

export class CPU {
  // 寄存器
  PC = 0x8000; // 程序计数器
  SP = 0xfd; // 堆栈指针
  A = 0; // 累加器
  X = 0; // X寄存器
  Y = 0; // Y寄存器
  P = 0x24; // 状态寄存器

  /** 累计执行过的周期数（含 reset 的 7 个周期），nestest 比对用。 */
  cycles = 0;

  /** KIL/JAM 之后 CPU 停止取指，只有复位能恢复。 */
  halted = false;

  /** 内存访问一律走总线：RAM / PPU / APU / 手柄 / 卡带都挂在上面。 */
  private bus: Bus;
  /** OAM DMA 等阻塞周期。 */
  private stallCycles = 0;
  /** 寻址过程中是否跨页（用于周期惩罚）。 */
  private crossed = false;
  private nmiPending = false;
  private irqPending = false;

  static readonly OPCODES = OPCODES;

  constructor(bus: Bus) {
    this.bus = bus;
  }

  /** 复位：从 $FFFC 取入口地址。 */
  reset() {
    this.A = 0;
    this.X = 0;
    this.Y = 0;
    this.SP = 0xfd;
    this.P = FLAG_U | FLAG_I;
    this.PC = this.readWord(0xfffc);
    this.stallCycles = 0;
    this.nmiPending = false;
    this.irqPending = false;
    this.halted = false;
    this.cycles = 7;
  }

  /** 触发 NMI（PPU 在 VBlank 起始处调用）。 */
  nmi() {
    this.nmiPending = true;
  }

  /** 导出 CPU 状态（纯数据，可直接 JSON 序列化）。 */
  saveState(): CPUState {
    return {
      PC: this.PC,
      SP: this.SP,
      A: this.A,
      X: this.X,
      Y: this.Y,
      P: this.P,
      cycles: this.cycles,
      stallCycles: this.stallCycles,
      nmiPending: this.nmiPending,
      irqPending: this.irqPending,
      halted: this.halted,
    };
  }

  /** 恢复 CPU 状态；调用方保证数据来自同一版本的 saveState()。 */
  loadState(state: CPUState): void {
    this.PC = state.PC & 0xffff;
    this.SP = state.SP & 0xff;
    this.A = state.A & 0xff;
    this.X = state.X & 0xff;
    this.Y = state.Y & 0xff;
    this.P = state.P & 0xff;
    this.cycles = state.cycles >>> 0;
    this.stallCycles = state.stallCycles >>> 0;
    this.nmiPending = state.nmiPending;
    this.irqPending = state.irqPending;
    this.halted = state.halted;
    this.crossed = false;
  }

  /** 触发 IRQ（APU / Mapper 调用）。 */
  irq() {
    this.irqPending = true;
  }

  /** 追加阻塞周期（OAM DMA 等）。 */
  stall(cycles: number) {
    this.stallCycles += cycles;
  }

  /** 执行一条指令，返回消耗的周期数。 */
  step(): number {
    if (this.halted) return this.tick(1);

    if (this.stallCycles > 0) {
      this.stallCycles--;
      return this.tick(1);
    }
    if (this.nmiPending) {
      this.nmiPending = false;
      return this.interrupt(0xfffa);
    }
    if (this.irqPending && (this.P & FLAG_I) === 0) {
      this.irqPending = false;
      return this.interrupt(0xfffe);
    }

    const opcode = this.fetch8();
    const info = OPCODES[opcode];
    if (!info) {
      // 未实现的非法操作码：按 2 周期 NOP 处理（不消耗操作数，可能失步）
      return this.tick(2);
    }

    this.crossed = false;

    switch (info.op) {
      case OP.JSR: {
        const target = this.fetch16();
        this.push16((this.PC - 1) & 0xffff);
        this.PC = target;
        return this.tick(6);
      }
      case OP.RTS:
        this.PC = (this.pull16() + 1) & 0xffff;
        return this.tick(6);
      case OP.RTI:
        this.P = (this.pull8() & ~FLAG_B) | FLAG_U;
        this.PC = this.pull16();
        return this.tick(6);
      case OP.BRK: {
        this.PC = (this.PC + 1) & 0xffff; // 跳过 padding 字节
        this.push16(this.PC);
        this.push8(this.P | FLAG_B | FLAG_U);
        this.setFlag(FLAG_I, true);
        this.PC = this.readWord(0xfffe);
        return this.tick(7);
      }
      case OP.JMP:
        this.PC = info.mode === MODE.IND ? this.readIndirect(this.fetch16()) : this.fetch16();
        return this.tick(info.cycles);
      case OP.BPL:
        return this.branch(!this.flag(FLAG_N));
      case OP.BMI:
        return this.branch(this.flag(FLAG_N));
      case OP.BVC:
        return this.branch(!this.flag(FLAG_V));
      case OP.BVS:
        return this.branch(this.flag(FLAG_V));
      case OP.BCC:
        return this.branch(!this.flag(FLAG_C));
      case OP.BCS:
        return this.branch(this.flag(FLAG_C));
      case OP.BNE:
        return this.branch(!this.flag(FLAG_Z));
      case OP.BEQ:
        return this.branch(this.flag(FLAG_Z));
      default:
        break;
    }

    const address = this.resolveAddress(info.mode);
    const cost = info.cycles + (info.cross && this.crossed ? 1 : 0);

    switch (info.op) {
      case OP.LDA:
        this.A = this.readByte(address);
        this.setZN(this.A);
        break;
      case OP.LDX:
        this.X = this.readByte(address);
        this.setZN(this.X);
        break;
      case OP.LDY:
        this.Y = this.readByte(address);
        this.setZN(this.Y);
        break;
      case OP.STA:
        this.writeByte(address, this.A);
        break;
      case OP.STX:
        this.writeByte(address, this.X);
        break;
      case OP.STY:
        this.writeByte(address, this.Y);
        break;
      case OP.ORA:
        this.A |= this.readByte(address);
        this.setZN(this.A);
        break;
      case OP.AND:
        this.A &= this.readByte(address);
        this.setZN(this.A);
        break;
      case OP.EOR:
        this.A ^= this.readByte(address);
        this.setZN(this.A);
        break;
      case OP.ADC:
        this.adc(this.readByte(address));
        break;
      case OP.SBC:
        this.adc(~this.readByte(address) & 0xff);
        break;
      case OP.CMP:
        this.compare(this.A, this.readByte(address));
        break;
      case OP.CPX:
        this.compare(this.X, this.readByte(address));
        break;
      case OP.CPY:
        this.compare(this.Y, this.readByte(address));
        break;
      case OP.BIT: {
        const value = this.readByte(address);
        this.setFlag(FLAG_Z, (this.A & value) === 0);
        this.setFlag(FLAG_N, (value & 0x80) !== 0);
        this.setFlag(FLAG_V, (value & 0x40) !== 0);
        break;
      }
      case OP.ASL:
        this.shift(address, info.mode === MODE.ACC, "asl");
        break;
      case OP.LSR:
        this.shift(address, info.mode === MODE.ACC, "lsr");
        break;
      case OP.ROL:
        this.shift(address, info.mode === MODE.ACC, "rol");
        break;
      case OP.ROR:
        this.shift(address, info.mode === MODE.ACC, "ror");
        break;
      case OP.INC: {
        const value = (this.readByte(address) + 1) & 0xff;
        this.writeByte(address, value);
        this.setZN(value);
        break;
      }
      case OP.DEC: {
        const value = (this.readByte(address) - 1) & 0xff;
        this.writeByte(address, value);
        this.setZN(value);
        break;
      }
      case OP.PHA:
        this.push8(this.A);
        break;
      case OP.PHP:
        this.push8(this.P | FLAG_B | FLAG_U);
        break;
      case OP.PLA:
        this.A = this.pull8();
        this.setZN(this.A);
        break;
      case OP.PLP:
        this.P = (this.pull8() & ~FLAG_B) | FLAG_U;
        break;
      case OP.CLC:
        this.setFlag(FLAG_C, false);
        break;
      case OP.SEC:
        this.setFlag(FLAG_C, true);
        break;
      case OP.CLI:
        this.setFlag(FLAG_I, false);
        break;
      case OP.SEI:
        this.setFlag(FLAG_I, true);
        break;
      case OP.CLV:
        this.setFlag(FLAG_V, false);
        break;
      case OP.CLD:
        this.setFlag(FLAG_D, false);
        break;
      case OP.SED:
        this.setFlag(FLAG_D, true);
        break;
      case OP.DEX:
        this.X = (this.X - 1) & 0xff;
        this.setZN(this.X);
        break;
      case OP.DEY:
        this.Y = (this.Y - 1) & 0xff;
        this.setZN(this.Y);
        break;
      case OP.INX:
        this.X = (this.X + 1) & 0xff;
        this.setZN(this.X);
        break;
      case OP.INY:
        this.Y = (this.Y + 1) & 0xff;
        this.setZN(this.Y);
        break;
      case OP.TAX:
        this.X = this.A;
        this.setZN(this.X);
        break;
      case OP.TAY:
        this.Y = this.A;
        this.setZN(this.Y);
        break;
      case OP.TSX:
        this.X = this.SP;
        this.setZN(this.X);
        break;
      case OP.TXA:
        this.A = this.X;
        this.setZN(this.A);
        break;
      case OP.TXS:
        this.SP = this.X;
        break;
      case OP.TYA:
        this.A = this.Y;
        this.setZN(this.A);
        break;
      case OP.NOP:
        break;

      // ---- 非法/未定义操作码 ----
      case OP.LAX:
        this.A = this.readByte(address);
        this.X = this.A;
        this.setZN(this.A);
        break;
      case OP.SAX:
        this.writeByte(address, this.A & this.X);
        break;
      case OP.DCP: {
        const value = (this.readByte(address) - 1) & 0xff;
        this.writeByte(address, value);
        this.compare(this.A, value);
        break;
      }
      case OP.ISB: {
        const value = (this.readByte(address) + 1) & 0xff;
        this.writeByte(address, value);
        this.adc(~value & 0xff);
        break;
      }
      case OP.SLO: {
        const value = this.readByte(address);
        const shifted = (value << 1) & 0xff;
        this.writeByte(address, shifted);
        this.setFlag(FLAG_C, (value & 0x80) !== 0);
        this.A |= shifted;
        this.setZN(this.A);
        break;
      }
      case OP.RLA: {
        const value = this.readByte(address);
        const carryIn = this.flag(FLAG_C) ? 1 : 0;
        const rotated = ((value << 1) | carryIn) & 0xff;
        this.writeByte(address, rotated);
        this.setFlag(FLAG_C, (value & 0x80) !== 0);
        this.A &= rotated;
        this.setZN(this.A);
        break;
      }
      case OP.SRE: {
        const value = this.readByte(address);
        const shifted = value >> 1;
        this.writeByte(address, shifted);
        this.setFlag(FLAG_C, (value & 0x01) !== 0);
        this.A ^= shifted;
        this.setZN(this.A);
        break;
      }
      case OP.RRA: {
        const value = this.readByte(address);
        const carryIn = this.flag(FLAG_C) ? 0x80 : 0;
        const rotated = (value >> 1) | carryIn;
        this.writeByte(address, rotated);
        this.setFlag(FLAG_C, (value & 0x01) !== 0);
        this.adc(rotated);
        break;
      }
      case OP.ANC: {
        this.A &= this.readByte(address);
        this.setFlag(FLAG_C, (this.A & 0x80) !== 0);
        this.setZN(this.A);
        break;
      }
      case OP.ALR: {
        this.A &= this.readByte(address);
        this.setFlag(FLAG_C, (this.A & 0x01) !== 0);
        this.A >>= 1;
        this.setZN(this.A);
        break;
      }
      case OP.ARR: {
        const value = this.readByte(address);
        let result = this.A & value;
        result = (result >> 1) | (this.flag(FLAG_C) ? 0x80 : 0);
        this.setFlag(FLAG_C, (result & 0x40) !== 0);
        this.setFlag(FLAG_V, ((result & 0x40) !== 0) !== ((result & 0x20) !== 0));
        this.A = result;
        this.setZN(result);
        break;
      }
      case OP.AXS: {
        const value = this.readByte(address);
        const difference = (this.A & this.X) - value;
        this.setFlag(FLAG_C, difference >= 0);
        this.X = difference & 0xff;
        this.setZN(this.X);
        break;
      }
      case OP.ANE: {
        // 常量 0xEE 是 RP2A03 上实测的 magic；不同 6502 变体会不同。
        this.A = (this.A | 0xee) & this.X & this.readByte(address);
        this.setZN(this.A);
        break;
      }
      case OP.LAS: {
        const value = this.readByte(address) & this.SP;
        this.A = value;
        this.X = value;
        this.SP = value;
        this.setZN(value);
        break;
      }
      case OP.SHA:
        this.writeByte(address, (this.A & this.X & ((address >> 8) + 1)) & 0xff);
        break;
      case OP.SHX:
        this.writeByte(address, (this.X & ((address >> 8) + 1)) & 0xff);
        break;
      case OP.SHY:
        this.writeByte(address, (this.Y & ((address >> 8) + 1)) & 0xff);
        break;
      case OP.TAS:
        this.SP = this.A & this.X;
        this.writeByte(address, (this.SP & ((address >> 8) + 1)) & 0xff);
        break;
      case OP.KIL:
        this.halted = true;
        break;
      default:
        break;
    }

    return this.tick(cost);
  }

  // ---- 总线访问 ----

  readByte(pointer: number) {
    return this.bus.read(pointer);
  }

  writeByte(pointer: number, value: number) {
    this.bus.write(pointer, value);
  }

  readWord(pointer: number) {
    return this.readByte(pointer) | (this.readByte((pointer + 1) & 0xffff) << 8);
  }

  // ---- 取指与寻址 ----

  private fetch8(): number {
    const value = this.readByte(this.PC);
    this.PC = (this.PC + 1) & 0xffff;
    return value;
  }

  private fetch16(): number {
    const lo = this.fetch8();
    const hi = this.fetch8();
    return lo | (hi << 8);
  }

  private resolveAddress(mode: Mode): number {
    switch (mode) {
      case MODE.IMP:
      case MODE.ACC:
        return 0;
      case MODE.IMM: {
        // 立即数的「地址」就是操作数所在的字节，执行阶段再读出来
        const address = this.PC;
        this.PC = (this.PC + 1) & 0xffff;
        return address;
      }
      case MODE.ZP:
        return this.fetch8();
      case MODE.ZPX:
        return (this.fetch8() + this.X) & 0xff;
      case MODE.ZPY:
        return (this.fetch8() + this.Y) & 0xff;
      case MODE.ABS:
        return this.fetch16();
      case MODE.ABX: {
        const base = this.fetch16();
        const address = (base + this.X) & 0xffff;
        this.crossed = (base & 0xff00) !== (address & 0xff00);
        return address;
      }
      case MODE.ABY: {
        const base = this.fetch16();
        const address = (base + this.Y) & 0xffff;
        this.crossed = (base & 0xff00) !== (address & 0xff00);
        return address;
      }
      case MODE.IZX: {
        const pointer = (this.fetch8() + this.X) & 0xff;
        return this.readByte(pointer) | (this.readByte((pointer + 1) & 0xff) << 8);
      }
      case MODE.IZY: {
        const pointer = this.fetch8();
        const base = this.readByte(pointer) | (this.readByte((pointer + 1) & 0xff) << 8);
        const address = (base + this.Y) & 0xffff;
        this.crossed = (base & 0xff00) !== (address & 0xff00);
        return address;
      }
      case MODE.IND:
      case MODE.REL:
        throw new Error("IND / REL 由 step() 单独处理");
    }
  }

  /** JMP ($xxxx) 的跨页缺陷：高字节从同一页内取。 */
  private readIndirect(pointer: number): number {
    const lo = this.readByte(pointer);
    const hi = this.readByte((pointer & 0xff00) | ((pointer + 1) & 0xff));
    return lo | (hi << 8);
  }

  private branch(taken: boolean): number {
    const offset = this.fetch8();
    if (!taken) return this.tick(2);

    const from = this.PC;
    this.PC = (this.PC + ((offset << 24) >> 24)) & 0xffff;
    return this.tick((from & 0xff00) !== (this.PC & 0xff00) ? 4 : 3);
  }

  // ---- 指令辅助 ----

  private tick(count: number): number {
    this.cycles += count;
    return count;
  }

  private flag(mask: number): boolean {
    return (this.P & mask) !== 0;
  }

  private setFlag(mask: number, on: boolean) {
    if (on) {
      this.P |= mask;
    } else {
      this.P &= ~mask;
    }
  }

  private setZN(value: number) {
    this.setFlag(FLAG_Z, value === 0);
    this.setFlag(FLAG_N, (value & 0x80) !== 0);
  }

  private adc(value: number) {
    const carry = this.flag(FLAG_C) ? 1 : 0;
    const sum = this.A + value + carry;
    const result = sum & 0xff;

    this.setFlag(FLAG_C, sum > 0xff);
    this.setFlag(FLAG_V, (~(this.A ^ value) & (this.A ^ result) & 0x80) !== 0);

    this.A = result;
    this.setZN(result);
  }

  private compare(register: number, value: number) {
    this.setFlag(FLAG_C, register >= value);
    this.setZN((register - value) & 0xff);
  }

  private shift(address: number, accumulator: boolean, kind: "asl" | "lsr" | "rol" | "ror") {
    const value = accumulator ? this.A : this.readByte(address);
    let result = 0;

    switch (kind) {
      case "asl":
        this.setFlag(FLAG_C, (value & 0x80) !== 0);
        result = (value << 1) & 0xff;
        break;
      case "lsr":
        this.setFlag(FLAG_C, (value & 0x01) !== 0);
        result = value >> 1;
        break;
      case "rol": {
        const carryIn = this.flag(FLAG_C) ? 1 : 0;
        this.setFlag(FLAG_C, (value & 0x80) !== 0);
        result = ((value << 1) | carryIn) & 0xff;
        break;
      }
      case "ror": {
        const carryIn = this.flag(FLAG_C) ? 0x80 : 0;
        this.setFlag(FLAG_C, (value & 0x01) !== 0);
        result = (value >> 1) | carryIn;
        break;
      }
    }

    if (accumulator) {
      this.A = result;
    } else {
      this.writeByte(address, result);
    }
    this.setZN(result);
  }

  private push8(value: number) {
    this.writeByte(0x0100 | this.SP, value);
    this.SP = (this.SP - 1) & 0xff;
  }

  private pull8(): number {
    this.SP = (this.SP + 1) & 0xff;
    return this.readByte(0x0100 | this.SP);
  }

  private push16(value: number) {
    this.push8((value >> 8) & 0xff);
    this.push8(value & 0xff);
  }

  private pull16(): number {
    const lo = this.pull8();
    const hi = this.pull8();
    return lo | (hi << 8);
  }

  private interrupt(vector: number): number {
    this.push16(this.PC);
    this.push8((this.P | FLAG_U) & ~FLAG_B);
    this.setFlag(FLAG_I, true);
    this.PC = this.readWord(vector);
    return this.tick(7);
  }
}
