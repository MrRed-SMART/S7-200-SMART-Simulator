/* S7-200 SMART 仿真 · 硬件目录与地址分配
 * 依据：西门子《S7-200 SMART 系统手册》V2.7 表 1-2/1-3、表 4-18；用户提供的 S7-200SMART 图块库。
 * 地址规则：本体 I0.0/Q0.0 起；SB 用 I7.0/Q7.0、AIW12/AQW12；
 *           EM 槽 n（0~5）数字量 I(8+4n).0 / Q(8+4n).0，模拟量 AIW(16+16n) / AQW(16+16n)。
 */
(function () {
  const XD = (window.XD = window.XD || {});
  const S = (XD.SMART = XD.SMART || {});

  // 数据区大小（V 区字节数）：标准型 20/30/40/60 = 8/12/16/20 KB；紧凑型 CR 一律 8 KB
  const CPU = {
    SR20: { order: '6ES7 288-1SR20-0AA0', di: 12, dq: 8, out: 'relay', supply: 'AC', v: 8192, em: 6, sb: true, width: 90 },
    ST20: { order: '6ES7 288-1ST20-0AA0', di: 12, dq: 8, out: 'transistor', supply: 'DC', v: 8192, em: 6, sb: true, width: 90 },
    SR30: { order: '6ES7 288-1SR30-0AA0', di: 18, dq: 12, out: 'relay', supply: 'AC', v: 12288, em: 6, sb: true, width: 110 },
    ST30: { order: '6ES7 288-1ST30-0AA0', di: 18, dq: 12, out: 'transistor', supply: 'DC', v: 12288, em: 6, sb: true, width: 110 },
    SR40: { order: '6ES7 288-1SR40-0AA0', di: 24, dq: 16, out: 'relay', supply: 'AC', v: 16384, em: 6, sb: true, width: 125 },
    ST40: { order: '6ES7 288-1ST40-0AA0', di: 24, dq: 16, out: 'transistor', supply: 'DC', v: 16384, em: 6, sb: true, width: 125 },
    CR40: { order: '6ES7 288-1CR40-0AA0', di: 24, dq: 16, out: 'relay', supply: 'AC', v: 8192, em: 0, sb: false, width: 125 },
    SR60: { order: '6ES7 288-1SR60-0AA0', di: 36, dq: 24, out: 'relay', supply: 'AC', v: 20480, em: 6, sb: true, width: 175 },
    ST60: { order: '6ES7 288-1ST60-0AA0', di: 36, dq: 24, out: 'transistor', supply: 'DC', v: 20480, em: 6, sb: true, width: 175 },
    CR60: { order: '6ES7 288-1CR60-0AA0', di: 36, dq: 24, out: 'relay', supply: 'AC', v: 8192, em: 0, sb: false, width: 175 },
    // 新款紧凑型（系统手册 V2.7 表 1-2；2016 版产品样本里还没有）：不能接 EM / SB
    CR20s: { order: '6ES7 288-1CR20-0AA1', di: 12, dq: 8, out: 'relay', supply: 'AC', v: 8192, em: 0, sb: false, width: 90 },
    CR30s: { order: '6ES7 288-1CR30-0AA1', di: 18, dq: 12, out: 'relay', supply: 'AC', v: 8192, em: 0, sb: false, width: 110 },
    CR40s: { order: '6ES7 288-1CR40-0AA1', di: 24, dq: 16, out: 'relay', supply: 'AC', v: 8192, em: 0, sb: false, width: 125 },
    CR60s: { order: '6ES7 288-1CR60-0AA1', di: 36, dq: 24, out: 'relay', supply: 'AC', v: 8192, em: 0, sb: false, width: 175 },
  };

  // 扩展模块：di/dq 数字量点数，ai/aq 模拟量通道数
  const EM = {
    DE08: { order: '6ES7 288-2DE08-0AA0', di: 8, dq: 0, ai: 0, aq: 0, width: 45 },
    DE16: { order: '6ES7 288-2DE16-0AA0', di: 16, dq: 0, ai: 0, aq: 0, width: 45 },
    DT08: { order: '6ES7 288-2DT08-0AA0', di: 0, dq: 8, out: 'transistor', ai: 0, aq: 0, width: 45 },
    DR08: { order: '6ES7 288-2DR08-0AA0', di: 0, dq: 8, out: 'relay', ai: 0, aq: 0, width: 45 },
    DT16: { order: '6ES7 288-2DT16-0AA0', di: 8, dq: 8, out: 'transistor', ai: 0, aq: 0, width: 45 },
    DR16: { order: '6ES7 288-2DR16-0AA0', di: 8, dq: 8, out: 'relay', ai: 0, aq: 0, width: 45 },
    DT32: { order: '6ES7 288-2DT32-0AA0', di: 16, dq: 16, out: 'transistor', ai: 0, aq: 0, width: 70 },
    DR32: { order: '6ES7 288-2DR32-0AA0', di: 16, dq: 16, out: 'relay', ai: 0, aq: 0, width: 70 },
    AE04: { order: '6ES7 288-3AE04-0AA0', di: 0, dq: 0, ai: 4, aq: 0, width: 45 },
    AE08: { order: '6ES7 288-3AE08-0AA0', di: 0, dq: 0, ai: 8, aq: 0, width: 45 },
    AQ02: { order: '6ES7 288-3AQ02-0AA0', di: 0, dq: 0, ai: 0, aq: 2, width: 45 },
    AQ04: { order: '6ES7 288-3AQ04-0AA0', di: 0, dq: 0, ai: 0, aq: 4, width: 45 },
    AM06: { order: '6ES7 288-3AM06-0AA0', di: 0, dq: 0, ai: 4, aq: 2, width: 45 },
    AR02: { order: '6ES7 288-3AR02-0AA0', di: 0, dq: 0, ai: 2, aq: 0, rtd: true, width: 45 },
    AT04: { order: '6ES7 288-3AT04-0AA0', di: 0, dq: 0, ai: 4, aq: 0, tc: true, width: 45 },
    // 以下按《S7-200 SMART 产品样本 12.2016》订货数据补
    QT16: { order: '6ES7 288-2QT16-0AA0', di: 0, dq: 16, out: 'transistor', ai: 0, aq: 0, width: 45 },
    QR16: { order: '6ES7 288-2QR16-0AA0', di: 0, dq: 16, out: 'relay', ai: 0, aq: 0, width: 45 },
    AM03: { order: '6ES7 288-3AM03-0AA0', di: 0, dq: 0, ai: 2, aq: 1, width: 45 },
    AR04: { order: '6ES7 288-3AR04-0AA0', di: 0, dq: 0, ai: 4, aq: 0, rtd: true, width: 45 },
    DP01: { order: '6ES7 288-7DP01-0AA0', di: 0, dq: 0, ai: 0, aq: 0, comm: true, width: 70 }, // PROFIBUS-DP 从站，数据交换走 V 区（仿真器暂不模拟通信）
  };

  const SB = {
    DT04: { order: '6ES7 288-5DT04-0AA0', di: 2, dq: 2, ai: 0, aq: 0 },
    AQ01: { order: '6ES7 288-5AQ01-0AA0', di: 0, dq: 0, ai: 0, aq: 1 },
    AE01: { order: '6ES7 288-5AE01-0AA0', di: 0, dq: 0, ai: 1, aq: 0 },
    CM01: { order: '6ES7 288-5CM01-0AA0', di: 0, dq: 0, ai: 0, aq: 0, comm: true },
    BA01: { order: '6ES7 288-5BA01-0AA0', di: 0, dq: 0, ai: 0, aq: 0, battery: true },
  };

  // 模拟量满量程（单极性）；4–20mA 对应 5530~27648
  S.AI_FULL = 27648;
  S.AI_4MA = 5530;

  /** 把 cfg = {cpu:'ST30', sb:null|'DT04', em:['AE04', ...]} 展开成带地址的模块表 */
  function layout(cfg) {
    const c = CPU[cfg.cpu];
    if (!c) throw new Error('未知 CPU 型号：' + cfg.cpu);
    const ems = cfg.em || [];
    const errs = [];
    if (ems.length > c.em) errs.push(`CPU ${cfg.cpu} 最多接 ${c.em} 个扩展模块，当前 ${ems.length} 个`);
    if (cfg.sb && !c.sb) errs.push(`CPU ${cfg.cpu} 不能插信号板`);
    const mods = [{ slot: 'CPU', type: cfg.cpu, ...c, ibyte: 0, qbyte: 0 }];
    if (cfg.sb) {
      const s = SB[cfg.sb];
      if (!s) errs.push('未知信号板：' + cfg.sb);
      else mods.push({ slot: 'SB', type: cfg.sb, ...s, ibyte: 7, qbyte: 7, aiw: 12, aqw: 12 });
    }
    ems.forEach((t, n) => {
      const e = EM[t];
      if (!e) { errs.push(`EM 槽 ${n}：未知模块 ${t}`); return; }
      mods.push({ slot: 'EM' + n, type: t, ...e, ibyte: 8 + 4 * n, qbyte: 8 + 4 * n, aiw: 16 + 16 * n, aqw: 16 + 16 * n });
    });
    return { cpu: cfg.cpu, vSize: c.v, mods, errors: errs };
  }

  /** 列出所有物理 I/O 点地址（用于设备视图与地址分配） */
  function points(lay) {
    const di = [], dq = [], ai = [], aq = [];
    for (const m of lay.mods) {
      for (let i = 0; i < (m.di || 0); i++) di.push({ mod: m.slot, addr: `I${m.ibyte + (i >> 3)}.${i & 7}` });
      for (let i = 0; i < (m.dq || 0); i++) dq.push({ mod: m.slot, addr: `Q${m.qbyte + (i >> 3)}.${i & 7}` });
      for (let i = 0; i < (m.ai || 0); i++) ai.push({ mod: m.slot, addr: `AIW${m.aiw + 2 * i}` });
      for (let i = 0; i < (m.aq || 0); i++) aq.push({ mod: m.slot, addr: `AQW${m.aqw + 2 * i}` });
    }
    return { di, dq, ai, aq };
  }

  /** 扩展模块 ID 字节（手册 D.9 SMB8/10/…）：m 0 0 a i i q q
   *  a = 1 模拟量；ii 输入：01 = 2AI/8DI，10 = 4AI/16DI，11 = 8AI/32DI；qq 输出同理（DP01 暂按 0） */
  function emId(t) {
    const e = EM[t];
    if (!e) return 0x80;
    const an = e.ai > 0 || e.aq > 0;
    const code = (n, unit) => (n <= 0 ? 0 : n <= unit ? 1 : n <= unit * 2 ? 2 : 3);
    const ii = an ? code(e.ai, 2) : code(e.di, 8), qq = an ? code(e.aq, 2) : code(e.dq, 8);
    return (an ? 0x10 : 0) | (ii << 2) | qq;
  }

  S.HW = { CPU, EM, SB, layout, points, emId };
})();
