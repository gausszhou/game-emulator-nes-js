# NES Emulator (TypeScript)

用 TypeScript + Vite 从零手写的 NES（红白机 / Famicom）模拟器，组织为 pnpm workspace。

**在线试用**：<https://gausszhou.github.io/game-emulator-nes-js/>
拖入自己的 `.nes` ROM 即可玩（本仓库不附带任何 ROM）。

支持 FC（红白机）与 NES（灰机）两套配色：电视铭牌右侧的 `FC / NES` 开关即时切换，选择记在 localStorage 里。

| FC · 红白机 | NES · 灰机 |
| --- | --- |
| ![FC 主题](docs/screenshot-running.png) | ![NES 主题](docs/screenshot-nes.png) |

> 当前进度：M0–M6 全部完成——CPU 全指令与未定义操作码（nestest 全量 8991 条逐行一致）、
> 逐 dot 精灵/背景渲染、APU 五声道（含 DMC 与模拟滤波）、Mapper 0/1/2/3/4、
> 电池存档与即时存档、暂停/快进、性能面板、触屏手柄。
> 进度见 [ROADMAP.md](./ROADMAP.md)，兼容性见 [COMPATIBILITY.md](./COMPATIBILITY.md)，
> 变更见 [CHANGELOG.md](./CHANGELOG.md)。

## 包结构

| 包 | 路径 | 职责 |
|---|---|---|
| `@gausszhou/nes` | `packages/nes` | 模拟器核心：CPU / PPU / APU / 卡带与 Mapper。**零 DOM 依赖**，可在 Node 中直接实例化 |
| `@gausszhou/nes-web` | `apps/web` | 浏览器宿主：Canvas 渲染、键盘输入、帧循环 |

依赖方向只能是 `apps/web → packages/nes`。core 的 tsconfig **不包含 DOM lib**，所以 `document` / `window` / `AudioContext` 一旦出现在 `packages/nes` 里，`pnpm typecheck` 会直接报错——这条边界由编译器保证，不靠约定。

## 快速开始

```bash
pnpm install

pnpm dev         # 开发服务器（apps/web）→ http://localhost:8420
pnpm typecheck   # 两个包的类型检查
pnpm test        # 单元测试（Vitest）
pnpm build       # core 类型产物 + web 静态站点
pnpm preview     # 预览 web 构建产物（端口同为 8420）
```

键盘：1P 方向键 + `Z`/`X`，`Enter` START、右 `Shift` SELECT；2P `WASD` + `J`/`K`。
触屏设备会自动出现屏幕下方的手柄。主机面板上的 `PAUSE` / `FF` 切换暂停与 1×/2×/4× 快进，
`SAVE ST` / `LOAD ST` 按 ROM 名 + 大小保存/恢复即时存档（localStorage），
画面左下角显示 FPS、每帧耗时与倍速。

CPU 一致性测试需要 nestest ROM 与参考日志（不进仓库）：

```bash
pnpm fetch:nestest   # 下载到 .tmp/nestest（已 gitignore，pin 到固定 commit）
```

## 目录结构

```
apps/web/                # @gausszhou/nes-web —— 浏览器宿主
├── index.html
├── public/
└── src/
    ├── main.ts          # 入口：装配 NES + Screen + Player
    ├── player.ts        # 帧循环、暂停/快进、运行指标
    ├── screen.ts        # Canvas 渲染
    ├── input.ts         # 键盘 / 触屏 → 手柄
    ├── audio.ts         # AudioWorklet 输出
    ├── save-store.ts    # 电池存档持久化
    ├── state-store.ts   # 即时存档持久化
    ├── hud.ts           # 性能面板文字
    └── style.css

packages/nes/            # @gausszhou/nes —— 无头模拟器核心
├── src/
│   ├── index.ts         # 公共出口
│   ├── NES.ts           # 顶层编排：驱动 CPU/PPU/APU
│   ├── device/          # 卡带、Mapper、手柄
│   └── processor/       # CPU、PPU、APU
└── test/                # 单元测试

docs/                    # 硬件规格与术语表（跨包共享）
scripts/                 # 仓库级脚本
```

## 发布形态

两个包目前都是 `private: true`，不发布。`packages/nes` 已按可发布形态准备：

- 开发期 `exports` 直接指向 `src/index.ts`，宿主无需构建即可消费源码；
- `publishConfig` 在发布时把入口切到 `dist`（`pnpm --filter @gausszhou/nes build` 产出 `.d.ts`）。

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
