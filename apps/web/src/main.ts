import "./style.css";
import { NES } from "@gausszhou/nes";
import { Audio } from "./audio";
import { bindKeyboard } from "./input";
import { Player } from "./player";
import { Screen } from "./screen";
import { loadBattery, saveBattery } from "./save-store";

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
const soundInput = requireElement<HTMLInputElement>("[data-sound]");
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

function setStatus(text: string, isError = false) {
  statusLine.textContent = text;
  statusLine.classList.toggle("error", isError);
}

function persistBattery() {
  if (!cartridge) return;
  const data = nes.getBatteryData();
  if (data) saveBattery(localStorage, cartridge.name, cartridge.bytes.byteLength, data);
}

/** 根据「有没有卡带 / 有没有开机」同步整块界面。 */
function syncUi() {
  led.classList.toggle("is-on", powered);
  resetButton.disabled = cartridge === null;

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

powerButton.addEventListener("click", () => {
  if (powered) powerOff();
  else powerOn();
});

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
