import { defineConfig } from "vite";

/**
 * GitHub Pages 的站点地址是 `https://<user>.github.io/<repo>/`，
 * 资源必须带上仓库前缀；本地开发仍然走根路径。
 *
 * 用 `vite build --mode pages` 触发（见 package.json 的 `build:pages`）。
 */
const PAGES_BASE = "/game-emulator-nes-js/";

/** 开发服务器端口；8420 避开常见的 3000 / 5173 / 8080。 */
const DEV_PORT = 8420;

export default defineConfig(({ mode }) => ({
  base: mode === "pages" ? PAGES_BASE : "/",
  server: {
    port: DEV_PORT,
  },
  preview: {
    port: DEV_PORT,
  },
  build: {
    // 单页应用但不需要 history 路由，保持默认即可
    outDir: "dist",
  },
}));
