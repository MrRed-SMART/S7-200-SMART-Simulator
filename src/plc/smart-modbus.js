/* S7-200 SMART 仿真 · Modbus 从站库（MBUS_INIT / MBUS_SLAVE = RTU，MBUS_SERVER = TCP）
 * 依据：S7-200 SMART 系统手册 V2.7 10.2 / 10.3.3 / 10.4.3
 * 做法：程序里调用这三个库子程序时，不跑库里面的自由口 / 开放式通信代码，直接按手册的行为执行（高层仿真）：
 *   MBUS_INIT(Mode, Addr, Baud, Parity, Port, Delay, MaxIQ, MaxAI, MaxHold, HoldStart, Done, Error)
 *   MBUS_SLAVE(Done, Error)                          每个周期处理一条主站请求
 *   MBUS_SERVER(Connect, IP_Port, MaxIQ, MaxAI, MaxHold, HoldStart, Done, Error)
 * 地址映射（手册 10.2）：0xxxx 线圈 = Q，1xxxx 触点 = I，3xxxx 输入寄存器 = AIW，4xxxx 保持寄存器 = HoldStart 起的 V 字
 * 内置虚拟主站在内存中传输 RTU 与 TCP 请求。
 */
(function () {
  const S = (window.XD = window.XD || {}).SMART = window.XD.SMART || {};

  const RTU_BAUD = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
  const SIG = {
    MBUS_INIT: [['Mode', 'u8'], ['Addr', 'u8'], ['Baud', 'u32'], ['Parity', 'u8'], ['Port', 'u8'], ['Delay', 'u16'], ['MaxIQ', 'u16'], ['MaxAI', 'u16'], ['MaxHold', 'u16'], ['HoldStart', 'u32'], ['Done', 'bit', 'w'], ['Error', 'u8', 'w']],
    MBUS_SLAVE: [['Done', 'bit', 'w'], ['Error', 'u8', 'w']],
    MBUS_SERVER: [['Connect', 'bit'], ['IP_Port', 'u16'], ['MaxIQ', 'u16'], ['MaxAI', 'u16'], ['MaxHold', 'u16'], ['HoldStart', 'u32'], ['Done', 'bit', 'w'], ['Error', 'u8', 'w']],
  };

  function state(cpu) {
    if (!cpu.mb) cpu.mb = { rtu: { on: false }, tcp: { on: false }, q: { rtu: [], tcp: [] }, log: [] };
    return cpu.mb;
  }
  function reset(cpu) {
    const m=cpu.mb;
    if (!m) return;
    // 旧 CPU 的挂起请求不能在另一个程序的下次扫描里执行。
    for (const queue of Object.values(m.q)) {
      for (const req of queue.splice(0)) req.finish(null);
    }
    if (m.tcp.on) (cpu.onModbusTcp || S.Modbus.onTcp)?.({on:false});
    cpu.mb = null;
  }
  function note(cpu, msg) { const m = state(cpu); m.log.unshift({ t: Date.now(), msg }); if (m.log.length > 100) m.log.length = 100; }

  /** HoldStart 指针（&VBx）→ V 区字节偏移；不是 V 区返回 -1 */
  function holdOffset(ptr) { return (ptr >>> 24) === 0x08 ? ptr & 0xffffff : -1; }

  /** 处理一条请求 PDU（功能码 + 数据），返回应答 PDU；cfg = { maxIQ, maxAI, maxHold, hold } */
  function process(cpu, cfg, pdu) {
    const fc = pdu[0], dv = new DataView(pdu.buffer, pdu.byteOffset, pdu.byteLength);
    const ex = (code) => new Uint8Array([fc | 0x80, code]);
    if (fc === 7) return ex(1);
    if (pdu.length < 5) return ex(3);
    const addr = dv.getUint16(1), n = pdu.length >= 5 ? dv.getUint16(3) : 0;
    const Q = cpu.mem.Q, I = cpu.mem.I, V = cpu.mem.V, AI = cpu.mem.AI;
    const getBit = (B, i) => (B[i >> 3] >> (i & 7)) & 1;
    const setBit = (B, i, v) => { if (v) B[i >> 3] |= 1 << (i & 7); else B[i >> 3] &= ~(1 << (i & 7)); };
    const bits = (B, lim) => {
      if (n < 1 || n > 2000) return ex(3);
      if (addr + n > lim) return ex(2);
      const out = new Uint8Array(2 + Math.ceil(n / 8)); out[0] = fc; out[1] = out.length - 2;
      for (let k = 0; k < n; k++) if (getBit(B, addr + k)) out[2 + (k >> 3)] |= 1 << (k & 7);
      return out;
    };
    const words = (get, lim) => {
      if (n < 1 || n > 125) return ex(3);
      if (addr + n > lim) return ex(2);
      const out = new Uint8Array(2 + 2 * n); out[0] = fc; out[1] = 2 * n;
      const od = new DataView(out.buffer);
      for (let k = 0; k < n; k++) od.setUint16(2 + 2 * k, get(addr + k));
      return out;
    };
    const hv = (i) => cfg.hold + 2 * i;
    switch (fc) {
      case 1: return bits(Q, cfg.maxIQ);
      case 2: return bits(I, cfg.maxIQ);
      case 3: return words((i) => (V[hv(i)] << 8) | V[hv(i) + 1], cfg.maxHold);
      case 4: return words((i) => (AI[2 * i] << 8) | AI[2 * i + 1], cfg.maxAI);
      case 5: {
        if (addr >= cfg.maxIQ) return ex(2);
        if (n !== 0xff00 && n !== 0) return ex(3);
        setBit(Q, addr, n === 0xff00); if (cpu.extQ) setBit(cpu.extQ, addr, n === 0xff00);
        return pdu.slice(0, 5);
      }
      case 6: {
        if (addr >= cfg.maxHold) return ex(2);
        V[hv(addr)] = n >> 8; V[hv(addr) + 1] = n & 0xff;
        return pdu.slice(0, 5);
      }
      case 15: {
        const bc = pdu[5];
        if (n < 1 || n > 1968 || bc !== Math.ceil(n / 8) || pdu.length < 6 + bc) return ex(3);
        if (addr + n > cfg.maxIQ) return ex(2);
        for (let k = 0; k < n; k++) { const v = (pdu[6 + (k >> 3)] >> (k & 7)) & 1; setBit(Q, addr + k, v); if (cpu.extQ) setBit(cpu.extQ, addr + k, v); }
        return pdu.slice(0, 5);
      }
      case 16: {
        const bc = pdu[5];
        if (n < 1 || n > 123 || bc !== 2 * n || pdu.length < 6 + bc) return ex(3);
        if (addr + n > cfg.maxHold) return ex(2);
        for (let k = 0; k < n; k++) { V[hv(addr + k)] = pdu[6 + 2 * k]; V[hv(addr + k) + 1] = pdu[7 + 2 * k]; }
        return pdu.slice(0, 5);
      }
      default: return ex(1);
    }
  }

  /** 校验 MaxIQ / MaxAI / MaxHold / HoldStart；返回错误码（RTU 和 TCP 的码不同） */
  function checkCfg(cpu, p, tcp) {
    const off = holdOffset(p.HoldStart >>> 0);
    if (p.MaxIQ > 256) return { err: tcp ? 33 : 4 };
    if (p.MaxAI > 56) return { err: tcp ? 34 : 4 };
    if (p.MaxHold > 32767) return { err: tcp ? 35 : 4 };
    if (off < 0 || off + 2 * p.MaxHold > cpu.mem.V.length) return { err: tcp ? 36 : 1 };
    return { err: 0, cfg: { maxIQ: p.MaxIQ, maxAI: p.MaxAI, maxHold: p.MaxHold, hold: off } };
  }

  /** 主站发一条请求（虚拟主站），等下一个执行 MBUS_SLAVE / MBUS_SERVER 的周期回答；超时回 null（像从站不回话） */
  function request(cpu, chan, unit, pdu, timeoutMs = 1000) {
    if (cpu.mode !== 'RUN' || !['rtu','tcp'].includes(chan)) return Promise.resolve(null);
    const m = state(cpu), queue = m.q[chan];
    return new Promise((resolve) => {
      const req = { unit, pdu: new Uint8Array(pdu), done: false, finish(value) {
        if (req.done) return;
        req.done=true;
        clearTimeout(timer);
        resolve(value);
      }};
      queue.push(req);
      const timer=setTimeout(() => {
        const i = queue.indexOf(req);
        if (i >= 0) queue.splice(i, 1);
        req.finish(null);
      }, timeoutMs);
    });
  }
  function serve(cpu, chan, cfg, acceptUnit) {
    const q = state(cpu).q[chan];
    while (q.length) {
      const req = q.shift();
      if (req.done) continue;
      if (!acceptUnit(req.unit)) continue; // 不是发给本站的：真从站不回话，让主站超时
      const resp = process(cpu, cfg, req.pdu);
      req.finish(req.unit === 0 && chan === 'rtu' ? null : resp); // RTU 广播（站号 0）不回答
      return { served: true, err: resp[0] & 0x80 ? (chan === 'rtu' ? (resp[1] === 1 ? 8 : 9) : resp[1]) : 0 };
    }
    return { served: false, err: 0 };
  }

  /** CALL 编译时调用：是这三个库指令就返回本地实现，否则 null */
  function compile(cpu, b, name, args) {
    const key = String(name).toUpperCase();
    const sig = SIG[key];
    if (!sig) return null;
    if (args.length !== sig.length) throw new Error(`${key} 要 ${sig.length} 个参数，这里给了 ${args.length} 个`);
    const acc = sig.map(([, t, mode], i) => cpu.opnd(b, args[i], t, mode || 'r'));
    const P = (o) => { const r = {}; sig.forEach(([n], i) => { if (!sig[i][2]) r[n] = acc[i].get(); }); return r; };
    const out = (done, err) => { acc[sig.length - 2].set(done ? 1 : 0); if (done) acc[sig.length - 1].set(err & 0xff); };
    if (key === 'MBUS_INIT') return (c) => {
      if (!(c.s & 1)) return;
      const p = P(), m = state(c).rtu;
      if (p.Mode === 0) { m.on = false; note(c, 'MBUS_INIT：Modbus RTU 从站关闭（端口回到 PPI）'); out(1, 0); return; }
      let err = 0;
      if (p.Mode !== 1) err = 4;
      else if (p.Addr < 1 || p.Addr > 247) err = 3;
      else if (!RTU_BAUD.includes(p.Baud) || p.Parity > 2) err = 2;
      else if (p.Port > 1) err = 11;
      else if (p.Delay > 32767) err = 4;
      let cfg = null;
      if (!err) { const r = checkCfg(c, p, false); err = r.err; cfg = r.cfg; }
      if (!err) { Object.assign(m, { on: true, addr: p.Addr, baud: p.Baud, parity: p.Parity, port: p.Port, cfg }); note(c, `MBUS_INIT：RTU 从站 站号 ${p.Addr}，${p.Baud} bps，端口 ${p.Port}，保持寄存器 ${p.MaxHold} 个从 VB${cfg.hold} 起`); }
      else { m.on = false; note(c, `MBUS_INIT 出错：错误码 ${err}`); }
      out(1, err);
    };
    if (key === 'MBUS_SLAVE') return (c) => {
      if (!(c.s & 1)) return;
      const m = state(c).rtu;
      if (!m.on) { out(0, 0); return; }
      const r = serve(c, 'rtu', m.cfg, (u) => u === m.addr || u === 0);
      out(r.served, r.err);
    };
    if (key === 'MBUS_SERVER') return (c) => {
      if (!(c.s & 1)) return;
      const p = P(), m = state(c).tcp;
      const notify = c.onModbusTcp || S.Modbus.onTcp; // 可选的虚拟通道状态回调
      if (!p.Connect) { if (m.on) { m.on = false; note(c, 'MBUS_SERVER：断开（Connect = 0）'); if (notify) notify({ on: false }); out(1, 0); } else out(0, 0); return; }
      const sigNow = [p.IP_Port, p.MaxIQ, p.MaxAI, p.MaxHold, p.HoldStart].join(',');
      if (m.on && m.sig !== sigNow) { out(1, 38); return; } // 连接时改了输入
      if (!m.on) {
        const r = checkCfg(c, p, true);
        if (r.err) { out(1, r.err); return; }
        Object.assign(m, { on: true, port: p.IP_Port, cfg: r.cfg, sig: sigNow });
        note(c, `MBUS_SERVER：Modbus TCP 服务器 端口 ${p.IP_Port}，保持寄存器 ${p.MaxHold} 个从 VB${r.cfg.hold} 起`);
        if (notify) notify({ on: true, port: p.IP_Port });
        out(1, 0); return;
      }
      const r = serve(c, 'tcp', m.cfg, () => true);
      out(r.served, r.err);
    };
    return null;
  }

  /** Modbus 地址（00001 / 10001 / 30001 / 40001 起）→ { table, index, cpu: 对应的 CPU 地址 } */
  function parseAddress(a) {
    a = Number(a);
    if (!Number.isInteger(a)) return null;
    if (a >= 1 && a <= 9999) return { table: 0, index: a - 1, cpu: (cfg) => `Q${(a - 1) >> 3}.${(a - 1) & 7}` };
    if (a >= 10001 && a <= 19999) return { table: 1, index: a - 10001, cpu: () => `I${(a - 10001) >> 3}.${(a - 10001) & 7}` };
    if (a >= 30001 && a <= 39999) return { table: 3, index: a - 30001, cpu: () => `AIW${2 * (a - 30001)}` };
    if (a >= 40001 && a <= 49999) return { table: 4, index: a - 40001, cpu: (cfg) => (cfg ? `VW${cfg.hold + 2 * (a - 40001)}` : 'VW?') };
    if (a >= 400001 && a <= 465535) return { table: 4, index: a - 400001, cpu: (cfg) => (cfg ? `VW${cfg.hold + 2 * (a - 400001)}` : 'VW?') };
    return null;
  }
  /** 组一条请求 PDU：读 / 写 */
  function buildPdu(table, write, index, count, values) {
    const b = [];
    const w16 = (v) => b.push((v >> 8) & 0xff, v & 0xff);
    if (!write) { b.push({ 0: 1, 1: 2, 3: 4, 4: 3 }[table]); w16(index); w16(count); return new Uint8Array(b); }
    if (table === 0) {
      if (values.length === 1) { b.push(5); w16(index); w16(values[0] ? 0xff00 : 0); return new Uint8Array(b); }
      b.push(15); w16(index); w16(values.length); const by = Math.ceil(values.length / 8); b.push(by);
      for (let k = 0; k < by; k++) { let x = 0; for (let j = 0; j < 8; j++) if (values[8 * k + j]) x |= 1 << j; b.push(x); }
      return new Uint8Array(b);
    }
    if (table === 4) {
      if (values.length === 1) { b.push(6); w16(index); w16(values[0] & 0xffff); return new Uint8Array(b); }
      b.push(16); w16(index); w16(values.length); b.push(2 * values.length); values.forEach((v) => w16(v & 0xffff));
      return new Uint8Array(b);
    }
    return null; // 1xxxx / 3xxxx 只读
  }
  const EXC = { 1: '非法功能码', 2: '非法数据地址', 3: '非法数据值', 4: '从站设备故障' };

  S.Modbus = { compile, process, request, state, reset, parseAddress, buildPdu, EXC, SIG };
})();
