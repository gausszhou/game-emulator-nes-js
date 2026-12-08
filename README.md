# game-emulator-nes-js

用 TypeScript + Vite 从零手写的 NES（红白机 / Famicom）模拟器。

> 当前处于**骨架阶段**：硬件模块与架构已搭好，核心逻辑正在逐步填充。
> 进度见 [ROADMAP.md](./ROADMAP.md)，变更见 [CHANGELOG.md](./CHANGELOG.md)。

## 快速开始

```bash
npm install
npm run dev      # 开发模式
npm run build    # 类型检查 + 构建
npm run preview  # 预览构建产物
```

## 目录结构

```
src/
├── main.ts              # 应用入口
└── nes/
    ├── NES.ts           # 顶层编排：驱动 CPU/PPU/APU
    ├── device/          # 卡带、Mapper、手柄、屏幕
    └── processor/       # CPU、PPU、APU
docs/                    # 硬件规格与术语表
```

## 文档

- [路线图 ROADMAP](./ROADMAP.md)
- [更新日志 CHANGELOG](./CHANGELOG.md)
- [硬件规格 Hardware](./docs/Hardware.md)
- [术语表 Glossary](./docs/Glossary.md)

## 参考

- <https://www.nesdev.org/6502.txt>
- <https://github.com/skilldrick/easy6502>
- <https://github.com/takahirox/nes-js>
- <https://github.com/bfirsh/jsnes>

## License

[Apache-2.0](./LICENSE)
