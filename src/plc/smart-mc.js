/* S7-200 SMART 程序块机器码 → STL（反汇编器）
 * 依据：2026-11-30 真机录包里三个已知源码程序的逐条对照（第 1 轮 131 条、第 2 轮 28 条、指令覆盖 340 条），
 *
 * 程序块（类型 08）= 36 字节块头 + 代码段 + 附加段（zlib：每程序段字节数、POU 名）
 * 代码段 = fe 9c 01 4a 82 98 13 | OB1 … ed | (d6 nnnn 子程序 … e9)* | (cd nnnn 中断 … e5)*
 *
 * 位指令短格式（字节地址 0~63）：b1 = 操作<<4 | 区<<1 | 位号第 2 位；b2 = 位号低 2 位<<6 | 字节
 *   操作 0 LD 1 LDN 2 A 3 AN 4 O 5 ON 6 =；区 0 I 1 Q 2 M 3 S 4 SM 5 T 6 C（T/C：字节×8+位 = 编号）
 * 位指令长格式：80 LD 82 A 83 AN 84 O 86 = 87 LDI 88 LDNI 89 AI 8a ANI 8b OI 8c ONI 8d =I + 位操作数
 * 操作数字（2 字节）：区<<12 | 地址；区 0 I 1 Q 2 M 3 S 4 SM 8 V 9 T(×2) a C(×2) b HC c AI d AQ e L
 *   位操作数：区<<12 | 位号<<9 | 字节（9 位）
 *   扩展（地址大）：f(位号×2) | 区<<4 | 地址 16 位，共 4 字节
 * 方框指令的类型字节：高 4 位 = 第一个输入，低 4 位 = 第二个输入或输出
 *   0 地址  4 十进制常数  5 十六进制常数  7 32 位直接值（实数 / 指针）  8 *地址  9 *AC1  c~f AC0~AC3
 */
(function () {
  const XD = (window.XD = window.XD || {});
  const S = (XD.SMART = XD.SMART || {});

  const WAREA = { 0x0: 'I', 0x1: 'Q', 0x2: 'M', 0x3: 'S', 0x4: 'SM', 0x8: 'V', 0xc: 'AI', 0xd: 'AQ', 0xe: 'L' };
  const SAREA = ['I', 'Q', 'M', 'S', 'SM', 'T', 'C'];
  const SOP = ['LD', 'LDN', 'A', 'AN', 'O', 'ON', '='];
  const LONGBIT = { 0x80: 'LD', 0x81: 'LDN', 0x82: 'A', 0x83: 'AN', 0x84: 'O', 0x85: 'ON', 0x86: '=', 0x87: 'LDI', 0x88: 'LDNI', 0x89: 'AI', 0x8a: 'ANI', 0x8b: 'OI', 0x8c: 'ONI', 0x8d: '=I' };
  const PTR_AREA = { 0x00: 'I', 0x01: 'Q', 0x02: 'M', 0x03: 'S', 0x04: 'SM', 0x08: 'V' };
  const PROLOGUE = [0xfe, 0x9c, 0x01, 0x4a, 0x82, 0x98, 0x13];
  const ONE = { 0xdc: 'ALD', 0xdd: 'OLD', 0xde: 'LPS', 0xdf: 'LRD', 0xe0: 'LPP', 0xe3: 'NOT', 0xe1: 'EU', 0xe2: 'ED', 0xf7: 'AENO',
    0xa5: 'WDR', 0xec: 'STOP', 0xee: 'END', 0xea: 'CRET', 0xe4: 'CRETI', 0xe7: 'ENI', 0xe6: 'DISI', 0xe8: 'NEXT', 0xc5: 'CSCRE', 0xcc: 'SCRE' };
  // 两操作数方框：输入宽度、输出宽度（B 字节 W 字 D 双字 R 实数）
  const L2 = {
    0xd8: ['MOVB', 'B', 'B'], 0xd9: ['MOVW', 'W', 'W'], 0xda: ['MOVD', 'D', 'D'],
    0xaa: ['+I', 'W', 'W'], 0xac: ['-I', 'W', 'W'], 0xab: ['+D', 'D', 'D'], 0xad: ['-D', 'D', 'D'], 0xae: ['MUL', 'W', 'D'], 0xaf: ['DIV', 'W', 'D'],
    0xf1: ['ANDB', 'B', 'B'], 0xf2: ['ORB', 'B', 'B'], 0xf3: ['XORB', 'B', 'B'],
    0xb8: ['ANDW', 'W', 'W'], 0xba: ['ORW', 'W', 'W'], 0xbc: ['XORW', 'W', 'W'], 0xb9: ['ANDD', 'D', 'D'], 0xbb: ['ORD', 'D', 'D'], 0xbd: ['XORD', 'D', 'D'],
  };
  const L2X = {
    0x13: ['*I', 'W', 'W'], 0x14: ['/I', 'W', 'W'], 0x11: ['*D', 'D', 'D'], 0x12: ['/D', 'D', 'D'],
    0x32: ['+R', 'R', 'D'], 0x33: ['-R', 'R', 'D'], 0x34: ['*R', 'R', 'D'], 0x35: ['/R', 'R', 'D'], 0x38: ['MOVR', 'R', 'D'],
    0x42: ['SQRT', 'R', 'D'], 0x76: ['LN', 'R', 'D'], 0x77: ['EXP', 'R', 'D'], 0x73: ['SIN', 'R', 'D'], 0x74: ['COS', 'R', 'D'], 0x75: ['TAN', 'R', 'D'],
    0x6a: ['BTI', 'B', 'W'], 0x6b: ['ITB', 'W', 'B'], 0x6c: ['ITD', 'W', 'D'], 0x6d: ['DTI', 'D', 'W'], 0x36: ['DTR', 'D', 'D'], 0x37: ['TRUNC', 'R', 'D'], 0x43: ['ROUND', 'R', 'D'],
  };
  // 原地运算（类型字节低 4 位 = c）
  const INPL = { 0xf5: ['INCB', 'B'], 0xb1: ['INCW', 'W'], 0xb2: ['INCD', 'D'], 0xf6: ['DECB', 'B'], 0xb3: ['DECW', 'W'], 0xb4: ['DECD', 'D'],
    0xf4: ['INVB', 'B'], 0xbe: ['INVW', 'W'], 0xbf: ['INVD', 'D'], 0xc8: ['BCDI', 'W'], 0xc9: ['IBCD', 'W'], 0xef: ['SWAP', 'W'], 0xdb: ['TODR', 'B'], 0xd1: ['TODW', 'B'] };
  // 移位：fe xx 00 操作数 40 N
  const SHIFT = { 0x28: ['SLB', 'B'], 0x27: ['SRB', 'B'], 0x26: ['RLB', 'B'], 0x25: ['RRB', 'B'], 0x2e: ['SLW', 'W'], 0x2d: ['SRW', 'W'], 0x2a: ['RLW', 'W'], 0x29: ['RRW', 'W'],
    0x30: ['SLD', 'D'], 0x2f: ['SRD', 'D'], 0x2c: ['RLD', 'D'], 0x2b: ['RRD', 'D'] };
  // 比较：全部 72 种（2026-11-30 第 2 份覆盖程序录到）。= <= >= 用单字节（实数用 fe），<> < > 用 fe 扩展
  const CMP = {}, CMPX = {};
  const defCmp = (t, single, ext) => { // single：[LD=, LD<=, LD>=, A=, A<=, A>=, O=, O<=, O>=]；ext：[LD<>, LD<, LD>, A<>, …, O>]
    const ops = ['LD', 'A', 'O'];
    single.forEach((c, i) => ((t === 'R' ? CMPX : CMP)[c] = [ops[(i / 3) | 0], t, ['=', '<=', '>='][i % 3]]));
    ext.forEach((c, i) => (CMPX[c] = [ops[(i / 3) | 0], t, ['<>', '<', '>'][i % 3]]));
  };
  defCmp('B', [0x91, 0x97, 0x99, 0x93, 0x9b, 0x9d, 0x95, 0x9f, 0xa1], [0x46, 0x47, 0x48, 0x49, 0x4a, 0x4b, 0x4c, 0x4d, 0x4e]);
  defCmp('W', [0x90, 0x96, 0x98, 0x92, 0x9a, 0x9c, 0x94, 0x9e, 0xa0], [0x4f, 0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57]);
  defCmp('D', [0xa2, 0xa3, 0xa4, 0xb5, 0xb6, 0xb7, 0xc0, 0xc1, 0xc2], [0x58, 0x59, 0x5a, 0x5b, 0x5c, 0x5d, 0x5e, 0x5f, 0x60]);
  defCmp('R', [0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f, 0x40, 0x41], [0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69]);
  // 特殊指令（暂只反汇编，仿真器执行部分逐步补）：类型字节高 4 位 / 低 4 位各一个操作数
  const SPEC = { 0xb0: ['PID', 'B', 'B'], 0xd2: ['XMT', 'B', 'B'], 0xeb: ['RCV', 'B', 'B'], 0xc3: ['HDEF', 'B', 'B'], 0xfa: ['ATT', 'W', 'W'], 0xfc: ['FIFO', 'W', 'W'], 0xfb: ['LIFO', 'W', 'W'] };
  const SPECX = { 0x71: ['BIR', 'B', 'B'], 0x72: ['BIW', 'B', 'B'] };
  const BLK = { 0x17: ['BMB', 'B'], 0x18: ['BMW', 'W'], 0x15: ['BMD', 'D'] };
  const TWO_MARK = { 0x31: ['SEG', 'B', 'B'], 0x09: ['DECO', 'B', 'W'], 0x0a: ['ENCO', 'W', 'B'] };
  const SETR = { 0x1f: 'S', 0x21: 'R', 0x20: 'SI', 0x22: 'RI' };
  // 带操作数说明的指令框：fe xx 个数 + 每个「说明 2 字节 + 值」（2026-11-30 示例实连下载录到 SITR）
  const BOX = { 0xb8: 'SITR' };

  class McError extends Error {}

  /** segs：附加段里每个程序段的字节数（有的话，遇到不认识的指令就跳过那一段） */
  function decodeProgram(code, segs) {
    let p = 0;
    const skipped = [];
    let bounds = null;
    if (segs && segs.length) { bounds = []; let o = 0; for (const n of segs) { o += n; bounds.push(o); } }
    const u8 = () => code[p++];
    const u16 = () => { const v = (code[p] << 8) | code[p + 1]; p += 2; return v; };
    const u32 = () => { const v = ((code[p] << 24) | (code[p + 1] << 16) | (code[p + 2] << 8) | code[p + 3]) >>> 0; p += 4; return v; };
    const hex = (at) => [...code.subarray(Math.max(0, at - 4), at + 8)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
    const fail = (msg, at = p) => { throw new McError(`${msg}（代码偏移 ${at}：… ${hex(at)} …）`); };
    const sgn = (v, bits) => (v >= 2 ** (bits - 1) ? v - 2 ** bits : v);
    const plus = (v) => (v >= 0 ? '+' : '') + v;
    const f32 = (v) => { const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, v); const x = b.getFloat32(0); return Number.isInteger(x) ? x.toFixed(1) : String(+x.toPrecision(8)); };

    /* ---- 操作数 ---- */
    const mem = (size) => { // B / W / D / R
      const at = p, w = u16();
      let area = w >> 12, a = w & 0xfff;
      if (area === 0xf) { area = (w >> 4) & 0xf; a = u16(); } // 扩展格式：f? | 区<<4 | 地址 16 位
      if (area === 0x9) return 'T' + (a >> 1);
      if (area === 0xa) return 'C' + (a >> 1);
      if (area === 0xb) return 'HC' + (a >> 2);
      const ar = WAREA[area];
      if (!ar) fail(`未知存储区编码 ${area.toString(16)}`, at);
      if (ar === 'AI' || ar === 'AQ') return ar + 'W' + a;
      return ar + (size === 'R' ? 'D' : size) + a;
    };
    const bit = () => {
      const at = p, w = u16();
      let area = w >> 12, b = (w >> 9) & 7, a = w & 0x1ff;
      if (area === 0xf) { area = (w >> 4) & 0xf; a = u16(); b = (code[at] & 0x0f) >> 1; } // 扩展格式：f(位号×2) | 区<<4 | 字节 16 位
      const ar = WAREA[area];
      if (!ar || ar === 'AI' || ar === 'AQ') fail(`未知位存储区编码 ${area.toString(16)}`, at);
      return `${ar}${a}.${b}`;
    };
    /** 按类型半字节取一个输入 / 输出 */
    const opnd = (m, size) => {
      if (m === 0x0) return mem(size);
      if (m === 0x4) { if (size === 'B') return String(u8()); if (size === 'W') return plus(sgn(u16(), 16)); return plus(sgn(u32(), 32)); }
      if (m === 0x5) { if (size === 'B') return '16#' + u8().toString(16).toUpperCase().padStart(2, '0'); if (size === 'W') return '16#' + u16().toString(16).toUpperCase().padStart(4, '0'); return '16#' + u32().toString(16).toUpperCase().padStart(8, '0'); }
      if (m === 0x7) { const v = u32(); if (size === 'R') return f32(v); const ar = PTR_AREA[v >>> 24]; if (!ar) fail('未知指针区 ' + (v >>> 24)); return `&${ar}B${v & 0xffffff}`; }
      if (m === 0x8) return '*' + mem('D');
      if (m >= 0x9 && m <= 0xb) return '*AC' + (m - 0x8); // AC0 不能当指针
      if (m >= 0xc) return 'AC' + (m - 0xc);
      fail(`未知操作数类型 ${m.toString(16)}`, p - 1);
    };
    /** 带类型字节的常数（FOR、移位位数等）：40 = 字节，44 = 字 */
    const marked = (size) => { const m = u8(); if (m === 0x40) return size === 'W' ? plus(sgn(u16(), 16)) : String(u8()); if (m === 0x44) return plus(sgn(u16(), 16)); if (m === 0x00) return mem(size); fail(`未知常数标记 ${m.toString(16)}`, p - 1); };

    const blocks = [];
    let cur = null;
    const begin = (kind, num) => { cur = { kind, num, ins: [], calls: [] }; blocks.push(cur); };
    const emit = (op, args = [], at) => cur.ins.push({ op, args, at });

    // 块头 = fe 9c + 5 字节。后 5 字节随 MicroWIN 版本 / 工程不同（已见 …98 13、…98 76），只认 fe 9c，其余原样记下
    const head = [...code.subarray(0, PROLOGUE.length)].map((x) => x.toString(16).padStart(2, '0')).join(' ');
    begin('OB', 1);
    // 认不出的格式不拒收：整块记为「未解析」，下载照常完成，由工作台提示
    if (code.length < PROLOGUE.length || code[0] !== PROLOGUE[0] || code[1] !== PROLOGUE[1]) {
      skipped.push({ kind: 'OB', num: 1, at: 0, end: code.length, msg: '程序块开头不是 fe 9c，格式未识别，整个程序未解析', bytes: head });
      blocks.skipped = skipped; blocks.head = head; return blocks;
    }
    p = PROLOGUE.length;
    while (p < code.length) {
      const at = p;
      try {
      const b = u8();
      if (!cur && b !== 0xd6 && b !== 0xcd) fail('块结束后出现了指令', at);
      if (b < 0x70) { // 短格式位指令
        const op = SOP[b >> 4], area = SAREA[(b >> 1) & 7], b2 = u8();
        if (!op || !area) fail(`未知短格式位指令 ${b.toString(16)}`, at);
        const bitNo = ((b & 1) << 2) | (b2 >> 6), byte = b2 & 0x3f;
        emit(op, [area === 'T' || area === 'C' ? area + (byte * 8 + bitNo) : `${area}${byte}.${bitNo}`], at); continue;
      }
      if (LONGBIT[b]) { emit(LONGBIT[b], [bit()], at); continue; }
      if (ONE[b]) { emit(ONE[b], [], at); continue; }
      if (L2[b]) { const [op, si, so] = L2[b], m = u8(); const a = opnd(m >> 4, si); emit(op, [a, opnd(m & 0xf, so)], at); continue; }
      if (INPL[b]) { const [op, s] = INPL[b], m = u8(); if ((m & 0xf) !== 0xc) fail(`${op} 类型字节 ${m.toString(16)} 未知`, p - 1); emit(op, [opnd(m >> 4, s)], at); continue; }
      if (CMP[b]) { const [lao, t, rel] = CMP[b], m = u8(); const a = opnd(m >> 4, t); emit(lao + (t === 'R' ? 'R' : t) + rel, [a, opnd(m & 0xf, t)], at); continue; }
      if (SPEC[b]) { const [op, s1, s2] = SPEC[b], m = u8(); const a = opnd(m >> 4, s1); emit(op, [a, opnd(m & 0xf, s2)], at); continue; }
      if (b === 0xa6 || b === 0xa7) { const m = u8(); const t = opnd(m >> 4, 'W'); emit(b === 0xa6 ? 'TON' : 'TONR', ['T' + t.replace(/^\+/, ''), opnd(m & 0xf, 'W')], at); continue; }
      if (b === 0xa8 || b === 0xa9) { const m = u8(); const c = opnd(m >> 4, 'W'); emit(b === 0xa8 ? 'CTU' : 'CTUD', ['C' + c.replace(/^\+/, ''), opnd(m & 0xf, 'W')], at); continue; }
      if (b === 0xd5) { emit('CALL', ['SBR' + u16()], at); continue; }
      if (b === 0xd3) { emit('JMP', [String(u16())], at); continue; }
      if (b === 0xd4) { emit('LBL', [String(u16())], at); continue; }
      if (b === 0xca) { emit('LSCR', [bit()], at); continue; }
      if (b === 0xcb) { emit('SCRT', [bit()], at); continue; }
      if (b === 0xce) { const m = u8(); if (m !== 0x44) fail('ATCH 格式未知', p - 1); const n = u8(); emit('ATCH', ['INT' + n, String(u8())], at); continue; }
      if (b === 0xcf) { const m = u8(); if (m !== 0x4c) fail('DTCH 格式未知', p - 1); emit('DTCH', [String(u8())], at); continue; }
      if (b === 0xed) { if (cur.kind !== 'OB') fail('ed 出现在主程序之外', at); cur = null; continue; }
      if (b === 0xe9 || b === 0xe5) { cur = null; continue; }
      if (b === 0xd6) { begin('SBR', u16()); continue; }
      if (b === 0xcd) { begin('INT', u16()); continue; }
      if (b === 0xfe) {
        const x = u8();
        if (L2X[x]) { const [op, si, so] = L2X[x], m = u8(); const a = opnd(m >> 4, si); emit(op, [a, opnd(m & 0xf, so)], at); continue; }
        if (CMPX[x]) { const [lao, t, rel] = CMPX[x], m = u8(); const a = opnd(m >> 4, t); emit(lao + t + rel, [a, opnd(m & 0xf, t)], at); continue; }
        if (SPECX[x]) { const [op, s1, s2] = SPECX[x], m = u8(); const a = opnd(m >> 4, s1); emit(op, [a, opnd(m & 0xf, s2)], at); continue; }
        if (x === 0x0e || x === 0x0d) { const m = u8(); if (m !== 0x44) fail('HSC/PLS 格式未知', p - 1); const n = u8(); u8(); emit(x === 0x0e ? 'HSC' : 'PLS', [String(n)], at); continue; }
        if (x === 0x99 || x === 0x9a) { const m = u8(); if ((m & 0xf) !== 0xc) fail('GET/PUT 格式未知', p - 1); emit(x === 0x99 ? 'GET' : 'PUT', [opnd(m >> 4, 'B')], at); continue; }
        if (SHIFT[x]) { const [op, s] = SHIFT[x], m = u8(); const a = opnd(m >> 4, s); emit(op, [a, marked('B')], at); continue; }
        if (SETR[x]) { if (u8() !== 0x01) fail('S/R 格式未知', p - 1); const bt = bit(); emit(SETR[x], [bt, marked('B')], at); continue; }
        if (BLK[x]) { const [op, s] = BLK[x], m = u8(); const a = opnd(m >> 4, s); const o = marked(s); emit(op, [a, o, marked('B')], at); continue; }
        if (TWO_MARK[x]) { const [op, si, so] = TWO_MARK[x], m = u8(); const a = opnd(m >> 4, si); emit(op, [a, marked(so)], at); continue; }
        if (x === 0x19) { const m = u8(); const a = opnd(m >> 4, 'W'); const o = marked('W'); emit('FILL', [a, o, marked('B')], at); continue; } // FILL：类型 IN 00 OUT 40 N
        if (x === 0x07) { // SHRB：01 数据位 01 起始位 40 位数
          if (u8() !== 0x01) fail('SHRB 格式未知', p - 1); const d = bit();
          if (u8() !== 0x01) fail('SHRB 格式未知', p - 1); const sb = bit();
          emit('SHRB', [d, sb, marked('B').replace(/^(\d)/, '+$1')], at); continue;
        }
        if (x === 0x16) { const m = u8(); const ix = opnd(m >> 4, 'W'); emit('FOR', [ix, marked('W'), marked('W')], at); continue; }
        if (x === 0x0f) { const m = u8(); const t = opnd(m >> 4, 'W'); emit('TOF', ['T' + t.replace(/^\+/, ''), opnd(m & 0xf, 'W')], at); continue; }
        if (x === 0x10) { const m = u8(); const c = opnd(m >> 4, 'W'); emit('CTD', ['C' + c.replace(/^\+/, ''), opnd(m & 0xf, 'W')], at); continue; }
        if (x === 0x23) { // 带参数的 CALL：参数个数、03 01、子程序号、每个参数 2 字节说明 + 值
          const n = u8(); if (u8() !== 0x03 || u8() !== 0x01) fail('带参数 CALL 的头未知', p - 2);
          const sbr = u16(), args = [], decl = [];
          for (let i = 0; i < n - 1; i++) { // 个数含使能 EN：10 个参数写成 0b
            const d1 = u8(), d2 = u8();
            const sec = { 1: 'in', 2: 'inout', 3: 'out' }[d1 >> 6], size = ((d1 & 1) << 1) | (d2 >> 7), isConst = !!(d1 & 2), isReal = !!(d1 & 0x20);
            if (!sec) fail('参数说明未知', p - 2);
            const type = isReal ? 'REAL' : ['BOOL', 'BYTE', 'INT', 'DINT'][size];
            let v;
            if (size === 0) v = bit();
            else if (isConst) v = isReal ? f32(u32()) : size === 1 ? String(u8()) : size === 2 ? plus(sgn(u16(), 16)) : plus(sgn(u32(), 32));
            else v = mem(['B', 'B', 'W', 'D'][size]);
            args.push(v); decl.push({ sec, type });
          }
          cur.calls.push({ sbr, decl });
          emit('CALL', ['SBR' + sbr, ...args], at); continue;
        }
        if (BOX[x]) { // 带操作数说明的指令框（SITR 等）：个数 + 每个操作数「2 字节说明 + 值」，说明的规则和带参数 CALL 一样
          const n = u8(), args = [];
          for (let i = 0; i < n; i++) {
            const d1 = u8(), d2 = u8(), size = ((d1 & 1) << 1) | (d2 >> 7), isConst = !!(d1 & 2), isReal = !!(d1 & 0x20);
            if (size === 0) args.push(bit());
            else if (isConst) args.push(isReal ? f32(u32()) : size === 1 ? String(u8()) : size === 2 ? String(sgn(u16(), 16)) : String(sgn(u32(), 32)));
            else args.push(mem(['B', 'B', 'W', 'D'][size]));
          }
          emit(BOX[x], args, at); continue;
        }
        fail(`未知扩展指令 fe ${x.toString(16)}`, at);
      }
      fail(`未知操作码 ${b.toString(16)}`, at);
      } catch (e) {
        // 不认识的指令：有程序段长度时，跳到本程序段末尾继续（这一段按空操作），保证任何程序都能下载、运行
        // 任何错误（不认识的编码、长度认错导致的越界等）都按程序段跳过，保证下载永远不失败
        // 没有程序段长度表、或者已在块外：无法定位下一段，就停在这里，前面已解析的照常运行，后面记为未解析
        const msg = String(e && e.message);
        const giveUp = () => {
          skipped.push({ kind: cur ? cur.kind : 'OB', num: cur ? cur.num : 1, at, end: code.length, msg: msg + '（此处之后的代码未解析）', bytes: [...code.subarray(at, Math.min(code.length, at + 24))].map((x) => x.toString(16).padStart(2, '0')).join(' ') });
          if (cur) { emit('NOP', ['0'], at); cur.ins[cur.ins.length - 1].unknown = msg; }
          p = code.length;
        };
        if (!bounds || !cur) { giveUp(); continue; }
        // 加密的库子程序（Modbus 库等，2026-12-01 实测：子程序头后面直接是加密数据，第一条就认不出）：
        // 按程序段长度表一段段跳，直到「1 字节的结束标记段」（e9 / e5），整个子程序按空操作（库指令由仿真器本地实现）
        // 加密段里连结束标记也是加密的；但下一个子程序 / 中断的头（d6 / cd + 编号）是明文，而且总是「1 字节段」之后的 3 字节段
        if (cur.kind !== 'OB' && !cur.ins.some((i) => !i.unknown)) {
          let next = code.length;
          for (let k = 0; k + 1 < bounds.length; k++) {
            const s = bounds[k], len = bounds[k + 1] - s, prevLen = k > 0 ? s - bounds[k - 1] : 0;
            if (s > at && len === 3 && prevLen === 1 && (code[s] === 0xd6 || code[s] === 0xcd)) { next = s; break; }
          }
          skipped.push({ kind: cur.kind, num: cur.num, at, end: next, msg: '加密的库子程序', bytes: '' });
          emit('NOP', ['0'], at); cur.ins[cur.ins.length - 1].unknown = '加密的库子程序（库指令由仿真器按功能执行）';
          cur.protectedLib = true;
          cur = null; p = next; continue;
        }
        const end = bounds.find((x) => x > at);
        if (end === undefined || end > code.length) { giveUp(); continue; }
        skipped.push({ kind: cur.kind, num: cur.num, at, end, msg: e.message, bytes: [...code.subarray(at, Math.min(end, at + 24))].map((x) => x.toString(16).padStart(2, '0')).join(' ') });
        emit('NOP', ['0'], at); cur.ins[cur.ins.length - 1].unknown = e.message;
        p = end;
      }
    }
    blocks.skipped = skipped;
    blocks.head = head;
    return blocks;
  }

  /** 程序块（类型 08，含 36 字节块头）→ { awl, blocks, names, segs } */
  function decodeBlock(buf, inflate) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (u8[0] !== 0x70 || u8[1] !== 0x70 || u8[5] !== 0x08) throw new McError('不是程序块（类型 08）');
    const codeLen = dv.getUint32(0x20);
    if (codeLen<8 || codeLen>u8.length-0x24) throw new McError('程序块长度不正确');
    const code = u8.subarray(0x24, 0x24 + codeLen);
    let segs = null, names = {};
    if (inflate) {
      const ext = u8.subarray(0x24 + codeLen);
      let z = -1; for (let i = 0; i + 1 < ext.length; i++) if (ext[i] === 0x78 && ext[i + 1] === 0x9c) { z = i; break; }
      if (z >= 0) {
        const t = inflate(ext.subarray(z)), tv = new DataView(t.buffer, t.byteOffset, t.byteLength);
        segs = []; let s = 0;
        for (let o = 0; s < codeLen && o + 2 <= t.length; o += 2) { const v = tv.getUint16(o, true); segs.push(v); s += v; }
        names = pouNames(t);
      }
    }
    const blocks = decodeProgram(code, segs);
    // 子程序参数声明：从 CALL 的参数说明推出（类型只分 BOOL / BYTE / INT / DINT / REAL，L 区布局和原程序一致）
    const params = {};
    for (const b of blocks) for (const c of b.calls) if (!params[c.sbr]) params[c.sbr] = c.decl;
    const bounds = [];
    if (segs) { let o = 0; for (const n of segs) { o += n; bounds.push(o); } }
    const netOf = (at) => { let k = 0; while (k < bounds.length && bounds[k] <= at) k++; return k; };
    const out = [];
    // POU 表顺序：子程序（按代码顺序），然后中断
    const pous = names.pous || [];
    const nSbr = blocks.filter((b) => b.kind === 'SBR').length;
    let sbrIdx = 0, intIdx = 0;
    const nameMap = { OB1: 'MAIN' };
    for (const b of blocks) {
      const head = b.kind === 'OB' ? 'ORGANIZATION_BLOCK' : b.kind === 'SBR' ? 'SUBROUTINE_BLOCK' : 'INTERRUPT_BLOCK';
      const pou = b.kind === 'SBR' ? pous[sbrIdx++] : b.kind === 'INT' ? pous[nSbr + intIdx++] : null;
      const nm = b.kind === 'OB' ? 'MAIN' : (pou && pou.name) || b.kind + '_' + b.num;
      nameMap[b.kind + b.num] = nm;
      out.push(`${head} ${nm}:${b.kind}${b.num}`);
      const decl = b.kind === 'SBR' && params[b.num];
      if (decl) {
        const vn = pou && pou.vars.length === decl.length ? pou.vars : null; // 参数名对得上就用原名
        let k = 0;
        for (const [sec, kw, pre] of [['in', 'VAR_INPUT', 'IN'], ['inout', 'VAR_IN_OUT', 'IO'], ['out', 'VAR_OUTPUT', 'OUT']]) {
          const list = decl.map((d, i) => ({ ...d, i })).filter((d) => d.sec === sec);
          if (list.length) { out.push(kw); list.forEach((d, j) => out.push(`${vn ? vn[d.i] : pre + j}:${d.type};`)); out.push('END_VAR'); }
          k += list.length;
        }
      }
      out.push('BEGIN');
      let lastNet = null, n = 0;
      for (const i of b.ins) {
        const net = segs ? netOf(i.at) : 0;
        if (net !== lastNet) { lastNet = net; out.push(`Network ${++n}`); }
        if (i.unknown) out.push(`// 仿真器不认识这一段的机器码，按空操作执行：${i.unknown.replace(/\n/g, ' ')}`);
        out.push(`${i.op.padEnd(6)} ${i.args.join(', ')}`.trimEnd());
      }
      out.push(`END_${head}`);
    }
    return { awl: out.join('\n'), blocks, names: nameMap, segs, skipped: blocks.skipped || [], head: blocks.head };
  }

  /** 附加段里的 POU 表（MAIN 之后）：每个子程序先倒序列出参数「长度 + 名字 + 5 字节类型」，再是「长度 + 子程序名 + 属性」；
   *  中断程序名在最后。名字是 GBK。返回 { pous: [{ name, vars: [参数名，按声明顺序] }] } */
  function pouNames(t) {
    const dec = typeof TextDecoder !== 'undefined' ? new TextDecoder('gbk') : null;
    if (!dec) return { pous: [] };
    const s = Array.from(t, (c) => String.fromCharCode(c)).join('');
    const i = s.indexOf('\x04MAIN');
    if (i < 0) return { pous: [] };
    const tok = (o) => { // o 处是不是「长度 + 名字」
      const L = t[o];
      if (!(L >= 1 && L <= 32) || o + 1 + L > t.length) return null;
      const b = t.subarray(o + 1, o + 1 + L);
      for (let k = 0; k < L; k++) { const x = b[k]; if (x >= 0x81) { k++; if (k >= L) return null; continue; } if (!/[A-Za-z0-9_]/.test(String.fromCharCode(x))) return null; }
      if (b[0] >= 0x30 && b[0] <= 0x39) return null;
      return { name: dec.decode(b), end: o + 1 + L };
    };
    const pous = [];
    let vars = [];
    let o = i + 5;
    while (o < t.length) {
      const k = tok(o);
      if (!k) { o++; continue; }
      if (tok(k.end + 5)) { vars.push(k.name); o = k.end + 5; continue; } // 参数：后面 5 字节类型，再接下一个名字
      pous.push({ name: k.name, vars: vars.reverse() });
      vars = [];
      o = k.end;
    }
    return { pous };
  }

  S.MC = { decodeBlock, decodeProgram, McError };
})();
