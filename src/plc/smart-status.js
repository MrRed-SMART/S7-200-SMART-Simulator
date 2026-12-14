/* S7-200 SMART 程序状态（MicroWIN「程序状态」在线监控 = 梯形图能流 / STL 状态）
 * 依据：2026-11-30 真机录包（第 1 轮核对程序 131 条指令，MicroWIN 监控时的 Userdata 组 8 子功能 10 / 11），逐条对照破译：
 *   子功能 10 请求：ff 09 00 04 + 起始指令号(2) + 条数(2)    指令号从 1 开始，全程序统一编号（主程序在前，再子程序、中断）
 *   子功能 11 应答：ff 09 长度(2) + 起始指令号(4) + 每条指令一条记录「长度(1) + 状态(2) + 各操作数当前值」
 *   状态第 1 字节：bit7 已执行，bit6 = 触点自己通不通（常开 = 操作数、常闭 = 取反、比较 = 结果；线圈 / EU 等 = 运算结果；方框 = ENO），bit0~3 = 逻辑栈顶 4 层
 *   状态第 2 字节：SMB1（结果为零 / 溢出 / 负数 / 除零等）
 *   方框指令（含 S/R）本周期没执行：整条记录全 0；触点、线圈、EU、AENO 等不带操作数值
 *   操作数值：执行后的当前值，大端；TON 先 PT 再当前值；指针 = 指针码；实数 = IEEE 原始位
 */
(function () {
  const S = (window.XD = window.XD || {}).SMART = window.XD.SMART || {};
  const CPU = S.CPU;

  const BITOP = /^(LD|LDN|A|AN|O|ON|LDI|LDNI|AI|ANI|OI|ONI|=|=I|EU|ED|NOT|ALD|OLD|LPS|LRD|LPP|LDS|AENO|SCRE|CSCRE|LSCR|SCRT|NOP)$/;
  const CMP = /^(LD|A|O)([BWDR])(=|==|<>|<|>|<=|>=)$/;
  const SZ = { u8: 1, i16: 2, u16: 2, i32: 4, u32: 4, f32: 4 };
  const T = { B: 'u8', W: 'i16', D: 'i32', R: 'f32' };
  // 已知指令的操作数类型（顺序 = STL 操作数顺序）；没列出的按地址宽度推断
  const OPS = {
    MOVB: 'B B', MOVW: 'W W', MOVD: 'D D', MOVR: 'R R',
    '+I': 'W W', '-I': 'W W', '*I': 'W W', '/I': 'W W', '+D': 'D D', '-D': 'D D', '*D': 'D D', '/D': 'D D', '+R': 'R R', '-R': 'R R', '*R': 'R R', '/R': 'R R',
    MUL: 'W D', DIV: 'W D', ANDB: 'B B', ORB: 'B B', XORB: 'B B', ANDW: 'W W', ORW: 'W W', XORW: 'W W', ANDD: 'D D', ORD: 'D D', XORD: 'D D',
    INCB: 'B', DECB: 'B', INVB: 'B', INCW: 'W', DECW: 'W', INVW: 'W', INCD: 'D', DECD: 'D', INVD: 'D', SWAP: 'W', BCDI: 'W', IBCD: 'W',
    SLB: 'B B', SRB: 'B B', RLB: 'B B', RRB: 'B B', SLW: 'W B', SRW: 'W B', RLW: 'W B', RRW: 'W B', SLD: 'D B', SRD: 'D B', RLD: 'D B', RRD: 'D B',
    SQRT: 'R R', LN: 'R R', EXP: 'R R', SIN: 'R R', COS: 'R R', TAN: 'R R', ROUND: 'R D', TRUNC: 'R D', DTR: 'D R',
    BTI: 'B W', ITB: 'W B', ITD: 'W D', DTI: 'D W', SEG: 'B B', DECO: 'B W', ENCO: 'W B', FOR: 'W W W',
    BMB: 'B B B', BMW: 'W W B', BMD: 'D D B', FILL: 'W W B', S: '- B', R: '- B', SI: '- B', RI: '- B',
  };
  const TIMER = /^(TON|TONR|TOF)$/, COUNTER = /^(CTU|CTD|CTUD)$/;
  // 出错时不写输出的指令（真机核对：/I 除零、ITB 超范围输出不变；程序状态里输出显示 0）
  const NOWRITE = /^(\/I|\/D|\/R|DIV|ITB|DTI|ROUND|TRUNC|BCDI|IBCD|SQRT|LN|EXP|SIN|COS|TAN)$/;

  /** 一条指令：是不是方框（没执行时整条为 0）、要读哪些操作数（类型 + 读取器） */
  function plan(cpu, b, ins) {
    const op = ins.op.toUpperCase(), A = ins.args;
    const box = !BITOP.test(op) && !CMP.test(op);
    const list = []; // [文本, 类型]
    const m = CMP.exec(op);
    if (m) { list.push([A[0], T[m[2]]], [A[1], T[m[2]]]); }
    else if (TIMER.test(op) || COUNTER.test(op)) { list.push([A[1], 'i16'], [A[0], 'i16']); }
    else if (OPS[op]) OPS[op].split(' ').forEach((k, i) => { if (k !== '-' && A[i] !== undefined) list.push([A[i], T[k]]); });
    else if (box && op !== 'CALL') for (const a of A) { const x = S.parseAddr(cpu.resolve(b, a)); if (!x || x.k === 'bit') continue; list.push([a, x.k === 'mem' ? (x.size === 1 ? 'u8' : x.size === 2 ? 'i16' : (x.real ? 'f32' : 'i32')) : x.k === 'const' ? (x.real ? 'f32' : 'i16') : x.k === 'AC' || x.k === 'HC' || x.k === 'adr' || x.k === 'ind' ? 'i32' : 'i16']); }
    const rd = [];
    for (const [text, t] of list) {
      let r = null;
      try { const o = cpu.opnd(b, text, t === 'i16' && /^T\d|^C\d/i.test(String(text).trim()) ? 'i16' : t, 'r'); r = { t, get: o.get }; }
      catch (e) { try { const o = cpu.opnd(b, text, t === 'f32' ? 'f32' : t === 'u8' ? 'u8' : t.startsWith('i3') || t === 'u32' ? 'u32' : 'u16', 'r'); r = { t, get: o.get }; } catch (e2) { r = { t, get: () => 0 }; } }
      rd.push(r);
    }
    const len = 2 + rd.reduce((s, r) => s + SZ[r.t], 0);
    // 触点自己的值（状态字节 bit6）：真机放的是「这个触点通不通」——常开 = 操作数，常闭 = 操作数取反，比较触点 = 比较结果，
    // 不是串联到这里的逻辑结果（2026-11-30 MicroWIN 实测：常闭触点前面有断开的触点时，按逻辑结果填会显示反）
    let contact = null;
    const cm = /^(LD|A|O)(N?)(I?)$/.exec(op);
    if (cm && A[0] !== undefined) { try { const o = cpu.opnd(b, A[0], 'bit', 'r'); contact = cm[2] ? () => (o.get() ? 0 : 1) : () => (o.get() ? 1 : 0); } catch (e) { contact = null; } }
    const cmpM = CMP.exec(op);
    if (cmpM && rd.length === 2) {
      const rel = cmpM[3] === '==' ? '=' : cmpM[3];
      contact = () => { let a = rd[0].get(), c = rd[1].get(); if (cmpM[2] === 'B') { a &= 0xff; c &= 0xff; } return { '=': a === c, '<>': a !== c, '<': a < c, '>': a > c, '<=': a <= c, '>=': a >= c }[rel] ? 1 : 0; };
    }
    return { box, rd, len, bytes: new Uint8Array(len), scan: -1, noWrite: NOWRITE.test(op), contact };
  }

  /** 全程序统一编号，和程序块机器码的顺序一致：主程序指令、主程序结束标记、（子程序 / 中断的开头标记、指令、结束标记）…
   *  2026-11-30 MicroWIN 实测：测试主程序 26 条，子程序「液位整定」从 29 号开始（结束、开头标记各占 1 个号）。
   *  标记位置放 null（MicroWIN 一般不会要；万一要了就回 2 字节空记录） */
  CPU.prototype.statusList = function () {
    if (!this.blocks) return [];
    const bl = [...this.blocks.filter((b) => b.kind === 'OB'), ...this.blocks.filter((b) => b.kind !== 'OB')];
    const out = [];
    for (const b of bl) {
      if (b.kind !== 'OB') out.push(null);
      for (const c of b.code) out.push({ b, c });
      out.push(null);
    }
    return out;
  };
  /** MicroWIN 要监控「从第 from 条起 count 条」（from 从 1 开始；count = 0 停止） */
  CPU.prototype.statusWatch = function (from, count) {
    for (const c of this.stWatched || []) if (c) delete c.st;
    this.stWatched = [];
    this.stFrom = from; this.stCount = count; this.stBlocks = this.blocks;
    if (!count) return;
    const list = this.statusList();
    for (let i = from - 1; i < from - 1 + count && i < list.length; i++) {
      if (i < 0) continue;
      if (!list[i]) { this.stWatched.push(null); continue; } // 块开头 / 结束标记
      const { b, c } = list[i];
      c.st = plan(this, b, c.ins);
      this.stWatched.push(c);
    }
  };
  /** 执行一条被监控的指令后记录（pre = 执行前栈顶 = 方框的 EN） */
  CPU.prototype.statusCap = function (st, pre) {
    st.scan = this.scanCount;
    const B = st.bytes;
    if (st.box && !pre) { B.fill(0); return; }
    let flow = st.box ? this.eno & 1 : this.s & 1;
    if (st.contact) { try { flow = st.contact(); } catch (e) { /* 读不到就按逻辑结果 */ } }
    B[0] = 0x80 | (flow << 6) | (this.s & 0x0f);
    B[1] = this.flagScan === this.scanCount ? this.mem.SM[1] : 0; // 真机：本周期还没有指令设过标志时是 0
    const dv = new DataView(B.buffer);
    let o = 2;
    const zeroOut = st.box && !(this.eno & 1) && st.noWrite; // 出错没写输出（除零、ITB 超范围等）：真机显示 0
    for (let k = 0; k < st.rd.length; k++) {
      const r = st.rd[k];
      let v = 0; try { v = zeroOut && k === st.rd.length - 1 ? 0 : r.get(); } catch (e) { v = 0; }
      if (r.t === 'f32') dv.setFloat32(o, v); else if (SZ[r.t] === 1) dv.setUint8(o, v & 0xff); else if (SZ[r.t] === 2) dv.setUint16(o, v & 0xffff); else dv.setUint32(o, v >>> 0);
      o += SZ[r.t];
    }
  };
  /** 子功能 11 的数据（不含 ff 09 长度头）：起始号(4) + 每条「长度 + 内容」；本周期没跑到的指令回全 0 */
  CPU.prototype.statusRead = function (maxBytes = 200) {
    if (this.stBlocks !== this.blocks && this.stCount) this.statusWatch(this.stFrom, this.stCount); // 程序换过了（重新下载）
    const out = [0, 0, (this.stFrom >> 8) & 0xff, this.stFrom & 0xff];
    const fresh = this.mode === 'RUN' && !this.first && this.scanCount > 0 ? this.scanCount - 1 : Infinity;
    for (const c of this.stWatched || []) {
      if (!c) { if (out.length + 3 > maxBytes) break; out.push(2, 0, 0); continue; }
      const st = c.st;
      if (out.length + 1 + st.len > maxBytes) break;
      out.push(st.len);
      if (st.scan === fresh) out.push(...st.bytes); else for (let k = 0; k < st.len; k++) out.push(0);
    }
    return new Uint8Array(out);
  };

  S.Status = { plan };
})();
