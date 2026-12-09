/**
 * 标准 NES 控制器：$4016/$4017 的移位读取。
 *
 * 键盘监听属于宿主应用（apps/web）的职责，本类只维护硬件状态机。
 */
export class Controller {
  /** 按键位掩码，位序见 `buttons`。 */
  state = 0;
  strobe = false;
  index = 0;

  // 标准NES控制器按钮映射（位序 = 硬件移位顺序）
  buttons = {
    A: 0,
    B: 1,
    SELECT: 2,
    START: 3,
    UP: 4,
    DOWN: 5,
    LEFT: 6,
    RIGHT: 7,
  };

  /** 写 $4016：strobe 拉高时复位移位序号，并持续输出 A 键状态。 */
  writeStrobe(value: number) {
    this.strobe = (value & 1) === 1;
    if (this.strobe) this.index = 0;
  }

  /**
   * 从 $4016/$4017 读一位。
   *
   * strobe 高电平期间恒定返回 A；松开后按 A→B→Select→Start→Up→Down→Left→Right
   * 逐位移出，第 8 位之后硬件恒返回 1（不会回卷）。
   */
  read(): number {
    if (this.strobe) {
      return this.state & 1;
    }

    if (this.index >= 8) {
      return 1;
    }

    const value = (this.state >> this.index) & 1;
    this.index++;
    return value;
  }
}
