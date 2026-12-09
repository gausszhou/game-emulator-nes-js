import "./style.css";
import { NES } from "@gausszhou/nes";
import { Audio } from "./audio";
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

  const load = async (file: File) => {
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      nes.loadROM(data);
      await startAudio();
      status.textContent = `${file.name} · ${(data.byteLength / 1024).toFixed(1)} KB`;
      status.classList.remove("error");
      player.start();
    } catch (error) {
      status.textContent = `无法加载：${error instanceof Error ? error.message : String(error)}`;
      status.classList.add("error");
    }
  };

  picker.addEventListener("change", () => {
    const file = picker.files?.[0];
    if (file) void load(file);
  });

  window.addEventListener("dragover", (event) => event.preventDefault());
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (file) void load(file);
  });
}
