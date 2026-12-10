# Roadmap 路线图

本路线图描述 NES 模拟器从骨架到可玩的分阶段目标。每个阶段都以「能跑通某类 ROM」为验收标准，避免只堆代码而没有可验证成果。

- 图例：`[x]` 已完成 · `[ ]` 待办 · `[~]` 进行中
- 优先级：P0 必须 · P1 重要 · P2 增强

---

## 阶段 0：工程骨架（已完成）

基础架构、模块划分和文档。

- [x] Vite + TypeScript 项目初始化
- [x] `NES` 顶层编排：每帧 ~29780 CPU 周期驱动 CPU/PPU/APU
- [x] 硬件模块类骨架：Cartridge / Mapper / Controller / Screen / CPU / PPU / APU
- [x] 迁移为 pnpm workspace：`@gausszhou/nes`（无头核心）+ `@gausszhou/nes-web`（渲染与输入）
- [x] 硬件与术语文档（`docs/Hardware.md`、`docs/Glossary.md`）

---

## 阶段 1：最小可运行（MVP）

目标：加载一个最简单的 NROM 卡带，画面能出背景，键盘能操作。

### 1.1 卡带与内存总线 · P0

- [x] 解析 iNES header（magic `NES\x1A`、PRG/CHR 大小、mapper 号、mirroring）
- [x] `Cartridge` 拆分 PRG ROM / CHR ROM / trainer
- [x] 实现 CPU 内存映射（2KB RAM 镜像、PPU/APU/手柄寄存器、PRG ROM 窗口）
- [x] Mapper 000（NROM）完整读写，支持 16KB/32KB PRG

### 1.2 CPU · P0

- [x] 完整寻址模式（立即、零页、零页变址、绝对、绝对变址、`(zp,X)`、`(zp),Y`、间接、相对）
- [x] 官方指令集 151 条，含用于填充的 NOP 变体；操作码表由 `OPCODES` 单一数据源生成
- [x] 复位向量读取与启动流程（`RESET` → 从 `$FFFC` 取 PC，`SP=0xFD`）
- [x] NMI / IRQ / BRK 中断与 `cycles` 累计周期（含跨页、分支、`JMP ($xxFF)` 缺陷）
- [x] nestest 指令级比对：官方 5259 条全部通过（寄存器 + 逐条周期）

### 1.3 PPU · P0

- [x] 寄存器映射（`$2000-$2007`）与 VRAM 地址锁存、读取缓冲、调色板镜像
- [x] 名称表 / 属性表 / 图案表读取，水平/垂直/四屏镜像
- [x] 背景渲染 256×240 + loopy 滚动（`v`/`t`/`x`，dot 256/257 与预渲染行同步）
- [x] 内置 64 色调色板转 RGBA（`Palette.ts`，小端打包可直接写 `ImageData`）
- [x] VBlank 标志与 NMI 时序（扫描线 241），`$4014` OAM DMA
- [x] `Screen` 改用 `ImageData` + 离屏画布放大，替代逐像素 `fillRect`
- [x] 精灵渲染、sprite 0 hit（阶段 3）

### 1.4 输入 · P0

- [x] 手柄 `$4016/$4017` 移位读取（strobe 期间恒输出 A，第 8 位后恒为 1，不回卷）
- [x] 键盘 keydown/keyup 映射到 `Controller.state`
- [x] 支持 1、2 号手柄（1P 方向键 + Z/X，2P WASD + J/K）

### 1.5 主循环 · P1

- [x] `requestAnimationFrame` + 时间累加器固定步长，屏幕刷新率无关
- [x] ROM 文件选择与拖放加载，解析失败 / 不支持的 mapper 在页面上给出提示

**验收**：能加载 NROM 测试 ROM，显示静态背景，方向键/AB 键有响应。

> 实现说明：渲染关闭时 PPU 不再改动 `v`（滚动更新只在渲染开启时发生），
> 否则会踩坏 CPU 正在连续写入的 VRAM 地址——这一条曾让 nestest 菜单整屏错位。

---

## 阶段 2：CPU 完整性与时序（已完成）

目标：通过 `nestest` 等指令级测试，周期数接近真实硬件。

- [x] 全部 151 条官方 6502 操作码 + 全部寻址模式 · P0
- [x] 每指令精确周期计数（含跨页、分支惩罚、`JMP ($xxFF)` 缺陷） · P0
- [x] 中断：NMI（VBlank）、IRQ/BRK、复位，含压栈顺序与 B/U 标志 · P0
- [x] 状态寄存器标志位正确性（N/V/Z/C，忽略十进制模式） · P0
- [x] nestest 覆盖的非法操作码：NOP 变体、LAX、SAX、DCP、ISB、SLO、RLA、SRE、RRA、SBC `$EB` · P1
- [x] 其余未定义操作码安全兜底：按 2 周期 NOP 处理，不失步、不越界 · P1
- [x] 单元测试：nestest 全量日志比对 + 中断/复位语义 + 非法操作码行为与周期 · P1
- [x] KIL/JAM、ARR、ALR、AXS、ANE、SHA/SHX/SHY/TAS 等行为不一致的操作码 · P2

**验收**：`nestest` 自动运行日志与参考实现逐行一致。✅ **8991/8991 全部通过**（含非法操作码段）

> 说明：这些操作码在不同 6502 变体上行为不一致，按主流 NES（RP2A03）行为实现；
> KIL/JAM 会把 CPU 锁死到下一次复位。仍未定义的地址继续按 2 周期 NOP 兜底。

---

## 阶段 3：完整画面（已完成）

目标：精灵、滚动、调色板齐全，主流游戏可正常显示。

- [x] 精灵渲染：OAM 扫描、每扫描线 8 个上限与溢出标志、背景/精灵优先级、水平/垂直翻转、8×8 与 8×16 · P0
- [x] 背景滚动：`PPUSCROLL` / `PPUADDR` 与 loopy 精细滚动（`v`/`t`/`x`） · P0
- [x] 调色板 RAM 与镜像、背景/精灵透明规则、左侧 8 像素裁剪 · P0
- [x] 精灵 0 命中（sprite 0 hit）与 VBlank 标志，预渲染扫描线统一清理 · P1
- [x] 图案表/名称表镜像（horizontal / vertical / four-screen） · P1
- [x] 逐扫描线渲染：每条可见扫描线用当时的 `v` 合成，帧内滚动变化对后续扫描线生效 · P1
- [x] 子扫描线精度：逐 dot 的精灵评估、mid-scanline 寄存器写入 · P2

**验收**：《Super Mario Bros.》等经典游戏画面与滚动正确。

> 实现说明：背景与精灵都按点合成，扫描线中途写 `PPUMASK` / `PPUCTRL` /
> `PPUSCROLL` 会立即影响该行后续像素。精灵在上一行 dot 65-256 按 OAM 条目逐个
> 评估，dot 257 提交给下一行；OAM 在评估之后的改动不会回改下一行。
>
> 本仓库不附带商业 ROM，验收以精灵/滚动/命中的单元与端到端测试为准；
> 真实游戏的人工验证需要自备 ROM。

---

## 阶段 4：音频（已完成）

目标：能听到接近原声的 BGM 与音效。

- [x] 脉冲通道（方波、4 种占空比、包络、扫频、长度计数器） · P1
- [x] 三角通道（32 步序列、线性计数器） · P1
- [x] 噪声通道（15 位 LFSR、短模式、包络） · P1
- [x] 帧序列器（4 步 / 5 步模式）与帧 IRQ，长度计数器 / 包络单元 · P1
- [x] Web Audio 输出：AudioWorklet + 环形缓冲，采样率直接对齐 `AudioContext` · P1
- [x] DMC（DPCM 采样播放）：内存取指、7 位增量输出、loop 与 IRQ · P2
- [x] 硬件模拟滤波器（低通 / 高通） · P2

**验收**：游戏 BGM 与音效可辨识、无明显延迟。

> 音高验证：合成 ROM 编程周期 253 → 实测 **440.4Hz**（理论 440.4），
> 周期 126 → 实测 **881.8Hz**（理论 880.8），误差 0.2% 以内。
>
> 没有重采样：APU 的 `sampleRate` 直接取 `AudioContext.sampleRate`（常见 48kHz），
> 少一层插值就少一类爆音来源。
>
> DMC 已接通采样播放与 IRQ；输出级另有 37Hz 高通 + 14kHz 低通的一阶模拟滤波，
> 去掉 DAC 直流偏置并削掉高频开关噪声。

---

## 阶段 5：Mapper 与兼容性（Mapper 部分已完成）

目标：覆盖常见卡带类型，提升 ROM 兼容率。

- [x] Mapper 001（MMC1）：5 位串行口、PRG 模式 0-3、CHR 4/8 KB 模式、运行时镜像切换 · P1
- [x] Mapper 002（UxROM）：`$C000` 固定最后一块，低段可切，CHR RAM · P1
- [x] Mapper 003（CNROM）：PRG 固定，CHR 8 KB 分块切换 · P1
- [x] Mapper 004（MMC3，含扫描线 IRQ）：8 个 bank 寄存器、PRG/CHR 双模式、IRQ latch/使能/应答 · P2
- [x] 电池存档（SRAM + localStorage）：core 导出 PRG RAM 快照，Web 按 ROM 名+大小持久化 · P2
- [x] 常见 mapper 兼容性清单：`COMPATIBILITY.md`（支持矩阵 + 已知差异 + 自测清单） · P2

**验收**：常见 mapper 游戏可加载并运行。

---

## 阶段 6：体验与工程化（已完成）

- [x] 暂停 / 重置 / 快进 / 存档状态 · P2
- [x] 帧率与性能面板 · P2
- [x] 移动端触屏手柄 · P2
- [x] 自动化测试（CPU/PPU/APU/Mapper/存档 + 集成 + Web，183 条） · P1
- [x] CI：类型检查 + 构建 + 测试 · P1
- [x] 打包发布静态站点：GitHub Pages + GitHub Actions 自动部署（<https://gausszhou.github.io/game-emulator-nes-js/>） · P2

---

## 里程碑总览

| 里程碑 | 内容 | 状态 |
|--------|------|------|
| M0 | 工程骨架 | ✅ 完成 |
| M1 | MVP：NROM + 背景 + 输入 | ✅ 完成 |
| M2 | CPU 指令完整 + 时序 | ✅ 完成（nestest 全量 8991 条一致） |
| M3 | 精灵 + 滚动 + 调色板 | ✅ 完成 |
| M4 | APU 音频 | ✅ 完成（音高实测 440.4Hz） |
| M5 | 多 Mapper + 兼容性 | ✅ 完成（Mapper 0/1/2/3/4 + 电池存档 + 兼容清单） |
| M6 | 体验与工程化 | ✅ 完成（暂停/快进/即时存档、性能面板、触屏手柄） |
