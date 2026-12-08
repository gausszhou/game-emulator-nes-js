# Changelog 更新日志

本项目所有重要变更都记录在此文件。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased] 未发布

### Added 新增

- `NES` 顶层编排类：以每帧约 29,780 CPU 周期驱动 CPU/PPU/APU 同步运行
- CPU 基础骨架：6502 寄存器、64KB 内存、56 条指令名称表、`loadROM` 与基本读写
- PPU 基础骨架：VRAM、64 色调色板、双图案表、256×240 帧缓冲与扫描线渲染接口
- APU 基础骨架：5 个声道（脉冲×2、三角、噪声、DMC）与 Web Audio 播放流程
- 卡带 `Cartridge` 与 `Mapper` 工厂，预留 NROM/MMC1/UxROM/CNROM/MMC3 分支
- `Controller` 手柄状态模型与键盘键位映射定义
- `Screen` 基于 Canvas 的 256×240 屏幕，2 倍像素放大
- 硬件规格文档 `docs/Hardware.md` 与术语表 `docs/Glossary.md`
- 路线图 `ROADMAP.md` 与更新日志 `CHANGELOG.md`

### Changed 变更

- 精简 `README.md`，指向路线图与更新日志

## [0.0.0] - 2025-03-25

### Added 新增

- 初始化 Vite + TypeScript 项目结构与基础配置（`package.json`、`tsconfig.json`、`index.html`、`src/main.ts`）
- 添加 Apache-2.0 许可证

[Unreleased]: https://github.com/gausszhou/game-emulator-nes-js/compare/v0.0.0...HEAD
[0.0.0]: https://github.com/gausszhou/game-emulator-nes-js/releases/tag/v0.0.0
