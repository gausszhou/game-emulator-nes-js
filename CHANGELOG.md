# Changelog 更新日志

本项目所有重要变更都记录在此文件。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased] 未发布

### Added 新增

- `NES` 顶层编排类：以每帧约 29,780 CPU 周期驱动 CPU/PPU/APU 同步运行
- CPU 基础骨架：6502 寄存器、64KB 内存、56 条指令名称表、`loadROM` 与基本读写
- PPU 基础骨架：VRAM、64 色调色板、双图案表、256×240 帧缓冲与扫描线渲染接口
- APU 基础骨架：5 个声道（脉冲×2、三角、噪声、DMC），Web Audio 输出待由宿主层接入
- 卡带 `Cartridge` 与 `Mapper` 工厂，预留 NROM/MMC1/UxROM/CNROM/MMC3 分支
- `Controller` 手柄状态模型与键盘键位映射定义
- `Screen` 基于 Canvas 的 256×240 屏幕，2 倍像素放大
- 硬件规格文档 `docs/Hardware.md` 与术语表 `docs/Glossary.md`
- 路线图 `ROADMAP.md` 与更新日志 `CHANGELOG.md`
- pnpm workspace：`@gausszhou/nes`（无头核心）与 `@gausszhou/nes-web`（浏览器宿主）
- Vitest 单元测试（core 无 DOM 实例化、帧缓冲尺寸、手柄移位读取）
- `scripts/fetch-nestest.mjs`：按固定 commit 拉取 nestest ROM 与参考日志
- GitHub Actions CI：类型检查 + 测试 + 构建
- `Cartridge`：完整 iNES 解析（PRG/CHR 尺寸、mapper 号、镜像方式、battery、trainer、CHR RAM、NES 2.0 的 mapper 高位），并对残缺/非法 ROM 给出明确报错
- `Mapper` 抽象与 NROM（Mapper 000）实现：16KB/32KB PRG 窗口、CHR 读写
- `Bus`：CPU 内存映射（2KB RAM 四次镜像、PPU/APU/手柄寄存器、PRG RAM、PRG ROM 窗口）
- 卡带/总线单元测试（19 条，合计 22 条）
- CPU 完整实现：151 条官方操作码、全部寻址模式、精确周期（跨页/分支/`JMP ($xxFF)` 缺陷）、NMI/IRQ/BRK
- PPU 渲染管线：`$2000-$2007` 寄存器、VRAM 地址锁存、loopy 滚动、背景逐行渲染、VBlank/NMI、OAM DMA
- `Palette.ts`：64 色 2C02 调色板，小端 RGBA 打包，可直接写入 `ImageData`
- 端到端测试：手写 6502 程序写 PPU 寄存器并把画面渲染到帧缓冲
- 手柄移位读取测试、CPU 指令级单元测试
- nestest 指令级比对测试：全量 8991 条（含非法操作码段），缺少 ROM 时整组 skip，并锁定日志长度
- `Screen` 支持 `ImageData` 全帧提交；`Player` 改为时间累加器固定步长
- 非法/未定义操作码：NOP 变体、LAX、SAX、DCP、ISB、SLO、RLA、SRE、RRA 与 SBC 别名 `$EB`，含精确周期
- 中断语义单元测试：复位、BRK、NMI、IRQ（I 标志屏蔽）、RTI 往返
- 非法操作码单元测试：行为与周期，另含未实现操作码的兜底路径
- 精灵渲染：OAM 扫描、每扫描线 8 个上限与溢出标志、背景/精灵优先级、水平/垂直翻转、8×8 与 8×16 模式、精灵调色板与颜色 0 透明、左侧 8 像素裁剪
- sprite 0 hit（PPUSTATUS 位 6）：不透明精灵压在不透明背景上时置位，最右列 `x=255` 不触发
- 精灵/溢出/命中单元测试、名称表镜像测试（水平/垂直/四屏）、OAM DMA 端到端测试
- APU：脉冲×2（4 种占空比、包络、扫频、长度计数器）、三角（32 步序列 + 线性计数器）、噪声（15 位 LFSR + 短模式）
- APU：帧序列器（4 步 / 5 步）、帧 IRQ、`$4000-$4017` 寄存器与 `$4015` 状态
- APU 采样输出：按 CPU 周期生成、pulse/TND 混音公式、16K 采样环形缓冲与 `drainSamples()`
- 浏览器音频：AudioWorklet 环形缓冲播放，采样率对齐 `AudioContext`，无需重采样；界面带声音开关
- APU 测试 14 条 + 音高端到端验证（合成 ROM 编程 440Hz，从采样实测 440.4Hz）
- Mapper 002（UxROM）：低 16 KB 可切、高 16 KB 固定末块、8 KB CHR RAM
- Mapper 003（CNROM）：PRG 固定、CHR 按 8 KB 切换
- Mapper 目录拆分：基类 `mapper/Mapper.ts` + 工厂 `mapper/factory.ts` + 每个 mapper 一个文件
- Mapper 001（MMC1）：5 位串行口、PRG 模式 0-3、CHR 4/8 KB 模式、控制寄存器驱动镜像方式
- Mapper 004（MMC3）：8 个 bank 寄存器、PRG 模式 0/1、CHR 模式 0/1（1 KB / 2 KB 窗口）、扫描线 IRQ（latch / 使能 / 应答）
- Mapper 单元测试 28 条（造多块合成 ROM，逐字节验证 bank 切换与 IRQ）
- MMC3 IRQ 端到端测试：程序计数 IRQ 次数，验证 PPU → Mapper → CPU 整条链路
- 电池存档：`NES.getBatteryData()` / `setBatteryData()` 导出与恢复 PRG RAM 快照
- Web 端存档持久化：按 ROM 名 + 大小存进 localStorage，每 2 秒与页面隐藏时写回
- `COMPATIBILITY.md`：支持的 Mapper 矩阵、已知差异与自测清单
- GitHub Pages 自动部署：`.github/workflows/deploy.yml`（push main 触发，构建 → 上传 → 部署）
- `vite build --mode pages`：资源路径带上 `/game-emulator-nes-js/` 前缀，本地开发仍用根路径
- CPU 补全未定义操作码：KIL/JAM、ANC、ALR、ARR、AXS、ANE、LAS、SHA/SHX/SHY/TAS，
  含跨页周期与 KIL 锁死语义；剩余未定义地址继续按 2 周期 NOP 兜底
- PPU 改为逐 dot 合成：背景在每个可见点即时取样，扫描线中途写 PPUMASK / PPUCTRL /
  PPUSCROLL 立即影响后续像素；精灵在上一行 dot 65-256 逐个评估，dot 257 提交
- APU 接通 DMC：从 CPU 总线取指、7 位增量输出、loop、采样结束 IRQ 与 `$4011` 直接电平
- APU 输出级新增 37Hz 高通 + 14kHz 低通一阶模拟滤波，系数随采样率重算
- 核心完整状态快照：`NES.saveState()` / `loadState()` 覆盖 CPU / PPU / APU /
  Mapper / PRG RAM / CHR RAM / 镜像方式 / 手柄，带版本号与尺寸校验
- Web 暂停 / 继续、1×/2×/4× 快进、即时存档 SAVE ST / LOAD ST，
  存档按 ROM 名 + 大小写入 localStorage，与电池存档分开命名空间
- Web 画面左下角性能面板：实时 FPS、每帧模拟耗时、当前倍速，暂停显示 PAUSED
- Web 移动端触屏手柄：Pointer Events 多指、D-pad + A/B/Select/Start，仅触屏设备显示
- 测试增至 183 条：未定义操作码 11、DMC 6、滤波 4、状态快照 5、
  子扫描线 4、Web 控制/存档/HUD/触屏 12 等

### 变更

- Web 界面重做成 8-BIT 主机外壳：电视外壳（CRT 扫描线、暗角、弧面）、
  主机面板（卡带槽、POWER / RESET / SOUND 按键、卡带标签贴纸、电源指示灯）
- 状态机：待机（INSERT CARTRIDGE）→ 插卡运行 → 关机（NO SIGNAL）→ 复位；
  POWER 关机再开保留游戏进度，RESET 软复位但保留 SRAM
- 外壳标记移到 `index.html`，`main.ts` 只负责接线与状态同步
- `Screen` 把 canvas 插到容器最前面（扫描线覆层要压在画面之上），并新增 `clear()`
- 布局随视口高度自适应，矮窗口自动收起次要文字，尽量避免出滚动条
- 开发/预览服务器端口固定为 `8420`（避开默认的 5173），README 同步标注
- 界面改用红白机经典配色：米白机身 + 深红面板与按键 + 金色丝印；
  屏幕待机文字改为暖色荧光，标题统一为「NES Emulator」
- 新增站点图标 `favicon.svg`（红白机卡带造型）与 180×180 的 `apple-touch-icon.png`，
  替换掉默认的 Vite 图标
- 支持 FC / NES 双主题切换：颜色全部抽成 CSS 变量，电视铭牌右侧的开关即时换肤，
  选择存在 localStorage；`theme-color` 随后者同步，避免手机状态栏颜色跳变

### 修复

- 画布改成随窗口自适应（宽度取容器宽度与 72vh 的较小值）：此前固定 768×720，
  小窗口下会把文件选择框和状态文字挤出可视区，用户只看到一块黑屏
- 加载 ROM 后先启动画面、再异步接音频：此前 `await startAudio()` 排在 `player.start()` 之前，
  浏览器在缺少用户手势时 `AudioContext.resume()` 会一直挂着，导致游戏永远不开始
- 测试纳入 `apps/*/test`（vitest include 扩展），新增电池存档 4 条 + 持久化 7 条

### Changed 变更

- 精简 `README.md`，指向路线图与更新日志
- 目录迁移：`src/nes/*` → `packages/nes/src`，`Screen` / `main.ts` / `style.css` / `index.html` / `public` → `apps/web`
- core 去除全部 DOM 依赖：`Screen`、`requestAnimationFrame`、键盘监听、`AudioContext` 移出；core 的 tsconfig 不再包含 DOM lib，越界由编译期拦下
- `Controller` 移除 `mapKeyboard()`，键盘映射改由 `apps/web/src/input.ts` 承担
- 宿主新增 `Player`（帧循环）与 `input`（键盘绑定）模块
- 从 `.gitignore` 移除 `pnpm-lock.yaml`，改为提交锁文件
- CPU 改为经 `Bus` 访问内存，移除自带的 64KB `memory` 与 `loadROM()`
- `Controller` 新增 `writeStrobe()`；`PPU` / `APU` 增加寄存器入口占位，供总线分发
- `CPU.execute()` 替换为 `step()`：执行一条指令并返回消耗周期，供 `NES.runFrame` 驱动
- `PPU` 改为按点（dot）推进：262 扫描线 × 341 点，与 CPU 保持 1:3
- 可见扫描线的合成改为「背景 + 精灵」两步：先算背景并记录 `bgOpaque` 位图，再按 OAM 倒序叠精灵，用于优先级与 sprite 0 hit 判定
- 预渲染扫描线清 `$E0`（VBlank / sprite 0 hit / 精灵溢出）
- `Player` 每帧把 APU 采样交给音频链路；没有音频设备时也照常取走，避免缓冲堆满
- AudioWorklet 源码改用 `?raw` + Blob URL 加载（Vite 不会打包 `new URL("./x.ts", import.meta.url)` 指向的文件）
- Mapper 工厂从基类里拆出来：基类再 import 子类会造成 ESM 循环依赖（运行时 TDZ 报错）
- `Cartridge.mirroring` 改为可写，为 MMC1 / MMC3 的运行时镜像切换做准备
- `Mapper` 新增 `irqPending` 与 `tickScanline()` 钩子；`NES` 每步检查 Mapper 的 IRQ 并转发给 CPU
- `PPU` 每渲染完一条可见扫描线调用 `mapper.tickScanline()`，供 MMC3 推进 IRQ 计数器
- `Controller.read()` 移除 `% 8` 回卷，按硬件在 8 位后恒返回 1
- `bindKeyboard()` 改为「控制器数组 + 映射表数组」，默认同时接 1P/2P
- `apps/web` 启动后不再只画一帧：加载 ROM 后自动进入帧循环

### Fixed 修复

- 修复 `tsc` 报出的 6 处未使用变量/参数，`pnpm build` 恢复可用
- 修复立即数寻址把操作数的值当成地址、导致 LDA/ADC/CMP 等读错内存的问题
- 修复渲染关闭时 PPU 仍更新滚动寄存器 `v`、踩坏 CPU 连续 VRAM 写入的问题（nestest 菜单错位的根因）
- 修复背景渲染每个点循环 240 条扫描线、单帧约 2100 万次迭代的性能问题
- 测试夹具 `test/helpers/cpu.ts` 抽出共享的 CPU 构建函数，供指令与被禁操作码测试复用
- 修复 RESET / 换卡时只复位 CPU 与 APU、PPU 寄存器残留的问题：`loadROM()` 现在统一调用 `ppu.reset()`
- 修复 Web 暂停后恢复时把暂停时长补成一大串帧的问题：恢复时重置时间累加器

## [0.0.0] - 2025-03-25

### Added 新增

- 初始化 Vite + TypeScript 项目结构与基础配置（`package.json`、`tsconfig.json`、`index.html`、`src/main.ts`）
- 添加 Apache-2.0 许可证

[Unreleased]: https://github.com/gausszhou/game-emulator-nes-js/compare/v0.0.0...HEAD
[0.0.0]: https://github.com/gausszhou/game-emulator-nes-js/releases/tag/v0.0.0
