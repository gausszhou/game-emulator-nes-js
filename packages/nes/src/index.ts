/**
 * `@gausszhou/nes` 的公共出口。
 *
 * 只导出宿主应用需要的类型；内部实现细节不对外暴露。
 * 本包不依赖任何 DOM API，可在 Node 中直接使用。
 */
export { NES, SAVE_STATE_VERSION } from "./NES";
export type { NESState, CartridgeState, ControllerState } from "./NES";
export { Bus } from "./Bus";
export { Cartridge, Mirroring } from "./device/Cartridge";
export { Controller } from "./device/Controller";
export { Mapper } from "./mapper/Mapper";
export { createMapper } from "./mapper/factory";
export { CPU } from "./processor/CPU";
export { PPU } from "./processor/PPU";
export { APU } from "./processor/APU";
