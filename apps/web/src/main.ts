import "./style.css";
import { NES } from "@gausszhou/nes";
import { bindKeyboard } from "./input";
import { Player } from "./player";
import { Screen } from "./screen";

const $app = document.getElementById("app");

if ($app) {
  const nes = new NES();
  const screen = new Screen($app);
  const player = new Player(nes, screen);

  bindKeyboard(nes.controllers);

  const status = document.createElement("p");
  status.className = "status";
  status.textContent = "选择一个 .nes ROM，或把文件拖进窗口";

  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = ".nes";
  picker.className = "picker";

  $app.append(picker, status);

  const load = async (file: File) => {
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      nes.loadROM(data);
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
