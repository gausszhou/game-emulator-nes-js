import "./style.css";
import { NES, type NESState } from "@gausszhou/nes";
import { Audio } from "./audio";
import { formatHud } from "./hud";
import { bindKeyboard, bindTouch } from "./input";
import { Player } from "./player";
import { Screen } from "./screen";
import { loadBattery, saveBattery } from "./save-store";
import {
  hasState,
  loadState as loadSavedState,
  saveState as saveSavedState,
} from "./state-store";

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`缺少元素：${selector}`);
  return element;
}

const nes = new NES();
const audio = new Audio();
const screen = new Screen(requireElement(".tv__screen"));
const player = new Player(nes, screen, audio);

bindKeyboard(nes.controllers);

const led = requireElement("[data-led]");
const idle = requireElement<HTMLElement>("[data-idle]");
const idleTitle = requireElement("[data-idle-title]");
const idleHint = requireElement("[data-idle-hint]");
const slot = requireElement("[data-slot]");
const powerButton = requireElement<HTMLButtonElement>("[data-power]");
const resetButton = requireElement<HTMLButtonElement>("[data-reset]");
const pauseButton = requireElement<HTMLButtonElement>("[data-pause]");
const ffButton = requireElement<HTMLButtonElement>("[data-ff]");
const saveButton = requireElement<HTMLButtonElement>("[data-save]");
const loadButton = requireElement<HTMLButtonElement>("[data-load]");
const soundInput = requireElement<HTMLInputElement>("[data-sound]");
const touch = requireElement<HTMLElement>("[data-touch]");
bindTouch(nes.controllers, touch);
const hud = requireElement<HTMLElement>("[data-hud]");
const hudFps = requireElement("[data-hud-fps]");
const hudFrame = requireElement("[data-hud-frame]");
const hudSpeed = requireElement("[data-hud-speed]");
const labelName = requireElement<HTMLElement>("[data-label-name]");
const statusLine = requireElement("[data-status]");
const picker = requireElement<HTMLInputElement>("#picker");

/* ---------- 机种主题：FC 红白机 / NES 灰机 ---------- */

type Theme = "fc" | "nes";

const THEME_KEY = "nes-theme";
const THEME_COLORS: Record<Theme, string> = { fc: "#1d1713", nes: "#19191c" };
const themeButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-theme-btn]")];
const themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;

  for (const button of themeButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.themeBtn === theme));
  }

  // 手机浏览器的状态栏颜色跟着主题走
  themeColorMeta?.setAttribute("content", THEME_COLORS[theme]);

  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // 隐私模式写不了，忽略即可
  }
}

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "fc" || saved === "nes") return saved;
  } catch {
    // 同上
  }
  return "fc";
}

interface Cartridge {
  name: string;
  bytes: Uint8Array;
}

let cartridge: Cartridge | null = null;
let powered = false;
let saveTimer = 0;
let statusTimer = 0;
let stateReady = false;

function setStatus(text: string, isError = false) {
  window.clearTimeout(statusTimer);
  statusLine.textContent = text;
  statusLine.classList.toggle("error", isError);
}

/** 临时提示，过一会儿回到常规状态行。 */
function flashStatus(text: string, isError = false, duration = 1800) {
  setStatus(text, isError);
  statusTimer = window.setTimeout(syncUi, duration);
}

function persistBattery() {
  if (!cartridge) return;
  const data = nes.getBatteryData();
  if (data) saveBattery(localStorage, cartridge.name, cartridge.bytes.byteLength, data);
}

/** 把 Player 的运行指标写进画面左下角的小面板。 */
function updateHud() {
  hud.hidden = !powered;
  if (!powered) return;

  const text = formatHud(player.stats);
  hudFps.textContent = text.fps;
  hudFrame.textContent = text.frame;
  hudSpeed.textContent = text.speed;
}

/** 根据「有没有卡带 / 有没有开机」同步整块界面。 */
function syncUi() {
  led.classList.toggle("is-on", powered);
  resetButton.disabled = cartridge === null;
  pauseButton.disabled = !powered;
  ffButton.disabled = !powered;
  saveButton.disabled = !powered;
  loadButton.disabled = !powered || !stateReady;
  touch.hidden = !powered;

  pauseButton.textContent = player.isPaused ? "RESUME" : "PAUSE";
  pauseButton.setAttribute("aria-pressed", String(player.isPaused));
  ffButton.textContent = `FF ${player.currentSpeed}×`;

  idle.hidden = powered;
  if (!powered) {
    idleTitle.textContent = cartridge ? "NO SIGNAL" : "INSERT CARTRIDGE";
    idleHint.textContent = cartridge ? "按 POWER 开机" : "拖入 .nes 文件，或点击下方卡带槽";
  }

  labelName.textContent = cartridge ? cartridge.name : "NO CARTRIDGE";
  labelName.title = cartridge?.name ?? "";

  if (!cartridge) {
    setStatus("等待插入卡带");
  } else if (!powered) {
    setStatus("已关机 · 按 POWER 开机");
  } else {
    setStatus(`${cartridge.name} · ${(cartridge.bytes.byteLength / 1024).toFixed(1)} KB`);
  }

  updateHud();
}

/** 装载卡带：复位模拟器并（可选）恢复电池存档。 */
function boot(bytes: Uint8Array, battery: Uint8Array | null) {
  nes.loadROM(bytes);
  if (battery) nes.setBatteryData(battery);

  window.clearInterval(saveTimer);
  if (nes.getBatteryData()) {
    saveTimer = window.setInterval(persistBattery, 2000);
  }
}

function powerOn() {
  if (!cartridge) {
    setStatus("还没插卡带，先放入一个 .nes 文件", true);
    return;
  }

  player.start();
  powered = true;
  syncUi();
  void startAudio();
}

function powerOff() {
  player.stop();
  screen.clear();
  powered = false;
  syncUi();
}

async function insert(file: File) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    cartridge = { name: file.name, bytes };
    stateReady = hasState(localStorage, file.name, bytes.byteLength);

    const battery = loadBattery(localStorage, file.name, bytes.byteLength);
    boot(bytes, battery);
    powerOn();
  } catch (error) {
    setStatus(`无法加载：${error instanceof Error ? error.message : String(error)}`, true);
  }
}

/** 音频在用户手势里才能真正启动，启动成功后把 APU 采样率对齐。 */
async function startAudio() {
  const rate = await audio.start();
  if (rate !== null) nes.apu.sampleRate = rate;
}

/** 把当前模拟器快照写进 localStorage。 */
function persistState() {
  if (!cartridge || !powered) return;

  try {
    const saved = saveSavedState(
      localStorage,
      cartridge.name,
      cartridge.bytes.byteLength,
      nes.saveState(),
    );
    stateReady = saved;
    syncUi();
    flashStatus(
      saved ? "已保存即时存档" : "保存失败：浏览器存储空间不足",
      !saved,
    );
  } catch (error) {
    flashStatus(`保存失败：${error instanceof Error ? error.message : String(error)}`, true);
  }
}

/** 从 localStorage 读取即时存档并恢复。 */
function restoreState() {
  if (!cartridge || !powered) return;

  const saved = loadSavedState<NESState>(
    localStorage,
    cartridge.name,
    cartridge.bytes.byteLength,
  );

  if (!saved) {
    stateReady = false;
    syncUi();
    flashStatus("没有可读取的即时存档", true);
    return;
  }

  try {
    nes.loadState(saved);
    player.refresh(); // 帧缓冲不在存档里，补画一帧
    flashStatus("已读取即时存档");
  } catch (error) {
    flashStatus(`读取失败：${error instanceof Error ? error.message : String(error)}`, true);
  }
}

powerButton.addEventListener("click", () => {
  if (powered) powerOff();
  else powerOn();
});

pauseButton.addEventListener("click", () => {
  if (!powered) return;
  const paused = player.togglePause();
  syncUi();
  flashStatus(paused ? "已暂停 · 按 RESUME 继续" : "继续运行");
});

ffButton.addEventListener("click", () => {
  if (!powered) return;
  const speed = player.cycleSpeed();
  syncUi();
  flashStatus(`快进 ${speed}×`);
});

saveButton.addEventListener("click", persistState);
loadButton.addEventListener("click", restoreState);

resetButton.addEventListener("click", () => {
  if (!cartridge) return;

  const battery = nes.getBatteryData(); // 软复位保留 SRAM 内容
  player.stop();
  boot(cartridge.bytes, battery);
  powerOn();
});

soundInput.addEventListener("change", () => {
  audio.muted = !soundInput.checked;
});

for (const button of themeButtons) {
  button.addEventListener("click", () => {
    applyTheme(button.dataset.themeBtn === "nes" ? "nes" : "fc");
  });
}

picker.addEventListener("change", () => {
  const file = picker.files?.[0];
  if (file) void insert(file);
});

// 拖放：整个窗口都能接，但高亮只给卡带槽
window.addEventListener("dragover", (event) => {
  event.preventDefault();
  slot.classList.add("is-dragover");
});

window.addEventListener("dragleave", (event) => {
  if (event.relatedTarget === null) slot.classList.remove("is-dragover");
});

window.addEventListener("drop", (event) => {
  event.preventDefault();
  slot.classList.remove("is-dragover");

  const file = event.dataTransfer?.files[0];
  if (file) void insert(file);
});

window.addEventListener("pointerdown", () => void startAudio(), { once: true });
window.addEventListener("keydown", () => void startAudio(), { once: true });
window.addEventListener("pagehide", persistBattery);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") persistBattery();
});

applyTheme(initialTheme());
syncUi();
window.setInterval(updateHud, 250);
