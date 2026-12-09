import type { Cartridge } from "../device/Cartridge";
import { CNROM } from "./CNROM";
import type { Mapper } from "./Mapper";
import { NRom } from "./NROM";
import { UxROM } from "./UxROM";

/** 按 iNES 头部里的 mapper 编号创建对应的 Mapper。 */
export function createMapper(cartridge: Cartridge): Mapper {
  switch (cartridge.mapperId) {
    case 0:
      return new NRom(cartridge);
    case 2:
      return new UxROM(cartridge);
    case 3:
      return new CNROM(cartridge);
    default:
      throw new Error(
        `暂不支持的 Mapper：${cartridge.mapperId}（当前支持 0 / NROM、2 / UxROM、3 / CNROM）`,
      );
  }
}
