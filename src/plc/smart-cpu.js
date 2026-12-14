/* S7-200 SMART 仿真 · CPU（指令解释器 + 扫描周期）
 *
 * 用法：
 *   const cpu = new XD.SMART.CPU({ cpu: 'ST30', em: ['AE04'] });
 *   const r = cpu.load([XD.SMART.parseAWL(text)]);   // r.errors 为空才能 RUN
 *   cpu.powerOn(); cpu.run();
 *   cpu.setInput('I0.0', 1); cpu.setAI('AIW16', 13824);
 *   cpu.tick(100);                                     // 推进 100 ms（按 scanMs 执行若干个扫描周期）
 *   cpu.getOutput('Q0.0'); cpu.peek('VD60', 'real');
 *
 * 照真机实现的细节（手册依据）：
 *   - 逻辑堆栈 32 位；CALL 时保存整个堆栈、栈顶置 1，返回时恢复
 *   - 定时器三种分辨率刷新时机不同：1 ms 后台每毫秒、10 ms 每个扫描开始时、
 *     100 ms 只在执行指令时累加「上个扫描开始以来」的 100 ms 数（同一周期执行两次会多加）
 *   - 子程序 L 区 64 字节，不清零（临时变量未赋值时是上一次调用留下的值）
 *   - 数学运算置 SM1.0 零 / SM1.1 溢出 / SM1.2 负 / SM1.3 除零；除零不写输出
 * 标「待真机核对」的地方见 docs/PLC仿真-待真机核对.md
 */
(function () {
  const XD = (window.XD = window.XD || {});
  const S = (XD.SMART = XD.SMART || {});

  // 存储器范围按系统手册 V2.7 附录 E.5：SM0.0~SM2047.7，AIW0~AIW110，LB0~LB63
  const FIXED = { I: 32, Q: 32, M: 32, SM: 2048, S: 32, AI: 112, AQ: 112, L: 64 };
  // 指针区域码：真机（ST20，2026-11-29）实测 &IB0=16#00000000、&QB0=16#01…、&MB0=16#02…、&SB0=16#03…、&SMB0=16#04…、&VB100=16#08000064
  // AI / AQ / L 尚未实测（暂定值）
  const PTR = { I: 0x00, Q: 0x01, M: 0x02, S: 0x03, SM: 0x04, V: 0x08, AI: 0x09, L: 0x0a, AQ: 0x0b };
  const PTR_INV = {};
  for (const k in PTR) PTR_INV[PTR[k]] = k;
  const TSIZE = { u8: 1, i16: 2, u16: 2, i32: 4, u32: 4, f32: 4 };
  const PTYPE = { BOOL: 'bit', BYTE: 'u8', WORD: 'u16', INT: 'i16', DWORD: 'u32', DINT: 'i32', REAL: 'f32' };
  const RET = -1, ENDSCAN = -2, STOPCPU = -3;
  // 真机实测：SM0.5 首次扫描后 441 ms 第一次变 1、SM0.4 在 29941 ms → 时钟比首次扫描早 59 ms 起步（上电启动时间）
  const CLOCK_LEAD = 59;

  class CompileError extends Error {}
  class Fault extends Error {}
  const fail = (m) => { throw new CompileError(m); };

  function rd(dv, o, t) {
    switch (t) {
      case 'u8': return dv.getUint8(o);
      case 'i16': return dv.getInt16(o);
      case 'u16': return dv.getUint16(o);
      case 'i32': return dv.getInt32(o);
      case 'u32': return dv.getUint32(o);
      default: return dv.getFloat32(o);
    }
  }
  function wr(dv, o, t, v) {
    switch (t) {
      case 'u8': dv.setUint8(o, v); break;
      case 'i16': dv.setInt16(o, v); break;
      case 'u16': dv.setUint16(o, v); break;
      case 'i32': dv.setInt32(o, v); break;
      case 'u32': dv.setUint32(o, v); break;
      default: dv.setFloat32(o, v);
    }
  }

  /* ---------- 地址文本解析 ---------- */
  function parseAddr(t) {
    let m;
    if ((m = t.match(/^(SM|I|Q|M|V|S|L)(\d+)\.([0-7])$/i))) return { k: 'bit', area: m[1].toUpperCase(), byte: +m[2], bit: +m[3] };
    if ((m = t.match(/^(SM|I|Q|M|V|S|L)([BWD])(\d+)$/i))) return { k: 'mem', area: m[1].toUpperCase(), size: { B: 1, W: 2, D: 4 }[m[2].toUpperCase()], byte: +m[3] };
    if ((m = t.match(/^(AI|AQ)W(\d+)$/i))) return { k: 'mem', area: m[1].toUpperCase(), size: 2, byte: +m[2] };
    if ((m = t.match(/^T(\d+)$/i))) return { k: 'T', n: +m[1] };
    if ((m = t.match(/^C(\d+)$/i))) return { k: 'C', n: +m[1] };
    if ((m = t.match(/^AC([0-3])$/i))) return { k: 'AC', n: +m[1] };
    if ((m = t.match(/^HC([0-5])$/i))) return { k: 'HC', n: +m[1] };
    if (t[0] === '*') return { k: 'ind', ptr: t.slice(1) };
    if (t[0] === '&') return { k: 'adr', target: t.slice(1) };
    if ((m = t.match(/^[+-]?\d+$/))) return { k: 'const', v: parseInt(t, 10), int: true };
    if ((m = t.match(/^16#([0-9A-F]+)$/i))) return { k: 'const', v: parseInt(m[1], 16), int: true };
    if ((m = t.match(/^2#([01]+)$/))) return { k: 'const', v: parseInt(m[1], 2), int: true };
    if (/^[+-]?(\d+\.\d*|\.\d+|\d+)(E[+-]?\d+)?$/i.test(t)) return { k: 'const', v: parseFloat(t), real: true };
    if ((m = t.match(/^'(.)'$/))) return { k: 'const', v: m[1].charCodeAt(0), int: true };
    return null;
  }
  S.parseAddr = parseAddr;

  const RANGE = { u8: [0, 255], i16: [-32768, 32767], u16: [0, 65535], i32: [-2147483648, 2147483647], u32: [0, 4294967295] };

  class CPU {
    constructor(cfg) {
      this.cfg = { cpu: 'ST30', em: [], sb: null, ...cfg };
      this.hw = S.HW.layout(this.cfg);
      const sizes = { ...FIXED, V: this.hw.vSize };
      this.mem = {};
      this.dv = {};
      for (const a of ['I', 'Q', 'M', 'SM', 'V', 'S', 'AI', 'AQ']) { this.mem[a] = new Uint8Array(sizes[a]); this.dv[a] = new DataView(this.mem[a].buffer); }
      this.sizes = sizes;
      this.frames = [];
      for (let i = 0; i < 24; i++) { const b = new Uint8Array(64); this.frames.push({ b, dv: new DataView(b.buffer) }); }
      this.ac = new DataView(new ArrayBuffer(16));
      this.hc = new Int32Array(6);
      this.Tcur = new Int16Array(256); this.Tbit = new Uint8Array(256); this.Ten = new Uint8Array(256); this.Trun = new Uint8Array(256);
      this.Tpt = new Int16Array(256); this.Ttype = new Array(256).fill(null); this.Tres = new Uint16Array(256);
      this.Tlast = new Float64Array(256); // 100 ms 定时器上次刷新时的 100 ms 刻度
      this.Ccur = new Int16Array(256); this.Cbit = new Uint8Array(256); this.CprevU = new Uint8Array(256); this.CprevD = new Uint8Array(256); this.Ctype = new Array(256).fill(null);
      this.extI = new Uint8Array(32); this.extQ = new Uint8Array(32);
      this.extAI = new DataView(new ArrayBuffer(112)); this.extAQ = new DataView(new ArrayBuffer(112));
      this.forces = new Map();
      this.symbols = {};
      this.scanMs = 1; // 固定仿真步长，与估算的 SMW22 分开
      this.inputBytes = new Uint8Array(this.extAI.buffer);
      this.outputBytes = new Uint8Array(this.extAQ.buffer);
      this.mode = 'STOP';
      this.fault = null;
      this.blocks = null;
      this.errors = ['尚未载入程序'];
      this.warnings = [];
      this.dataBlock = [];
      this.t = 0;
      this.edges = [];
      this.forStates = [];
      this.diag = []; // 诊断缓冲区（最新在前）
      this.powerOn(true);
    }

    /* ================= 载入 / 编译 ================= */
    load(parsed, opts = {}) {
      this.stop();
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const errors = [], warnings = [];
      for (const p of list) errors.push(...(p.errors || []));
      const blocks = [].concat(...list.map((p) => p.blocks || []));
      this.setTrace(null);
      this.dataBlock = [];
      this.symbols = Object.assign(Object.create(null), opts.symbols);
      this.Ttype.fill(null); this.Ctype.fill(null);
      this.edges = [];
      this.fastTimers = [];
      this.byKey = Object.create(null);
      const mains = blocks.filter((b) => b.kind === 'OB');
      if (mains.length !== 1) errors.push(mains.length ? '主程序（OB1）出现了 ' + mains.length + ' 次' : '没有主程序（OB1）');
      for (const b of blocks) {
        const key = b.kind + b.num;
        if (this.byKey[key]) errors.push(`${key} 重复定义（${this.byKey[key].name} 和 ${b.name}）`);
        this.byKey[key] = b;
        this.byKey['NAME:' + b.name.toUpperCase()] = b;
      }
      this.main = mains[0] || null;
      for (const b of blocks) if ((b.kind === 'SBR' || b.kind === 'INT') && b.num > 127) errors.push(`${b.kind}${b.num}（${b.name}）：编号超出 0~127`);
      for (const b of blocks) {
        b.code = [];
        b.localMap = Object.create(null);
        for (const v of b.locals || []) {
          b.localMap[v.name] = v;
          // MicroWIN 规则（2026-11-30 实测）：变量名不能长得像地址，如 T1、M0、VW10，否则整个程序编译失败
          const look = parseAddr(v.name);
          if (look && look.k !== 'const') errors.push(`${b.name}（${b.kind}${b.num}）：局部变量名「${v.name}」和地址同名，MicroWIN 不允许，请改名`);
        }
        b.ins.forEach((ins, idx) => {
          try { b.code.push({ fn: this.compileIns(b, ins), ins, idx }); }
          catch (e) {
            if (!(e instanceof CompileError)) throw e;
            const where = `${b.name}（${b.kind}${b.num}）程序段 ${ins.net} · ${ins.file ? ins.file + ' ' : ''}第 ${ins.line} 行「${ins.src}」：${e.message}`;
            // MicroWIN 下载来的程序 MicroWIN 已经编译通过：仿真器还没实现的指令先当空操作，照样能 RUN（警告里列出）
            // 下载的程序：任何单条指令编译不了都按空操作（保证能 RUN），全部列在警告里
            if (opts.lenient) warnings.push(where + '（按空操作执行）'); else errors.push(where);
            b.code.push({ fn: () => {}, ins, idx, invalid:true });
          }
        });
        try { this.link(b); } catch (e) { if (!(e instanceof CompileError)) throw e; errors.push(`${b.name}：${e.message}`); }
      }
      if (opts.dataBlock) {
        const d = S.parseDataBlock(opts.dataBlock);
        errors.push(...d.errors);
        this.dataBlock = d.items;
        for (const it of d.items) { try { this.dbItem(it, true); } catch (e) { errors.push(`数据块第 ${it.line} 行：${e.message}`); } }
      }
      if (this.edges.length > 1024) errors.push(`正/负跳变指令（EU/ED）共 ${this.edges.length} 个，超过上限 1024`);
      this.blocks = blocks;
      this.errors = errors;
      this.warnings = warnings;
      this.stats = this.usage();
      this.powerOn(true);
      if (opts.clear && !list.length) {
        this.errors = ['尚未载入程序'];
        this.statusWatch?.(0,0);
        return {errors:this.errors, warnings, stats:this.stats};
      }
      this.log(errors.length ? `载入程序：${errors.length} 个错误` : `载入程序：${this.stats.blocks} 个块，${this.stats.instructions} 条指令`, errors.length ? 'err' : 'info');
      if (warnings.length) this.log(`有 ${warnings.length} 条指令仿真器暂不支持，按空操作执行`, 'warn');
      return { errors, warnings, stats: this.stats };
    }

    usage() {
      const ops = {};
      let n = 0;
      for (const b of this.blocks || []) for (const i of b.ins) { ops[i.op] = (ops[i.op] || 0) + 1; n++; }
      return { blocks: (this.blocks || []).length, instructions: n, ops };
    }

    /** 跳转、FOR/NEXT、SCR 段配对 */
    link(b) {
      const lbl = Object.create(null), fors = [], scr = [];
      b.code.forEach((c, i) => {
        const op = c.ins.op;
        if (op === 'LBL') {
          if (lbl[c.ins.args[0]] !== undefined) fail(`第 ${c.ins.line} 行标号 ${c.ins.args[0]} 重复`);
          lbl[c.ins.args[0]] = i;
        }
        if (op === 'FOR') fors.push(i);
        if (op === 'NEXT') { const f = fors.pop(); if (f === undefined) fail(`第 ${c.ins.line} 行 NEXT 没有对应的 FOR`); b.code[f].next = i; c.forPc = f; }
        if (op === 'LSCR') scr.push(i);
        if (op === 'SCRE') { const s = scr.pop(); if (s === undefined) fail(`第 ${c.ins.line} 行 SCRE 没有对应的 LSCR`); b.code[s].end = i; for (let k = s + 1; k < i; k++) b.code[k].scr = s; c.scr = s; }
      });
      if (fors.length) fail('FOR 没有对应的 NEXT');
      if (scr.length) fail('LSCR 没有对应的 SCRE');
      b.code.forEach((c) => {
        if (c.ins.op === 'JMP') { const t = lbl[c.ins.args[0]]; if (t === undefined) fail(`JMP ${c.ins.args[0]} 找不到标号`); c.target = t; }
        if (c.ins.op === 'CSCRE') { if (c.scr === undefined) fail('CSCRE 不在 SCR 段内'); c.target = b.code[c.scr].end; }
      });
      // 编译期得到的目标写回闭包
      b.code.forEach((c) => { if (c.bind) c.bind(c, b); });
    }

    /* ---------- 操作数 ---------- */
    resolve(b, text) {
      let t = text.trim();
      if (t[0] === '#') t = t.slice(1);
      if (t[0] === '"' && t[t.length - 1] === '"') t = t.slice(1, -1);
      const lv = b && b.localMap && b.localMap[t];
      if (lv?.addr) return lv.addr;
      if (Object.hasOwn(this.symbols, t)) return this.symbols[t];
      return text.trim();
    }

    /** 编译一个操作数：t = bit/u8/i16/u16/i32/u32/f32，mode = r/w/rw */
    opnd(b, text, t, mode = 'r') {
      if (text === undefined) fail('操作数不够');
      const src = this.resolve(b, text);
      const a = parseAddr(src);
      if (!a) fail(`看不懂的操作数「${text}」` + (/^[^\d+\-&*'#]/.test(text) ? '（如果是符号名，请一起导入符号表）' : ''));
      const W = mode !== 'r';
      const cpu = this;
      if (a.k === 'const') {
        if (W) fail(`「${text}」是常数，不能作为输出`);
        if (t === 'bit') fail(`这里要位地址，「${text}」是常数`);
        if (t !== 'f32') {
          if (a.real) fail(`这里要整数，「${text}」是实数`);
          const [lo, hi] = RANGE[t];
          // 允许按位模式写的无符号常数（如 MOVW 16#FFFF）
          // 允许按位模式写的无符号常数（MOVW 16#FFFF）和负数（MOVD -100000）：-2^(n-1) ~ 2^n - 1
          if (a.v < lo || a.v > hi) { const bits = TSIZE[t] * 8; if (!(a.v >= -(2 ** (bits - 1)) && a.v < 2 ** bits)) fail(`常数 ${text} 超出范围`); }
        }
        const v = t === 'f32' ? Math.fround(a.v) : a.v;
        const dvc = new DataView(new ArrayBuffer(4));
        if (t !== 'f32') { wr(dvc, 0, TSIZE[t] === 4 ? 'u32' : TSIZE[t] === 2 ? 'u16' : 'u8', a.v < 0 ? a.v : a.v); }
        const val = t === 'f32' ? v : rd(dvc, 0, t);
        return { t, isConst: true, value: val, get: () => val, set: null, text };
      }
      if (a.k === 'adr') {
        if (t !== 'u32' && t !== 'i32') fail('取地址 & 只能用于双字');
        if (W) fail('取地址不能作为输出');
        const x = parseAddr(this.resolve(b, a.target));
        if (x && x.area === 'L') fail(`&${a.target}：MicroWIN 不允许对局部变量 L 区取地址（真机核对确认）`);
        if (!x || x.k !== 'mem' || !(x.area in PTR)) fail(`&${a.target}：只能对 I/Q/M/SM/V/S 的字节地址取地址`);
        const v = ((PTR[x.area] << 24) | x.byte) >>> 0;
        return { t, isConst: true, get: () => v, set: null, text };
      }
      if (a.k === 'bit') {
        if (t !== 'bit') fail(`这里要${t === 'f32' ? '实数' : '字节/字/双字'}地址，「${text}」是位地址`);
        this.checkRange(a.area, a.byte, 1, text);
        if (W) this.checkWrite(a.area, a.byte, text);
        return this.bitAcc(a.area, a.byte, a.bit, text);
      }
      if (a.k === 'T' || a.k === 'C') {
        if (a.n > 255) fail(`${text} 超出范围（0~255）`);
        const cur = a.k === 'T' ? this.Tcur : this.Ccur, bit = a.k === 'T' ? this.Tbit : this.Cbit;
        if (t === 'bit') return { t, get: () => bit[a.n], set: W ? (v) => { bit[a.n] = v ? 1 : 0; } : null, text };
        if (TSIZE[t] !== 2) fail(`${text} 的当前值是 16 位整数，这里要${TSIZE[t] === 4 ? '双字' : '字节'}`);
        return { t, get: () => (t === 'u16' ? cur[a.n] & 0xffff : cur[a.n]), set: W ? (v) => { cur[a.n] = v; } : null, text };
      }
      if (a.k === 'AC') {
        if (t === 'bit') fail('累加器不能当位地址用');
        const off = 4 * a.n + (4 - TSIZE[t]);
        return { t, get: () => rd(cpu.ac, off, t), set: (v) => wr(cpu.ac, off, t, v), text, isAC: true };
      }
      if (a.k === 'HC') {
        if (W) fail('高速计数器当前值 HC 只读');
        if (TSIZE[t] !== 4) fail('HC 是双整数');
        return { t, get: () => cpu.hc[a.n], set: null, text };
      }
      if (a.k === 'ind') {
        if (t === 'bit') fail('间接寻址不能用于位');
        const p = this.opnd(b, a.ptr, 'u32', 'r');
        if (!/^(VD|LD|AC)/i.test(this.resolve(b, a.ptr))) fail('指针只能放在 VD、LD 或 AC 里');
        const sz = TSIZE[t];
        const loc = () => {
          const v = p.get() >>> 0, area = PTR_INV[v >>> 24], off = v & 0xffffff;
          if (area === undefined) throw new Fault(`指针 ${a.ptr}=16#${v.toString(16).toUpperCase()} 不是有效地址`);
          const lim = area === 'L' ? 64 : cpu.sizes[area];
          if (off + sz > lim) throw new Fault(`指针 ${a.ptr} 指向 ${area}${off}，超出范围`);
          return area === 'L' ? [cpu.Ldv, off, cpu.Lb] : [cpu.dv[area], off, cpu.mem[area]];
        };
        return { t, get: () => { const [d, o] = loc(); return rd(d, o, t); }, set: (v) => { const [d, o] = loc(); wr(d, o, t, v); }, ref: () => { const [, o, buf] = loc(); return [buf, o]; }, text };
      }
      // 字节/字/双字
      if (t === 'bit') fail(`这里要位地址，「${text}」是${a.size === 1 ? '字节' : a.size === 2 ? '字' : '双字'}`);
      if (a.size !== TSIZE[t]) fail(`「${text}」是${{ 1: '字节', 2: '字', 4: '双字' }[a.size]}，这里要${{ 1: '字节', 2: '字', 4: '双字' }[TSIZE[t]]}${t === 'f32' ? '（实数）' : ''}`);
      this.checkRange(a.area, a.byte, a.size, text);
      if (W) this.checkWrite(a.area, a.byte, text, a.size);
      return this.memAcc(a.area, a.byte, t, text);
    }
    checkRange(area, byte, size, text) {
      const lim = this.sizes[area];
      if (byte + size > lim) fail(`「${text}」超出 ${this.cfg.cpu} 的 ${area} 区范围（${area} 区共 ${lim} 字节）`);
    }
    checkWrite(area, byte, text, size = 1) {
      if (area === 'I') fail(`不能写输入映像区「${text}」`);
      if (area === 'AI') fail(`不能写模拟量输入「${text}」`);
      if (area === 'SM' && (byte < 30 || (byte + size > 480 && byte <= 515) || (byte + size > 1000 && byte <= 1699))) fail(`SMB0~29、SMB480~515、SMB1000~1699 只读，不能写「${text}」`);
    }
    bitAcc(area, byte, bit, text) {
      const m = 1 << bit, cpu = this;
      if (area === 'L') return { t: 'bit', area, byte, bit, text, get: () => (cpu.Lb[byte] >> bit) & 1, set: (v) => { if (v) cpu.Lb[byte] |= m; else cpu.Lb[byte] &= ~m; } };
      const B = this.mem[area];
      return { t: 'bit', area, byte, bit, text, get: () => (B[byte] >> bit) & 1, set: (v) => { if (v) B[byte] |= m; else B[byte] &= ~m; } };
    }
    memAcc(area, off, t, text) {
      const cpu = this;
      if (area === 'L') return { t, text, get: () => rd(cpu.Ldv, off, t), set: (v) => wr(cpu.Ldv, off, t, v), ref: () => [cpu.Lb, off] };
      const d = this.dv[area], B = this.mem[area];
      return { t, text, get: () => rd(d, off, t), set: (v) => wr(d, off, t, v), ref: () => [B, off] };
    }
    bitBuf(area) { return area === 'L' ? this.Lb : this.mem[area]; }

    /* ---------- 状态位 ---------- */
    flags(z, ov, neg, div) {
      const s = this.mem.SM;
      s[1] = (s[1] & 0xf0) | (z ? 1 : 0) | (ov ? 2 : 0) | (neg ? 4 : 0) | (div ? 8 : 0);
      this.flagScan = this.scanCount; // 程序状态：真机只显示本周期指令设的标志
    }
    setSM(byte, bit, v) { const s = this.mem.SM; if (v) s[byte] |= 1 << bit; else s[byte] &= ~(1 << bit); }

    /* ================= 指令编译 ================= */
    compileIns(b, ins) {
      const cpu = this, op = ins.op, A = ins.args;
      const n = (k) => { if (A.length !== k) fail(`${op} 要 ${k} 个操作数，这里有 ${A.length} 个`); };
      const o = (i, t, mode) => this.opnd(b, A[i], t, mode);
      const top = (c) => c.s & 1;
      const setTop = (c, v) => { c.s = (c.s & ~1) | (v ? 1 : 0); };
      let m;

      /* ---- 位逻辑 ---- */
      const BITOP = { LD: 'LD', LDI: 'LD', LDN: 'LDN', LDNI: 'LDN', A: 'A', AI: 'A', AN: 'AN', ANI: 'AN', O: 'O', OI: 'O', ON: 'ON', ONI: 'ON' };
      if (BITOP[op]) {
        n(1);
        const x = o(0, 'bit'), g = x.get;
        switch (BITOP[op]) {
          case 'LD': return (c) => { c.s = (c.s << 1) | g(); };
          case 'LDN': return (c) => { c.s = (c.s << 1) | (g() ^ 1); };
          case 'A': return (c) => { c.s &= ~1 | g(); };
          case 'AN': return (c) => { c.s &= ~1 | (g() ^ 1); };
          case 'O': return (c) => { c.s |= g(); };
          case 'ON': return (c) => { c.s |= g() ^ 1; };
        }
      }
      switch (op) {
        case 'NOT': n(0); return (c) => { c.s ^= 1; };
        case 'ALD': n(0); return (c) => { c.s = ((c.s >>> 1) & ~1) | (c.s & (c.s >>> 1) & 1); };
        case 'OLD': n(0); return (c) => { c.s = ((c.s >>> 1) & ~1) | ((c.s | (c.s >>> 1)) & 1); };
        case 'LPS': n(0); return (c) => { c.s = (c.s << 1) | (c.s & 1); };
        case 'LRD': n(0); return (c) => { c.s = (c.s & ~1) | ((c.s >>> 1) & 1); };
        case 'LPP': n(0); return (c) => { c.s = c.s >>> 1; };
        case 'LDS': { n(1); const k = +A[0]; if (!(k >= 1 && k <= 31)) fail('LDS 的参数 1~31'); return (c) => { c.s = (c.s << 1) | ((c.s >>> k) & 1); }; }
        case 'AENO': n(0); return (c) => { c.s &= ~1 | c.eno; };
        case 'NOP': return () => {};
        case 'EU': case 'ED': {
          n(0);
          // 真机实测：首次扫描时条件已经是 1，EU 不触发 → 边沿存储第一次执行时取当前值（-1 = 还没执行过）
          const st = { prev: -1 };
          this.edges.push(st);
          const up = op === 'EU';
          return (c) => { const v = c.s & 1; const p = st.prev < 0 ? v : st.prev; const r = up ? v && !p : !v && p; st.prev = v; setTop(c, r); };
        }
        case '=': case '=I': {
          n(1);
          const x = o(0, 'bit', 'w'), s = x.set;
          return (c) => s(c.s & 1);
        }
        case 'S': case 'SI': case 'R': case 'RI': {
          n(2);
          const setv = op[0] === 'S' ? 1 : 0;
          const cnt = o(1, 'u8');
          const a = parseAddr(this.resolve(b, A[0]));
          if (a && (a.k === 'T' || a.k === 'C')) {
            if (setv) fail('不能对定时器/计数器置位');
            const T = a.k === 'T';
            return (c) => {
              if (!(c.s & 1)) return;
              const k = cnt.get();
              for (let i = a.n; i < Math.min(256, a.n + k); i++) {
                if (T) { c.Tcur[i] = 0; c.Tbit[i] = 0; c.Ten[i] = 0; c.Trun[i] = 0; }
                else { c.Ccur[i] = 0; c.Cbit[i] = 0; }
              }
            };
          }
          const x = o(0, 'bit', 'w');
          if (cnt.isConst) {
            const k = cnt.value;
            if (k < 1 || k > 255) fail('位数 N 要 1~255');
            if (x.byte * 8 + x.bit + k > (x.area === 'L' ? 64 : this.sizes[x.area]) * 8) fail('置位/复位的位数超出区域范围');
          }
          if (cnt.isConst && cnt.value === 1) { const s = x.set; return (c) => { if (c.s & 1) s(setv); }; }
          return (c) => {
            if (!(c.s & 1)) return;
            const B = c.bitBuf(x.area), k = cnt.get(), p0 = x.byte * 8 + x.bit;
            for (let i = 0; i < k; i++) { const p = p0 + i, by = p >> 3; if (by >= B.length) throw new Fault(`${op} ${A[0]}, ${k} 超出区域范围`); if (setv) B[by] |= 1 << (p & 7); else B[by] &= ~(1 << (p & 7)); }
          };
        }
        case 'SR': case 'RS': {
          n(1);
          const x = o(0, 'bit', 'w');
          const setDom = op === 'SR';
          return (c) => {
            const r = c.s & 1, s1 = (c.s >>> 1) & 1;
            let q = x.get();
            if (setDom) q = s1 ? 1 : r ? 0 : q; else q = r ? 0 : s1 ? 1 : q;
            x.set(q);
            c.s = c.s >>> 1; setTop(c, q);
          };
        }
      }

      /* ---- 比较 ---- */
      if ((m = op.match(/^(LD|A|O)([BWDR])(==|=|<>|>=|<=|<|>)$/))) {
        n(2);
        const t = { B: 'u8', W: 'i16', D: 'i32', R: 'f32' }[m[2]];
        const x = o(0, t), y = o(1, t), gx = x.get, gy = y.get;
        const cmp = { '=': (p, q) => p === q, '==': (p, q) => p === q, '<>': (p, q) => p !== q, '>=': (p, q) => p >= q, '<=': (p, q) => p <= q, '<': (p, q) => p < q, '>': (p, q) => p > q }[m[3]];
        if (m[1] === 'LD') return (c) => { c.s = (c.s << 1) | (cmp(gx(), gy()) ? 1 : 0); };
        if (m[1] === 'A') return (c) => { if (!cmp(gx(), gy())) c.s &= ~1; };
        return (c) => { if (cmp(gx(), gy())) c.s |= 1; };
      }
      if (/^(LD|A|O)S(=|<>)$/.test(op)) fail('暂不支持字符串比较');

      /* ---- 定时器 ---- */
      if (op === 'TON' || op === 'TOF' || op === 'TONR') {
        n(2);
        const a = parseAddr(A[0]);
        if (!a || a.k !== 'T' || a.n > 255) fail(`${op} 的第一个操作数要定时器号 T0~T255`);
        const k = a.n, pt = o(1, 'i16');
        const isR = op === 'TONR';
        const inR = (k >= 0 && k <= 31) || (k >= 64 && k <= 95);
        if (isR !== inR) fail(`T${k} ${isR ? '不是保持型定时器号（TONR 用 T0~T31、T64~T95）' : '是保持型定时器号，TON/TOF 用 T32~T63、T96~T255'}`);
        const prev = this.Ttype[k];
        if (prev && prev !== op) fail(`T${k} 已经用作 ${prev}，不能再用作 ${op}`);
        this.Ttype[k] = op;
        const res = isR ? (k === 0 || k === 64 ? 1 : (k <= 4 || (k >= 65 && k <= 68)) ? 10 : 100) : (k === 32 || k === 96 ? 1 : (k <= 36 || (k >= 97 && k <= 100)) ? 10 : 100);
        this.Tres[k] = res;
        if (res < 100 && !this.fastTimers.includes(k)) this.fastTimers.push(k);
        // 100 ms 定时器：执行时补上「上次刷新以来」的 100 ms 数。
        // 真机实测：同一周期执行两次不会多加（第二次补 0）。被跳过不执行时会不会丢时间，第二轮核对。
        const tick = (c) => Math.floor((c.scanT - c.clockBase) / 100);
        const catchUp = (c) => { const n = tick(c), d = n - c.Tlast[k]; c.Tlast[k] = n; if (d > 0) c.Tcur[k] = Math.min(32767, c.Tcur[k] + d); };
        if (op === 'TON') return (c) => {
          const p = (c.Tpt[k] = pt.get());
          if (c.s & 1) {
            if (!c.Ten[k]) { c.Ten[k] = 1; c.Tcur[k] = 0; c.Tlast[k] = tick(c); c.Tbit[k] = p <= 0 ? 1 : 0; }
            else if (res === 100) { catchUp(c); c.Tbit[k] = c.Tcur[k] >= p ? 1 : 0; }
          } else { c.Ten[k] = 0; c.Tcur[k] = 0; c.Tbit[k] = 0; }
        };
        if (op === 'TONR') return (c) => {
          const p = (c.Tpt[k] = pt.get());
          if (c.s & 1) {
            if (!c.Ten[k]) { c.Ten[k] = 1; c.Tlast[k] = tick(c); }
            else if (res === 100) catchUp(c);
            if (res === 100 || c.Tcur[k] >= p) c.Tbit[k] = c.Tcur[k] >= p ? 1 : 0;
          } else c.Ten[k] = 0;
        };
        return (c) => { // TOF
          const p = (c.Tpt[k] = pt.get());
          if (c.s & 1) { c.Ten[k] = 1; c.Trun[k] = 0; c.Tcur[k] = 0; c.Tbit[k] = 1; return; }
          if (c.Ten[k]) { c.Ten[k] = 0; if (c.Tbit[k]) { c.Trun[k] = 1; c.Tcur[k] = 0; c.Tlast[k] = tick(c); } return; }
          if (c.Trun[k] && res === 100) {
            catchUp(c);
            if (c.Tcur[k] >= p) { c.Tcur[k] = p; c.Tbit[k] = 0; c.Trun[k] = 0; }
          }
        };
      }

      /* ---- 计数器 ---- */
      if (op === 'CTU' || op === 'CTD' || op === 'CTUD') {
        n(2);
        const a = parseAddr(A[0]);
        if (!a || a.k !== 'C' || a.n > 255) fail(`${op} 的第一个操作数要计数器号 C0~C255`);
        const k = a.n, pv = o(1, 'i16');
        if (this.Ctype[k]) fail(`C${k} 已经被另一条计数器指令使用（${this.Ctype[k]}）`);
        this.Ctype[k] = op;
        if (op === 'CTU') return (c) => {
          const r = c.s & 1, cu = (c.s >>> 1) & 1;
          if (r) { c.Ccur[k] = 0; c.Cbit[k] = 0; }
          else { if (cu && !c.CprevU[k] && c.Ccur[k] < 32767) c.Ccur[k]++; c.Cbit[k] = c.Ccur[k] >= pv.get() ? 1 : 0; }
          c.CprevU[k] = cu; c.s = c.s >>> 1; setTop(c, c.Cbit[k]);
        };
        if (op === 'CTD') return (c) => {
          const ld = c.s & 1, cd = (c.s >>> 1) & 1;
          if (ld) { c.Ccur[k] = pv.get(); c.Cbit[k] = 0; }
          else { if (cd && !c.CprevD[k] && c.Ccur[k] > 0) c.Ccur[k]--; c.Cbit[k] = c.Ccur[k] === 0 ? 1 : 0; }
          c.CprevD[k] = cd; c.s = c.s >>> 1; setTop(c, c.Cbit[k]);
        };
        return (c) => { // CTUD：栈 0=R、1=CD、2=CU
          const r = c.s & 1, cd = (c.s >>> 1) & 1, cu = (c.s >>> 2) & 1;
          if (r) { c.Ccur[k] = 0; c.Cbit[k] = 0; }
          else {
            if (cu && !c.CprevU[k]) c.Ccur[k] = c.Ccur[k] === 32767 ? -32768 : c.Ccur[k] + 1;
            if (cd && !c.CprevD[k]) c.Ccur[k] = c.Ccur[k] === -32768 ? 32767 : c.Ccur[k] - 1;
            c.Cbit[k] = c.Ccur[k] >= pv.get() ? 1 : 0;
          }
          c.CprevU[k] = cu; c.CprevD[k] = cd; c.s = c.s >>> 2; setTop(c, c.Cbit[k]);
        };
      }

      /* ---- 以下是方框指令：栈顶（EN）为 1 才执行 ---- */
      const box = (body) => (c) => { if (!(c.s & 1)) return; c.eno = 1; return body(c); };

      // 传送
      const MOV = { MOVB: 'u8', MOVW: 'u16', MOVD: 'u32', MOVR: 'f32' };
      if (MOV[op]) {
        n(2);
        const t = MOV[op];
        let x;
        try { x = o(0, t); } catch (e) { if (t === 'u16') x = o(0, 'i16'); else throw e; }
        const y = o(1, t, 'w'), g = x.get, s = y.set;
        return box(() => s(g()));
      }
      const BM = { BMB: 1, BMW: 2, BMD: 4 };
      if (BM[op]) {
        n(3);
        const t = { 1: 'u8', 2: 'u16', 4: 'u32' }[BM[op]], sz = BM[op];
        const x = o(0, t), y = o(1, t, 'w'), cnt = o(2, 'u8');
        if (!x.ref || !y.ref) fail('块传送的源和目标都要是存储器地址');
        return box((c) => {
          const k = cnt.get();
          if (k < 1) return;
          const [sb, so] = x.ref(), [db, dO] = y.ref();
          if (so + k * sz > sb.length || dO + k * sz > db.length) throw new Fault(`${op} 超出区域范围`);
          db.set(sb.slice(so, so + k * sz), dO);
        });
      }
      if (op === 'FILL') {
        n(3);
        const x = o(0, 'i16'), y = o(1, 'u16', 'w'), cnt = o(2, 'u8');
        if (!y.ref) fail('FILL 的目标要是存储器地址');
        return box((c) => {
          const v = x.get(), k = cnt.get(), [db, dO] = y.ref();
          if (dO + 2 * k > db.length) throw new Fault('FILL 超出区域范围');
          for (let i = 0; i < k; i++) { db[dO + 2 * i] = (v >> 8) & 0xff; db[dO + 2 * i + 1] = v & 0xff; }
        });
      }
      if (op === 'SWAP') { n(1); const y = o(0, 'u16', 'rw'); return box(() => { const v = y.get(); y.set(((v & 0xff) << 8) | (v >>> 8)); }); }

      // 整数 / 实数运算：STL 形式 OUT = OUT op IN1
      const ARITH = { '+I': ['i16', '+'], '-I': ['i16', '-'], '*I': ['i16', '*'], '/I': ['i16', '/'], '+D': ['i32', '+'], '-D': ['i32', '-'], '*D': ['i32', '*'], '/D': ['i32', '/'], '+R': ['f32', '+'], '-R': ['f32', '-'], '*R': ['f32', '*'], '/R': ['f32', '/'] };
      if (ARITH[op]) {
        n(2);
        const [t, f] = ARITH[op];
        const x = o(0, t), y = o(1, t, 'rw');
        const [lo, hi] = RANGE[t] || [];
        return box((c) => {
          const p = x.get(), q = y.get();
          if (t === 'f32') {
            if (f === '/' && p === 0) { c.flags(0, 0, 0, 1); c.eno = 0; return; }
            const r = Math.fround(f === '+' ? q + p : f === '-' ? q - p : f === '*' ? q * p : q / p);
            if (!isFinite(r)) { c.flags(0, 1, 0, 0); c.eno = 0; return; }
            y.set(r); c.flags(r === 0, 0, r < 0, 0); return;
          }
          if (f === '/' && p === 0) { c.flags(0, 0, 0, 1); c.eno = 0; return; }
          const r = f === '+' ? q + p : f === '-' ? q - p : f === '*' ? (t === 'i32' ? Number(BigInt(q) * BigInt(p)) : q * p) : Math.trunc(q / p);
          const ov = r < lo || r > hi;
          y.set(ov ? (t === 'i16' ? (r << 16) >> 16 : Number(BigInt.asIntN(32, BigInt(r)))) : r);
          const w = y.get();
          c.flags(w === 0, ov, w < 0, 0);
          if (ov) c.eno = 0;
        });
      }
      if (op === 'MUL') { n(2); const x = o(0, 'i16'), y = o(1, 'i32', 'rw'); return box((c) => { const r = x.get() * ((y.get() << 16) >> 16); y.set(r); c.flags(r === 0, 0, r < 0, 0); }); }
      if (op === 'DIV') {
        n(2); const x = o(0, 'i16'), y = o(1, 'i32', 'rw');
        return box((c) => {
          const d = x.get(), v = (y.get() << 16) >> 16;
          if (d === 0) { c.flags(0, 0, 0, 1); c.eno = 0; return; }
          const qq = Math.trunc(v / d), rr = v - qq * d;
          if (qq > 32767 || qq < -32768) { c.flags(0, 1, 0, 0); c.eno = 0; return; }
          y.set(((rr & 0xffff) << 16) | (qq & 0xffff)); c.flags(qq === 0, 0, qq < 0, 0);
        });
      }
      const INC = { INCB: ['u8', 1], INCW: ['i16', 1], INCD: ['i32', 1], DECB: ['u8', -1], DECW: ['i16', -1], DECD: ['i32', -1] };
      if (INC[op]) {
        n(1);
        const [t, d] = INC[op], y = o(0, t, 'rw'), [lo, hi] = RANGE[t];
        return box((c) => {
          const r = y.get() + d, ov = r < lo || r > hi;
          y.set(ov ? (d > 0 ? lo : hi) : r);
          const w = y.get(); c.flags(w === 0, ov, t !== 'u8' && w < 0, 0);
          if (ov) c.eno = 0;
        });
      }
      const RFN = { SQRT: Math.sqrt, LN: Math.log, EXP: Math.exp, SIN: Math.sin, COS: Math.cos, TAN: Math.tan };
      if (RFN[op]) {
        n(2); const x = o(0, 'f32'), y = o(1, 'f32', 'w'), fn = RFN[op];
        return box((c) => { const r = Math.fround(fn(x.get())); if (!isFinite(r)) { c.flags(0, 1, 0, 0); c.eno = 0; return; } y.set(r); c.flags(r === 0, 0, r < 0, 0); });
      }

      // 字逻辑：OUT = OUT op IN1
      if ((m = op.match(/^(AND|OR|XOR)([BWD])$/))) {
        n(2);
        const t = { B: 'u8', W: 'u16', D: 'u32' }[m[2]];
        const x = o(0, t), y = o(1, t, 'rw'), f = m[1];
        return box((c) => { const p = x.get(), q = y.get(); const r = (f === 'AND' ? p & q : f === 'OR' ? p | q : p ^ q) >>> 0; y.set(r); c.flags(y.get() === 0, 0, 0, 0); });
      }
      if ((m = op.match(/^INV([BWD])$/))) {
        n(1); const t = { B: 'u8', W: 'u16', D: 'u32' }[m[1]], y = o(0, t, 'rw');
        return box((c) => { y.set(~y.get() >>> 0); c.flags(y.get() === 0, 0, 0, 0); });
      }

      // 移位 / 循环：SLW OUT, N
      if ((m = op.match(/^(SL|SR|RL|RR)([BWD])$/))) {
        n(2);
        const t = { B: 'u8', W: 'u16', D: 'u32' }[m[2]], bits = TSIZE[t] * 8, f = m[1];
        const y = o(0, t, 'rw'), cnt = o(1, 'u8');
        const mask = bits === 32 ? 0xffffffff : (1 << bits) - 1;
        return box((c) => {
          let v = y.get() >>> 0, k = cnt.get(), last = 0;
          if (k === 0) return;
          if (f === 'SL' || f === 'SR') {
            if (k > bits) k = bits;
            for (let i = 0; i < k; i++) {
              if (f === 'SL') { last = (v >>> (bits - 1)) & 1; v = (v * 2) % 2 ** bits; } else { last = v & 1; v = v >>> 1; }
            }
          } else {
            k %= bits;
            for (let i = 0; i < k; i++) {
              if (f === 'RL') { last = (v >>> (bits - 1)) & 1; v = ((v * 2) % 2 ** bits) | last; } else { last = v & 1; v = (v >>> 1) | (last ? 2 ** (bits - 1) : 0); }
            }
            if (cnt.get() % bits === 0) last = (v >>> (bits - 1)) & 1;
          }
          y.set((v & mask) >>> 0); c.flags((v & mask) === 0, last, 0, 0);
        });
      }
      if (op === 'SHRB') {
        n(3);
        const d = o(0, 'bit'), sb = o(1, 'bit', 'w'), cnt = o(2, 'i16');
        return box((c) => {
          const N = cnt.get(), L = Math.abs(N);
          if (!L || L > 64) { c.eno = 0; return; }
          const B = c.bitBuf(sb.area), p0 = sb.byte * 8 + sb.bit;
          if ((p0 + L + 7) >> 3 > B.length) throw new Fault('SHRB 超出区域范围');
          const g = (p) => (B[p >> 3] >> (p & 7)) & 1, s = (p, v) => { if (v) B[p >> 3] |= 1 << (p & 7); else B[p >> 3] &= ~(1 << (p & 7)); };
          let out;
          if (N > 0) { out = g(p0 + L - 1); for (let i = L - 1; i > 0; i--) s(p0 + i, g(p0 + i - 1)); s(p0, d.get()); }
          else { out = g(p0); for (let i = 0; i < L - 1; i++) s(p0 + i, g(p0 + i + 1)); s(p0 + L - 1, d.get()); }
          c.setSM(1, 1, out);
        });
      }

      // 转换
      const CONV = { BTI: ['u8', 'i16'], ITB: ['i16', 'u8'], ITD: ['i16', 'i32'], DTI: ['i32', 'i16'], DTR: ['i32', 'f32'], ROUND: ['f32', 'i32'], TRUNC: ['f32', 'i32'] };
      if (CONV[op]) {
        n(2);
        const [ti, to] = CONV[op], x = o(0, ti), y = o(1, to, 'w');
        return box((c) => {
          let v = x.get();
          if (op === 'ROUND') v = Math.sign(v) * Math.round(Math.abs(v));
          if (op === 'TRUNC') v = Math.trunc(v);
          if (to !== 'f32') { const [lo, hi] = RANGE[to]; if (!(v >= lo && v <= hi)) { c.setSM(1, 1, 1); c.eno = 0; return; } }
          y.set(to === 'f32' ? Math.fround(v) : v);
          c.setSM(1, 1, 0);
        });
      }
      if (op === 'BCDI' || op === 'IBCD') {
        n(1); const y = o(0, 'u16', 'rw');
        return box((c) => {
          const v = y.get();
          if (op === 'BCDI') {
            const ds = [v >> 12, (v >> 8) & 15, (v >> 4) & 15, v & 15];
            if (ds.some((x) => x > 9)) { c.setSM(1, 6, 1); c.eno = 0; return; }
            y.set(ds[0] * 1000 + ds[1] * 100 + ds[2] * 10 + ds[3]); c.setSM(1, 6, 0);
          } else {
            const iv = (v << 16) >> 16;
            if (iv < 0 || iv > 9999) { c.setSM(1, 6, 1); c.eno = 0; return; }
            y.set(((iv / 1000) | 0) * 4096 + (((iv / 100) | 0) % 10) * 256 + (((iv / 10) | 0) % 10) * 16 + (iv % 10)); c.setSM(1, 6, 0);
          }
        });
      }
      if (op === 'SEG') {
        n(2); const x = o(0, 'u8'), y = o(1, 'u8', 'w');
        const P = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x67, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];
        return box(() => y.set(P[x.get() & 15]));
      }
      if (op === 'DECO') { n(2); const x = o(0, 'u8'), y = o(1, 'u16', 'w'); return box(() => y.set(1 << (x.get() & 15))); }
      if (op === 'ENCO') { n(2); const x = o(0, 'u16'), y = o(1, 'u8', 'w'); return box(() => { const v = x.get(); let i = 0; while (i < 16 && !((v >> i) & 1)) i++; y.set(i & 15); }); }

      /* ---- 程序控制 ---- */
      if (op === 'CALL') {
        if (!A.length) fail('CALL 缺少子程序');
        const tgt = this.resolve(b, A[0]).replace(/^"|"$/g, '');
        const blk = this.byKey[tgt.toUpperCase()] || this.byKey['NAME:' + tgt.toUpperCase()] || (/^\d+$/.test(tgt) ? this.byKey['SBR' + tgt] : null);
        // Modbus 从站库（MBUS_INIT / MBUS_SLAVE / MBUS_SERVER）：按手册行为直接执行，不跑库内部代码（smart-modbus.js）
        if (S.Modbus) {
          let native = null;
          try { native = S.Modbus.compile(this, b, blk ? blk.name : tgt, A.slice(1)); } catch (e) { fail(e.message); }
          if (native) return native;
        }
        if (!blk || blk.kind !== 'SBR') fail(`找不到子程序「${A[0]}」` + (/^(MBUS|MODBUS|USS|PID|MB)/i.test(tgt) ? '（这是库指令，仿真器暂不支持）' : ''));
        const params = blk.locals.filter((v) => v.sec !== 'temp');
        if (A.length - 1 !== params.length) fail(`${blk.name} 有 ${params.length} 个参数，这里给了 ${A.length - 1} 个`);
        const ins_ = [], outs = [];
        params.forEach((p, i) => {
          const t = PTYPE[p.type];
          if (!t) fail(`参数 ${p.name} 的类型 ${p.type} 暂不支持`);
          const actual = this.opnd(b, A[i + 1], t, p.sec === 'in' ? 'r' : p.sec === 'out' ? 'w' : 'rw');
          const formal = this.opnd(blk, p.addr, t, 'rw');
          if (p.sec !== 'out') ins_.push({ actual, formal });
          if (p.sec !== 'in') outs.push({ actual, formal });
        });
        return (c) => {
          if (!(c.s & 1)) return;
          if (c.depth >= c.depthLimit) throw new Fault(`子程序嵌套超过 ${c.depthLimit - c.depthBase} 层（调用 ${blk.name}）`);
          const vals = ins_.map((p) => p.actual.get());
          const sS = c.s, sB = c.Lb, sD = c.Ldv;
          const fr = c.frames[++c.depth];
          c.Lb = fr.b; c.Ldv = fr.dv;
          for (let i = 0; i < ins_.length; i++) ins_[i].formal.set(vals[i]);
          c.s = 1;
          c.callStack.push(blk.name);
          const r = c.execBlock(blk);
          c.callStack.pop();
          const ov = outs.map((p) => p.formal.get());
          c.depth--; c.Lb = sB; c.Ldv = sD; c.s = sS;
          for (let i = 0; i < outs.length; i++) outs[i].actual.set(ov[i]);
          if (r === STOPCPU) return STOPCPU;
        };
      }
      if (op === 'CRET' || op === 'CRETI') { n(0); return (c) => (c.s & 1 ? RET : undefined); }
      if (op === 'RET' || op === 'RETI') { n(0); return () => RET; }
      if (op === 'END') { n(0); if (b.kind !== 'OB') fail('END 只能用在主程序'); return (c) => (c.s & 1 ? ENDSCAN : undefined); }
      if (op === 'MEND') { n(0); return () => ENDSCAN; }
      if (op === 'STOP') { n(0); return (c) => { if (c.s & 1) { c.stopReason = `程序执行了 STOP 指令（${b.name} 第 ${ins.line} 行）`; return STOPCPU; } }; }
      if (op === 'WDR') { n(0); return (c) => { if (c.s & 1) c.icount = 0; }; }
      if (op === 'LBL') { n(1); return () => {}; }
      if (op === 'JMP') {
        n(1);
        const h = { target: 0 };
        const fn = (c) => (c.s & 1 ? h.target : undefined);
        fn.h = h;
        return this.bindable(fn, (cc) => { h.target = cc.target; });
      }
      if (op === 'FOR') {
        n(3);
        const ix = o(0, 'i16', 'w'), init = o(1, 'i16'), fin = o(2, 'i16');
        const h = { next: 0, final: 0 };
        return this.bindable((c) => {
          if (!(c.s & 1)) return h.next + 1;
          ix.set(init.get()); h.final = fin.get();
          if (ix.get() > h.final) return h.next + 1;
        }, (cc) => { h.next = cc.next; cc.forH = h; cc.ix = ix; });
      }
      if (op === 'NEXT') {
        n(0);
        const h = { pc: 0, H: null, ix: null };
        return this.bindable((c) => {
          const v = h.ix.get() + 1; h.ix.set(v);
          if (v <= h.H.final) return h.pc + 1;
        }, (cc, blk) => { const f = blk.code[cc.forPc]; h.pc = cc.forPc; h.H = f.forH; h.ix = f.ix; });
      }
      if (op === 'LSCR') {
        n(1);
        const x = o(0, 'bit', 'rw');
        if (x.area !== 'S') fail('LSCR 的操作数要 S 位');
        const h = { end: 0 };
        return this.bindable((c) => {
          if (!x.get()) return h.end;
          c.scr = x; c.s = (c.s << 1) | 1;
        }, (cc) => { h.end = cc.end; });
      }
      if (op === 'SCRT') {
        n(1);
        const x = o(0, 'bit', 'w');
        if (x.area !== 'S') fail('SCRT 的操作数要 S 位');
        return (c) => { if (c.s & 1) { x.set(1); if (c.scr && c.scr !== x) c.scr.set(0); } };
      }
      if (op === 'CSCRE') { n(0); const h = { t: 0 }; return this.bindable((c) => (c.s & 1 ? h.t : undefined), (cc) => { h.t = cc.target; }); }
      if (op === 'SCRE') { n(0); return (c) => { c.scr = null; }; }

      /* ---- 中断 ---- */
      if (op === 'ENI') { n(0); return (c) => { if (c.s & 1) c.eni = true; }; }
      if (op === 'DISI') { n(0); return (c) => { if (c.s & 1) c.eni = false; }; }
      if (op === 'ATCH') {
        n(2);
        const nm = A[0].replace(/^"|"$/g, '');
        const ev = o(1, 'u8');
        const find = () => this.byKey[nm.toUpperCase()] || this.byKey['NAME:' + nm.toUpperCase()] || this.byKey['INT' + nm.replace(/\D/g, '')];
        const blk = find();
        if (!blk || blk.kind !== 'INT') fail(`找不到中断程序「${A[0]}」`);
        return box((c) => c.attach(ev.get(), blk));
      }
      if (op === 'DTCH') { n(1); const ev = o(0, 'u8'); return box((c) => c.detach(ev.get())); }
      if (op === 'CEVNT') { n(1); return box(() => {}); }

      /* ---- 时钟 ---- */
      if (op === 'TODR' || op === 'TODW') {
        n(1);
        const x = o(0, 'u8', op === 'TODR' ? 'w' : 'r');
        if (!x.ref) fail('时钟缓冲区要是存储器地址（8 字节）');
        return box((c) => { const [B, off] = x.ref(); if (off + 8 > B.length) throw new Fault('时钟缓冲区超出范围'); if (op === 'TODR') c.readRTC(B, off); else c.writeRTC(B, off); });
      }

      /* ---- 库指令（按功能实现） ---- */
      if (op === 'SITR') {
        // Scale 库 S_ITR：IN, ISH, ISL, OSH, OSL, OUT —— OUT = (IN-ISL)×(OSH-OSL)/(ISH-ISL)+OSL
        n(6);
        const x = o(0, 'i16'), ish = o(1, 'i16'), isl = o(2, 'i16'), osh = o(3, 'f32'), osl = o(4, 'f32'), y = o(5, 'f32', 'w');
        return box((c) => {
          const d = ish.get() - isl.get();
          if (d === 0) { c.eno = 0; return; }
          y.set(Math.fround(((x.get() - isl.get()) * (osh.get() - osl.get())) / d + osl.get()));
        });
      }

      /* ---- 表格：TBL = TL（最大条数）、EC（实际条数）、数据 1..100（字，高字节在前） ---- */
      const rdW = (B, i) => (((B[i] << 8) | B[i + 1]) << 16) >> 16;
      const wrW = (B, i, v) => { B[i] = (v >> 8) & 0xff; B[i + 1] = v & 0xff; };
      if (op === 'ATT') {
        // ATT DATA, TBL：加到表尾；表满置 SM1.4
        n(2);
        const x = o(0, 'i16'), t = o(1, 'i16', 'rw');
        if (!t.ref) fail('ATT 的表格要是存储器地址');
        return box((c) => {
          const [B, p] = t.ref(), tl = rdW(B, p), ec = rdW(B, p + 2);
          if (ec < 0 || ec >= tl || ec >= 100) { c.setSM(1, 4, 1); c.eno = 0; return; }
          if (p + 6 + 2 * ec > B.length) throw new Fault('ATT 超出区域范围');
          wrW(B, p + 4 + 2 * ec, x.get()); wrW(B, p + 2, ec + 1); c.setSM(1, 4, 0);
        });
      }
      if (op === 'FIFO' || op === 'LIFO') {
        // FIFO TBL, DATA：取最早的一条，其余上移；LIFO 取最后一条；表空置 SM1.5
        n(2);
        const t = o(0, 'i16', 'rw'), y = o(1, 'i16', 'w');
        if (!t.ref) fail(`${op} 的表格要是存储器地址`);
        return box((c) => {
          const [B, p] = t.ref(), ec = rdW(B, p + 2);
          if (ec <= 0) { c.setSM(1, 5, 1); c.eno = 0; return; }
          if (p + 4 + 2 * ec > B.length) throw new Fault(`${op} 超出区域范围`);
          let v;
          if (op === 'FIFO') { v = rdW(B, p + 4); B.copyWithin(p + 4, p + 6, p + 4 + 2 * ec); } else v = rdW(B, p + 2 + 2 * ec);
          wrW(B, p + 2, ec - 1); y.set(v); c.setSM(1, 5, 0);
        });
      }
      if ((m = op.match(/^FND(=|<>|<|>)$/))) {
        // FND= TBL, PTN, INDX：TBL 指向 EC（不含 TL）；从 INDX 开始找，找到 INDX = 条目号，找不到 INDX = EC
        n(3);
        const t = o(0, 'i16'), ptn = o(1, 'i16'), ix = o(2, 'i16', 'rw');
        if (!t.ref) fail('FND 的表格要是存储器地址');
        const cmp = { '=': (p, q) => p === q, '<>': (p, q) => p !== q, '<': (p, q) => p < q, '>': (p, q) => p > q }[m[1]];
        return box((c) => {
          const [B, p] = t.ref(), ec = Math.min(100, Math.max(0, rdW(B, p))), v = ptn.get();
          let i = Math.max(0, ix.get());
          for (; i < ec; i++) {
            if (p + 4 + 2 * i > B.length) throw new Fault('FND 超出区域范围');
            if (cmp(rdW(B, p + 2 + 2 * i), v)) break;
          }
          ix.set(Math.min(i, ec));
        });
      }

      /* ---- 立即读写字节（仿真器里过程映像就是现场值） ---- */
      if (op === 'BIR' || op === 'BIW') { n(2); const x = o(0, 'u8'), y = o(1, 'u8', 'w'); return box(() => y.set(x.get())); }

      /* ---- 间隔定时器：BITIM OUT 记下当前毫秒数；CITIM IN, OUT 算出距 IN 过了多少毫秒 ---- */
      if (op === 'BITIM') { n(1); const y = o(0, 'u32', 'w'); return box((c) => y.set(Math.floor(c.scanT) >>> 0)); }
      if (op === 'CITIM') { n(2); const x = o(0, 'u32'), y = o(1, 'u32', 'w'); return box((c) => y.set((Math.floor(c.scanT) - x.get()) >>> 0)); }

      const LIB = /^(MBUS_|MB_|MODBUS|USS_|PN_|TCP_|TMAIL|GET$|PUT$|XMT$|RCV$|PID$|HSC$|HDEF$|PLS$)/;
      if (LIB.test(op)) fail(`仿真器暂不支持指令 ${op}（通信/PID/高速计数/表格类，后续版本逐步补上）`);
      fail(`仿真器暂不支持指令 ${op}`);
    }
    bindable(fn, bind) { this._pendingBind = bind; fn.bind_ = bind; return fn; }

    /* ================= 运行 ================= */
    powerOn(quiet) {
      this.stop();
      this.stopReason = null;
      this.flagScan = -1;
      this.scr = null;
      this.cur = null;
      // 系统块保持范围（V / M 字节）：断电再上电时保留原值（真机由超级电容 / 永久存储器保持）
      const kept = (this.retain || []).filter((r) => (r.area === 'V' || r.area === 'M') && this.mem[r.area]).map((r) => ({ r, data: this.mem[r.area].slice(r.start, r.start + r.count) }));
      for (const a in this.mem) this.mem[a].fill(0);
      for (const f of this.frames) f.b.fill(0);
      for (const arr of [this.Tcur, this.Tbit, this.Ten, this.Trun, this.Ccur, this.Cbit, this.CprevU, this.CprevD]) arr.fill(0);
      for (let i = 0; i < 16; i++) this.ac.setUint8(i, 0);
      this.hc.fill(0);
      for (const e of this.edges) e.prev = -1;
      this.Tlast.fill(0);
      this.stoppedAt = null;
      this.minScan = undefined; this.maxScan = 0; this.icount = 0;
      if (this.traceScan) this.traceScan.fill(-1);
      for (const c of this.stWatched || []) if (c && c.st) c.st.scan = -1;
      this.powerUp = true;
      this.clockBase = this.t - CLOCK_LEAD;
      for (const it of this.dataBlock) { try { this.dbItem(it, false); } catch (e) { /* 载入时已报 */ } }
      if (this.dataImage) this.mem.V.set(this.dataImage.subarray(0, Math.min(this.dataImage.length, this.mem.V.length))); // MicroWIN 下载的数据块（V 区初值）
      for (const k of kept) this.mem[k.r.area].set(k.data, k.r.start); // 保持范围最后恢复（优先于数据块初值）
      this.attached = new Map();
      this.intDue = {};
      this.eni = false;
      this.first = true;
      this.scanCount = 0;
      this.lastScanT = null;
      this.rtcBase = Date.now() - this.t;
      this.Lb = this.frames[0].b; this.Ldv = this.frames[0].dv;
      this.s = 0; this.eno = 1;
      this.mem.SM[2] = 0;
      this.fault = null;
      // SMB6 CPU ID（手册 D.8）：1 xxx c d 0 0，xxx = 型号代码；SMB7：本体数字量输入 / 输出字节数
      const CODE = { CR20s: 0, CR40s: 1, CR40: 1, CR60s: 2, CR60: 2, SR20: 3, ST20: 3, SR40: 4, ST40: 4, SR60: 5, ST60: 5, CR30s: 6, SR30: 7, ST30: 7 };
      const ci = S.HW.CPU[this.cfg.cpu];
      this.mem.SM[6] = 0x80 | ((CODE[this.cfg.cpu] || 0) << 4);
      this.mem.SM[7] = (Math.ceil(ci.di / 8) << 4) | Math.ceil(ci.dq / 8);
      // 真机录包（2026-11-30，ST20 + SB CM01）：SMB6 = 16#F0、SMB7 = 16#32，和手册公式不一样；其它型号待真机核对
      const MEAS = { ST20: [0xf0, 0x32] };
      if (MEAS[this.cfg.cpu]) [this.mem.SM[6], this.mem.SM[7]] = MEAS[this.cfg.cpu];
      // SMB8~SMB19 扩展模块 ID / 错误（手册 D.9）：按当前仿真组态初始化
      for (let n = 0; n < 6; n++) { const t = this.cfg.em[n]; this.mem.SM[8 + 2 * n] = t ? S.HW.emId(t) : 0xff; /* 真机：空槽 = 16#FF */ this.mem.SM[9 + 2 * n] = 0; }
      if (this.diag && !quiet) this.log('上电（暖启动）：非保持数据清零，CPU ' + this.cfg.cpu + (this.cfg.em.length ? ' + ' + this.cfg.em.join(' / ') : ''), 'info');
    }
    dbItem(it, check) {
      const a = parseAddr(it.addr);
      if (!a || a.area !== 'V') throw new Error('数据块地址要用 V 区：' + it.addr);
      if (a.k === 'bit') {
        this.checkRange(a.area, a.byte, 1, it.addr);
        if (it.values.length !== 1 || !/^[01]$/.test(it.values[0])) throw new Error('位初值只能填写 0 或 1');
        if (!check) this.bitAcc('V', a.byte, a.bit).set(+it.values[0]);
        return;
      }
      let off = a.byte;
      for (const raw of it.values) {
        const str = raw.match(/^'(.*)'$/);
        if (str) { for (const ch of str[1]) { if (off >= this.sizes.V) throw new Error('数据块超出 V 区'); if (!check) this.mem.V[off] = ch.charCodeAt(0) & 0xff; off++; } continue; }
        const p = parseAddr(raw);
        if (!p || p.k !== 'const') throw new Error('数据块值看不懂：' + raw);
        if (off + a.size > this.sizes.V) throw new Error('数据块超出 V 区：' + it.addr);
        const t = a.size === 1 ? 'u8' : a.size === 2 ? (p.v < 0 ? 'i16' : 'u16') : p.real ? 'f32' : p.v < 0 ? 'i32' : 'u32';
        if (!check) wr(this.dv.V, off, t, p.v);
        off += a.size;
      }
    }

    clearProgram() {
      this.stop('清除程序');
      this.dataImage = null;
      this.forces.clear();
      this.load([], {clear:true});
      this.log('已清除程序、数据块和强制点', 'warn');
    }
    run() {
      const deny = (msg) => { this.log('切换到 RUN 被拒绝：' + msg, 'err'); return { ok: false, msg }; };
      if (this.errors.length) return deny('程序有错误，不能切到 RUN：\n' + this.errors.slice(0, 5).join('\n'));
      if (!this.main) return deny('没有主程序');
      // 可选的硬件组态检查
      const hwErr = this.runCheck ? this.runCheck() : null;
      if (hwErr) { this.fault = hwErr; return deny('不能切到 RUN：' + hwErr); }
      if (this.mode !== 'RUN') {
        // STOP 时 RTC 仍运行。恢复时排除停机间隔，避免定时器和中断一次补齐。
        if (this.stoppedAt != null && this.lastScanT != null) {
          const gap = this.t - this.stoppedAt;
          this.clockBase += gap;
          for (const ev of Object.keys(this.intDue)) this.intDue[ev] += gap;
        }
        this.lastScanT = null;
        this.stoppedAt = null;
        this.mode = 'RUN'; this.first = true; this.nextScan = this.t;
        this.fault = null; this.stopReason = null; this.log('STOP → RUN', 'ok');
      }
      return { ok: true };
    }
    /** 诊断缓冲区：带 PLC 时钟的事件记录（最多 200 条） */
    log(msg, cls = 'info') {
      const d = new Date(this.rtcBase + this.t), p = (v, n = 2) => String(v).padStart(n, '0');
      this.diag.unshift({ n: (this.diagN = (this.diagN || 0) + 1), time: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`, msg, cls });
      if (this.diag.length > 200) this.diag.length = 200;
    }
    /** 程序状态：追踪某个块每条指令执行后的逻辑结果（只追踪一个块，开销很小） */
    setTrace(blk) {
      this.traceBlk = blk || null;
      this.traceReaders = null;
      if (!blk) this.traceScan = this.traceVal = this.traceContact = null;
      if (blk) {
        this.traceScan = new Float64Array(blk.code.length).fill(-1);
        this.traceVal = new Uint8Array(blk.code.length);
        this.traceContact = new Uint8Array(blk.code.length);
        // 记录触点执行时的值，后续指令覆盖同一地址时，梯形图仍反映当时的通断。
        this.traceReaders = blk.code.map(({ins,invalid}) => {
          if (!S.Status || invalid || !/^(?:A|O)(?:N?|[BWDR][<>=]{1,2})$/.test(ins.op)) return null;
          return S.Status.plan(this,blk,ins).contact;
        });
      }
    }
    stop(reason) {
      if (this.mode === 'RUN') this.log('RUN → STOP' + (reason ? '：' + reason : ''), /错误|故障|断电/.test(reason || '') ? 'err' : 'warn');
      if (this.mode === 'RUN') {
        this.stoppedAt = this.t;
        this.traceScan?.fill(-1);
        for (const c of this.stWatched || []) if (c?.st) c.st.scan = -1;
      }
      if (this.mb) S.Modbus?.reset(this);
      this.mode = 'STOP';
      if (reason) this.stopReason = reason;
      this.mem.Q.fill(0); this.extQ.fill(0);
      this.mem.AQ.fill(0); this.outputBytes.fill(0);
    }

    /** 推进仿真时间 dt 毫秒 */
    tick(dt) {
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError('仿真时间增量无效');
      const end = this.t + dt;
      if (!Number.isSafeInteger(Math.ceil(end))) throw new RangeError('仿真时间越界');
      const step = this.scanMs;
      if (!Number.isInteger(step) || step < 1 || step > 500) throw new RangeError('扫描周期应为 1 至 500 毫秒的整数');
      // 固定步长，含 RUN 起点。UI 调度器分批让出线程，不通过跳过扫描来限流。
      while (this.mode === 'RUN' && this.nextScan <= end + 1e-8) {
        this.t = this.nextScan;
        this.scan(this.t);
        this.nextScan += step;
      }
      this.t = end;
    }

    scan(t) {
      const p = this.lastScanT === null ? t : this.lastScanT;
      this.d1 = Math.floor(t) - Math.floor(p);
      this.d10 = Math.floor(t / 10) - Math.floor(p / 10);
      this.d100 = Math.floor(t / 100) - Math.floor(p / 100);
      this.lastScanT = t;
      this.scanT = t;
      // 1 ms / 10 ms 定时器在扫描开始时刷新
      for (const k of this.fastTimers) {
        const d = this.Tres[k] === 1 ? this.d1 : this.d10;
        if (!d) continue;
        const ty = this.Ttype[k];
        if (ty === 'TOF') {
          if (this.Trun[k]) { this.Tcur[k] = Math.min(32767, this.Tcur[k] + d); if (this.Tcur[k] >= this.Tpt[k]) { this.Tcur[k] = this.Tpt[k]; this.Tbit[k] = 0; this.Trun[k] = 0; } }
        } else if (this.Ten[k]) {
          this.Tcur[k] = Math.min(32767, this.Tcur[k] + d);
          this.Tbit[k] = this.Tcur[k] >= this.Tpt[k] ? 1 : 0;
        }
      }
      // 读输入
      const oldI0 = this.mem.I[0];
      this.mem.I.set(this.extI);
      this.mem.AI.set(this.inputBytes);
      this.applyForces('in');
      // 特殊存储器
      const SM = this.mem.SM;
      // 真机实测首次扫描 SMB0 = 2#01001011：SM0.0、SM0.1、SM0.3（上电后首次）、SM0.6（首次扫描为 1）
      const ck = t - this.clockBase;
      SM[0] = 1 | (this.first ? 2 : 0) | (this.first && this.powerUp ? 8 : 0) | ((ck % 60000) >= 30000 ? 16 : 0) | ((ck % 1000) >= 500 ? 32 : 0) | ((this.scanCount & 1) ? 0 : 64);
      // 扫描时间：按上一周期执行的指令条数估算真机耗时（真机实测 131 条指令的程序 SMW22 = 0）
      const est = Math.floor(0.15 + (this.icount || 0) * 0.0006);
      this.minScan = Math.min(this.minScan === undefined ? est : this.minScan, est); this.maxScan = Math.max(this.maxScan || 0, est);
      this.dv.SM.setUint16(22, est); this.dv.SM.setUint16(24, this.minScan); this.dv.SM.setUint16(26, this.maxScan);
      this.icount = 0;
      this.scanOps = 0;
      this.depth = 0; this.depthBase = 0; this.depthLimit = 8;
      this.callStack = ['MAIN'];
      this.Lb = this.frames[0].b; this.Ldv = this.frames[0].dv;
      try {
        // 中断：I0.0~I0.3 边沿（事件 0~7）、定时中断 0/1（事件 10/11，周期 SMB34/SMB35）
        if (this.eni && this.attached.size) {
          const nowI = this.mem.I[0];
          for (let bit = 0; bit < 4; bit++) {
            const a = (oldI0 >> bit) & 1, b = (nowI >> bit) & 1;
            if (a !== b && this.fireInt(bit * 2 + a) === STOPCPU) return this.stop(this.stopReason);
          }
          for (const ev of [10, 11]) {
            const blk = this.attached.get(ev);
            if (!blk) continue;
            const per = SM[ev === 10 ? 34 : 35];
            if (per < 1) continue;
            if (this.intDue[ev] === undefined) this.intDue[ev] = t + per;
            let k = 0;
            while (this.intDue[ev] <= t && k++ < 1000 && this.eni && this.attached.has(ev)) {
              this.intDue[ev] += per;
              if (this.fireInt(ev) === STOPCPU) return this.stop(this.stopReason);
            }
          }
        }
        this.s = 0; this.eno = 1;
        const r = this.execBlock(this.main);
        if (r === STOPCPU) { this.stop(this.stopReason); return; }
      } catch (e) {
        if (e instanceof Fault) {
          const c = this.cur ? this.cur.ins : null;
          this.fault = e.message + (c ? `（${this.callStack[this.callStack.length - 1]} 第 ${c.line} 行「${c.src}」）` : '');
          this.stop('运行错误：' + this.fault);
          return;
        }
        throw e;
      }
      this.first = false;
      this.powerUp = false;
      this.scanCount++;
      // 写输出
      this.extQ.set(this.mem.Q);
      this.outputBytes.set(this.mem.AQ);
      this.applyForces('out');
    }

    fireInt(ev) {
      const blk = this.attached.get(ev);
      if (!blk || !this.eni) return;
      const sS = this.s, sB = this.Lb, sD = this.Ldv, sDep = this.depth, sBase = this.depthBase, sLim = this.depthLimit, sEno = this.eno;
      this.depth = 12; this.depthBase = 12; this.depthLimit = 16;
      const fr = this.frames[12];
      this.Lb = fr.b; this.Ldv = fr.dv; this.s = 1; this.eno = 1;
      this.callStack.push(blk.name);
      const result = this.execBlock(blk);
      this.callStack.pop();
      this.s = sS; this.Lb = sB; this.Ldv = sD; this.depth = sDep; this.depthBase = sBase; this.depthLimit = sLim; this.eno = sEno;
      return result;
    }
    attach(ev, blk) { this.attached.set(ev, blk); if (ev === 10 || ev === 11) delete this.intDue[ev]; }
    detach(ev) { this.attached.delete(ev); delete this.intDue[ev]; }

    execBlock(b) {
      const code = b.code, N = code.length;
      let pc = 0;
      while (pc < N) {
        // WDR 可以刷新程序的看门狗，不能重置仿真器每次扫描的执行上限。
        if (++this.icount > 2000000 || ++this.scanOps > 4000000) throw new Fault('扫描超时（看门狗）：请检查 JMP、FOR 或 WDR 循环');
        const c = code[pc];
        this.cur = c;
        const st = c.st, pre = st ? this.s & 1 : 0; // MicroWIN 程序状态监控（smart-status.js）
        const r = c.fn(this);
        if (st) this.statusCap(st, pre);
        if (b === this.traceBlk) {
          this.traceScan[pc] = this.scanCount;
          this.traceVal[pc] = this.s & 1;
          const readContact = this.traceReaders[pc];
          this.traceContact[pc] = readContact ? readContact() : this.traceVal[pc];
        }
        if (r === undefined) pc++;
        else if (r < 0) return r === RET ? 0 : r;
        else pc = r;
      }
      return 0;
    }

    readRTC(B, off) {
      const d = new Date(this.rtcBase + this.t);
      const bcd = (v) => ((v / 10) | 0) * 16 + (v % 10);
      const v = [d.getFullYear() % 100, d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), 0, d.getDay() + 1];
      v.forEach((x, i) => { B[off + i] = i === 6 ? 0 : bcd(x); });
    }
    writeRTC(B, off) {
      const un = (x) => (x >> 4) * 10 + (x & 15);
      const d = new Date(2000 + un(B[off]), un(B[off + 1]) - 1, un(B[off + 2]), un(B[off + 3]), un(B[off + 4]), un(B[off + 5]));
      if (!isNaN(d)) this.rtcBase = d.getTime() - this.t;
    }

    /* ================= 仿真输入与在线监控 ================= */
    setInput(addr, v) { const a = parseAddr(addr); if (!a || a.k !== 'bit' || a.area !== 'I' || a.byte >= this.extI.length) throw new Error('不是输入点：' + addr); if (v) this.extI[a.byte] |= 1 << a.bit; else this.extI[a.byte] &= ~(1 << a.bit); }
    getOutput(addr) { const a = parseAddr(addr); if (!a || a.k !== 'bit' || a.area !== 'Q' || a.byte >= this.extQ.length) throw new Error('不是输出点：' + addr); return (this.extQ[a.byte] >> a.bit) & 1; }
    /** 电流回路（两线制变送器）接到模拟量输入：按系统块组态换算。组态成电压量程时真机读数不对 → 给 32767（上溢）并记诊断 */
    setAIcurrent(addr, mA) {
      if (!Number.isFinite(mA)) throw new RangeError('电流值无效');
      const cfg = this.aiCfg && this.aiCfg[addr.toUpperCase()];
      if (cfg && cfg.type === 'V') {
        if (!this.aiWarned) this.aiWarned = {};
        if (!this.aiWarned[addr]) { this.aiWarned[addr] = 1; this.log(`${addr} 在系统块里组态为电压（${cfg.range}），接的却是电流回路，读数无效（上溢 32767）`, 'warn'); }
        return this.setAI(addr, mA > 0.1 ? 32767 : 0);
      }
      return this.setAI(addr, (mA / 20) * S.AI_FULL);
    }
    setAI(addr, v) { if (!Number.isFinite(v)) throw new RangeError('模拟量无效'); const a = parseAddr(addr); if (!a || a.area !== 'AI') throw new Error('不是模拟量输入：' + addr); this.extAI.setInt16(a.byte, Math.max(-32768, Math.min(32767, Math.round(v)))); }
    getAQ(addr) { const a = parseAddr(addr); if (!a || a.area !== 'AQ') throw new Error('不是模拟量输出：' + addr); return this.extAQ.getInt16(a.byte); }

    /** 读任意地址；fmt = 'real' 时双字按实数显示 */
    watchAddress(addr) {
      const a = parseAddr(this.resolve(null, addr));
      if (a && (a.k === 'bit' || a.k === 'mem')) this.checkRange(a.area, a.byte, a.size || 1, addr);
      if (a && (a.k === 'T' || a.k === 'C') && a.n > 255) throw new RangeError('地址超出范围：' + addr);
      return a;
    }
    peek(addr, fmt) {
      const a = this.watchAddress(addr);
      if (!a) throw new Error('看不懂的地址：' + addr);
      if (a.k === 'bit') return (this.bitBuf(a.area)[a.byte] >> a.bit) & 1;
      if (a.k === 'T') return { bit: this.Tbit[a.n], cur: this.Tcur[a.n] };
      if (a.k === 'C') return { bit: this.Cbit[a.n], cur: this.Ccur[a.n] };
      if (a.k === 'AC') return fmt === 'real' ? this.ac.getFloat32(4 * a.n) : this.ac.getInt32(4 * a.n);
      if (a.k === 'HC') return this.hc[a.n];
      if (a.k === 'mem') {
        const d = a.area === 'L' ? this.frames[0].dv : this.dv[a.area];
        const t = a.size === 1 ? 'u8' : a.size === 2 ? 'i16' : fmt === 'real' ? 'f32' : 'i32';
        return rd(d, a.byte, t);
      }
      throw new Error('不能监控：' + addr);
    }
    /** 在线写入（相当于 MicroWIN 状态表“写入”） */
    poke(addr, v, fmt) {
      const a = this.watchAddress(addr);
      if (!Number.isFinite(v) && typeof v !== 'boolean') throw new RangeError('数值无效');
      if (!a) throw new Error('看不懂的地址：' + addr);
      if (a.area === 'SM') this.checkWrite(a.area,a.byte,addr,a.size);
      if (a.k === 'AC') { wr(this.ac,4*a.n,fmt==='real'?'f32':'i32',v); return; }
      if (a.k === 'bit') { const B = this.bitBuf(a.area); if (v) B[a.byte] |= 1 << a.bit; else B[a.byte] &= ~(1 << a.bit); return; }
      if (a.k === 'T') { this.Tcur[a.n] = v; return; }
      if (a.k === 'C') { this.Ccur[a.n] = v; return; }
      if (a.k === 'mem') { const t = a.size === 1 ? 'u8' : a.size === 2 ? 'i16' : fmt === 'real' ? 'f32' : 'i32'; wr(a.area === 'L' ? this.frames[0].dv : this.dv[a.area], a.byte, t, v); return; }
      throw new Error('不能写入：' + addr);
    }
    /** 强制 I/Q 点（相当于 MicroWIN 强制）；v = null 取消 */
    force(addr, v) {
      const a = this.watchAddress(addr);
      if (!a || a.k !== 'bit' || (a.area !== 'I' && a.area !== 'Q')) throw new Error('只能强制 I/Q 位：' + addr);
      if (v === null || v === undefined) this.forces.delete(addr.toUpperCase()); else this.forces.set(addr.toUpperCase(), { ...a, v: v ? 1 : 0 });
    }
    applyForces(dir) {
      for (const f of this.forces.values()) {
        const tgt = dir === 'in' ? (f.area === 'I' ? [this.mem.I] : []) : f.area === 'Q' ? [this.mem.Q, this.extQ] : [];
        for (const B of tgt) { if (f.v) B[f.byte] |= 1 << f.bit; else B[f.byte] &= ~(1 << f.bit); }
      }
    }
    status() {
      return { mode: this.mode, fault: this.fault, stopReason: this.stopReason, scans: this.scanCount, t: this.t, errors: this.errors, forced: this.forces.size };
    }
  }

  // link() 里用到 c.bind：把 bindable 的回调挂到 code 项上
  const origLink = CPU.prototype.link;
  CPU.prototype.link = function (b) {
    for (const c of b.code) if (c.fn && c.fn.bind_) c.bind = c.fn.bind_;
    return origLink.call(this, b);
  };

  S.CPU = CPU;
  S.Fault = Fault;
})();
