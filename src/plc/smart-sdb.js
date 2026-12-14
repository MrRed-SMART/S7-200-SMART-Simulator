/* S7-200 SMART 系统块（0B）/ 数据块（0A）解析
 * 依据：2026-11-30 MicroWIN SMART V2.8 往仿真器下载的 17 个系统块样本（14 种 CPU、DE08/AE04/DR08/QR16/CM01 等组合）
 *
 * 系统块 = 36 字节块头 + 记录序列，每条记录「总长(1) + 标签(1) + 内容」：
 *   03 通信 / 06×6 保持范围 / 02 / 90 / 83 以太网（IP 掩码 网关）/ 91 / 92 / a0 CPU / a2 信号板 / a3~a8 EM0~EM5 / c0~c2 / b0~b3 / f0
 *   CPU、模块记录里「80 00」之后 2 字节 = 型号：
 *     CPU：点数(02=20 03=30 04=40 06=60) + 系列(00 ST、01 SR、80 CR、81 CR…s)
 *     EM：30 + 编号（DP01 是 40 01）；SB：20 + 编号（见 EM_ID / SB_ID；万一遇到表里没有的，按通道数推断）
 *   记录尾部「00 02 + n×00 07」= n 个数字量输入滤波，「00 02 + n×00 30」= n 个数字量输出，「01 09 00 21」每个 = 1 路模拟量输入
 * 数据块 = 36 字节块头 + V 区原始内容（从 VB0 起，长度 = 块头里的代码长）+ 附加段（数据页名）
 */
(function () {
  const S = (window.XD = window.XD || {}).SMART = window.XD.SMART || {};

  const CPU_SIZE = { 0x02: '20', 0x03: '30', 0x04: '40', 0x06: '60' };
  const CPU_SERIES = { 0x00: 'ST', 0x01: 'SR', 0x80: 'CR', 0x81: 'CR' };
  // EM 编号（2026-11-30 样本逐个确认；编号像十进制顺排：00~18）。AQ02 / AT04 / AQ04 这 3 个没录到，按顺序推断（标 ?）
  const EM_ID = {
    0x00: 'DE08', 0x01: 'DT08', 0x02: 'DR08', 0x03: 'DT16', 0x04: 'DR16', 0x05: 'DT32', 0x06: 'DR32',
    0x07: 'AE04', 0x08: 'AQ02' /* ? */, 0x09: 'AM06', 0x10: 'AR02', 0x11: 'AT04' /* ? */, 0x12: 'AM03', 0x13: 'AE08', 0x14: 'AR04', 0x15: 'AQ04' /* ? */,
    0x16: 'DE16', 0x17: 'QT16', 0x18: 'QR16',
  };
  const EM40_ID = { 0x01: 'DP01' }; // 通信类扩展模块：40 + 编号
  const SB_ID = { 0x00: 'DT04', 0x10: 'AQ01', 0x11: 'AE01', 0x1d: 'BA01', 0x1e: 'CM01' };

  function records(u8) {
    const out = [];
    for (let o = 36; o < u8.length;) {
      const L = u8[o];
      if (L < 2 || o + L > u8.length) break;
      out.push({ tag: u8[o + 1], body: u8.subarray(o + 2, o + L) });
      o += L;
    }
    return out;
  }
  /** 记录里的型号（「80 00」之后 2 字节） */
  function typeOf(b) {
    for (let i = 18; i + 3 < b.length; i++) if (b[i] === 0x80 && b[i + 1] === 0x00) return [b[i + 2], b[i + 3]];
    return null;
  }
  /** 从记录尾部数通道：数字量输入 / 输出 / 模拟量输入 */
  function channels(b) {
    const run = (w) => { let best = 0; for (let i = 0; i + 3 < b.length; i++) if (b[i] === 0 && b[i + 1] === 2) { let k = 0; while (i + 2 + 2 * k + 1 < b.length && b[i + 2 + 2 * k] === 0 && b[i + 3 + 2 * k] === w) k++; best = Math.max(best, k); } return best; };
    let ai = 0; for (let i = 0; i + 3 < b.length; i++) if (b[i] === 1 && b[i + 1] === 9 && b[i + 2] === 0 && b[i + 3] === 0x21) ai++;
    return { di: run(0x07), dq: run(0x30), ai };
  }
  /** 编号不认识时按通道数在目录里找（继电器 / 晶体管分不出时取第一个） */
  function guess(list, ch) {
    const cands = Object.entries(list).filter(([, m]) => (m.di || 0) === ch.di && (m.dq || 0) === ch.dq && (m.ai || 0) === ch.ai && !m.aq && !m.comm && !m.battery);
    return cands.length ? cands[0][0] : null;
  }

  /** 系统块 → { cpu, sb, em: [...], ip, unknown: [说明] } */
  function parseSystemBlock(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length < 36 || u8[0] !== 0x70 || u8[1] !== 0x70 || u8[5] !== 0x0b) throw new Error('不是系统块（类型 0B）');
    const res = { cpu: null, sb: null, em: [], ip: null, unknown: [] };
    const n=new DataView(u8.buffer,u8.byteOffset,u8.byteLength).getUint32(32);
    if(n>u8.length-36) throw new Error('系统块内容不完整');
    for (const r of records(n ? u8.subarray(0,36+n) : u8)) {
      if (r.tag === 0xa0) {
        const t = typeOf(r.body);
        if (t && CPU_SIZE[t[0]] && CPU_SERIES[t[1]] !== undefined) res.cpu = CPU_SERIES[t[1]] + CPU_SIZE[t[0]] + (t[1] === 0x81 ? 's' : '');
        else res.unknown.push('CPU 型号编码 ' + (t ? t.map((x) => x.toString(16).padStart(2, '0')).join(' ') : '?'));
      } else if (r.tag === 0xa2 || (r.tag >= 0xa3 && r.tag <= 0xa8)) {
        if (r.body.length < 4) { if (r.tag >= 0xa3) res.em[r.tag - 0xa3] = null; continue; }
        const t = typeOf(r.body), isSb = r.tag === 0xa2;
        let name = t && (isSb ? (t[0] === 0x20 ? SB_ID[t[1]] : null) : t[0] === 0x30 ? EM_ID[t[1]] : t[0] === 0x40 ? EM40_ID[t[1]] : null);
        if (!name) {
          const ch = channels(r.body);
          name = guess(isSb ? S.HW.SB : S.HW.EM, ch);
          res.unknown.push(`${isSb ? 'SB' : 'EM' + (r.tag - 0xa3)} 编号 ${t ? t.map((x) => x.toString(16).padStart(2, '0')).join(' ') : '?'}` + (name ? `（按通道数推断为 ${name}）` : '（认不出，先空着）'));
        }
        if (isSb) res.sb = name || null; else res.em[r.tag - 0xa3] = name || null;
        // 模拟量输入通道组态（2026-12-01 样本：每通道 26 字节，开头「类型 + 量程」：01 09 ±10V、01 08 ±5V、01 07 ±2.5V、03 02 0~20mA）
        const ai = [];
        for (let i = 0; i + 4 < r.body.length; i++) {
          if ((r.body[i] === 0x01 || r.body[i] === 0x03) && r.body[i + 2] === 0x00 && r.body[i + 3] === 0x21 && r.body[i - 1] !== undefined) {
            const t = r.body[i], g = r.body[i + 1];
            ai.push(t === 0x03 ? { type: 'I', range: g === 0x02 ? '0-20mA' : '电流 ' + g.toString(16) } : { type: 'V', range: { 7: '±2.5V', 8: '±5V', 9: '±10V' }[g] || '电压 ' + g.toString(16) });
            i += 25;
          }
        }
        if (ai.length) (res.ai = res.ai || {})[isSb ? 'SB' : 'EM' + (r.tag - 0xa3)] = ai;
      } else if (r.tag === 0x90 && r.body.length >= 2) {
        // 启动（2026-12-01 样本）：字节 0 = 上电后模式 00 STOP / 01 RUN / 02 LAST；字节 1 = bit0 允许缺少硬件、bit1 允许硬件配置错误（默认 03）
        res.startMode = ['STOP', 'RUN', 'LAST'][r.body[0]] || 'STOP';
        res.allowMissing = !!(r.body[1] & 1); res.allowMismatch = !!(r.body[1] & 2);
      } else if (r.tag === 0x06 && r.body.length >= 12) {
        // 保持范围：[序号][00][10 02][个数 2][00 01][区 1][位地址 3]；区 84 = V、83 = M、1f = T、1e = C
        const b = r.body, n = (b[4] << 8) | b[5], area = { 0x84: 'V', 0x83: 'M', 0x1f: 'T', 0x1e: 'C' }[b[8]], bitAddr = (b[9] << 16) | (b[10] << 8) | b[11];
        if (n > 0 && area) (res.retain = res.retain || []).push({ area, start: area === 'T' || area === 'C' ? bitAddr : bitAddr >> 3, count: n });
      } else if (r.tag === 0x83 && r.body.length >= 16) {
        const b = r.body, ip = [...b.subarray(2, 6)]; // 只读出组态参数，不据此连接或改写本机网卡
        if (ip.some((x) => x)) res.ip = { ip: ip.join('.'), mask: [...b.subarray(6, 10)].join('.'), gw: [...b.subarray(10, 14)].join('.') };
      }
    }
    while (res.em.length && !res.em[res.em.length - 1]) res.em.pop();
    return res;
  }

  /** 数据块 → { bytes: V 区内容（从 VB0 起） } */
  function parseDataBlock(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length < 36 || u8[0] !== 0x70 || u8[1] !== 0x70 || u8[5] !== 0x0a) throw new Error('不是数据块（类型 0A）');
    const n = ((u8[32] << 24) | (u8[33] << 16) | (u8[34] << 8) | u8[35]) >>> 0;
    if (n>u8.length-36) throw new Error('数据块内容不完整');
    return { bytes: u8.slice(36, 36 + n) };
  }

  S.SDB = { parseSystemBlock, parseDataBlock, EM_ID, SB_ID };
})();
