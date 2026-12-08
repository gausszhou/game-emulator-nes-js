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

  // 先画一帧占位画面；ROM 加载与 start() 在 M1 接入。
  player.draw();
}
