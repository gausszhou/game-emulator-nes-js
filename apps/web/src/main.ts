import "./style.css";
import { NES } from "@gausszhou/nes";
import { Audio } from "./audio";
import { loadBattery, saveBattery } from "./save-store";
import { bindKeyboard } from "./input";
import { Player } from "./player";
import { Screen } from "./screen";

const $app = document.getElementById("app");

if ($app) {
  const nes = new NES();
  const screen = new Screen($app);
  const audio = new Audio();
  const player = new Player(nes, screen, audio);

  bindKeyboard(nes.controllers);

  const status = document.createElement("p");
  status.className = "status";
  status.textContent = "选择一个 .nes ROM，或把文件拖进窗口";

  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = ".nes";
  picker.className = "picker";

  const soundLabel = document.createElement("label");
  soundLabel.className = "sound";
  const soundToggle = document.createElement("input");
  soundToggle.type = "checkbox";
  soundToggle.checked = true;
  soundToggle.addEventListener("change", () => {
    audio.muted = !soundToggle.checked;
  });
  soundLabel.append(soundToggle, document.createTextNode(" 声音"));

  $app.append(picker, soundLabel, status);

  /**
   * 启动音频链路。浏览器要求音频在用户手势里启动，
   * 因此这里既在加载 ROM 时调用，也挂在首次点击/按键上兜底。
   */
  const startAudio = async () => {
    const rate = await audio.start();
    if (rate !== null) nes.apu.sampleRate = rate;
  };

  window.addEventListener("pointerdown", () => void startAudio(), { once: true });
  window.addEventListener("keydown", () => void startAudio(), { once: true });

  /** 当前 ROM 的存档标识；带电池的卡带按它定期写回 localStorage。 */
  let saveTarget: { name: string; size: number } | null = null;
  let saveTimer = 0;

  const persistBattery = () => {
    if (!saveTarget) return;
    const data = nes.getBatteryData();
    if (data) saveBattery(localStorage, saveTarget.name, saveTarget.size, data);
  };

  const load = async (file: File) => {
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      nes.loadROM(data);

      saveTarget = { name: file.name, size: data.byteLength };
      const battery = loadBattery(localStorage, file.name, data.byteLength);
      if (battery) nes.setBatteryData(battery);

      window.clearInterval(saveTimer);
      if (nes.getBatteryData()) {
        saveTimer = window.setInterval(persistBattery, 2000);
      }

      status.textContent = `${file.name} · ${(data.byteLength / 1024).toFixed(1)} KB`;
      status.classList.remove("error");

      // 先把画面跑起来：浏览器在没有用户手势时会让 AudioContext.resume() 一直挂着，
      // 若在这里 await，游戏就永远启动不了。音频追上来之后再把采样率对齐。
      player.start();
      void startAudio();
    } catch (error) {
      status.textContent = `无法加载：${error instanceof Error ? error.message : String(error)}`;
      status.classList.add("error");
    }
  };

  picker.addEventListener("change", () => {
    const file = picker.files?.[0];
    if (file) void load(file);
  });

  window.addEventListener("pagehide", persistBattery);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") persistBattery();
  });

  window.addEventListener("dragover", (event) => event.preventDefault());
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (file) void load(file);
  });
}
