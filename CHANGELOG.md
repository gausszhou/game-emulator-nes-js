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

### Changed 变更

- 精简 `README.md`，指向路线图与更新日志
- 目录迁移：`src/nes/*` → `packages/nes/src`，`Screen` / `main.ts` / `style.css` / `index.html` / `public` → `apps/web`
- core 去除全部 DOM 依赖：`Screen`、`requestAnimationFrame`、键盘监听、`AudioContext` 移出；core 的 tsconfig 不再包含 DOM lib，越界由编译期拦下
- `Controller` 移除 `mapKeyboard()`，键盘映射改由 `apps/web/src/input.ts` 承担
- 宿主新增 `Player`（帧循环）与 `input`（键盘绑定）模块
- 从 `.gitignore` 移除 `pnpm-lock.yaml`，改为提交锁文件
- CPU 改为经 `Bus` 访问内存，移除自带的 64KB `memory` 与 `loadROM()`
- `Controller` 新增 `writeStrobe()`；`PPU` / `APU` 增加寄存器入口占位，供总线分发

### Fixed 修复

- 修复 `tsc` 报出的 6 处未使用变量/参数，`pnpm build` 恢复可用

## [0.0.0] - 2025-03-25

### Added 新增

- 初始化 Vite + TypeScript 项目结构与基础配置（`package.json`、`tsconfig.json`、`index.html`、`src/main.ts`）
- 添加 Apache-2.0 许可证

[Unreleased]: https://github.com/gausszhou/game-emulator-nes-js/compare/v0.0.0...HEAD
[0.0.0]: https://github.com/gausszhou/game-emulator-nes-js/releases/tag/v0.0.0
