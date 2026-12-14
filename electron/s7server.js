// S7-200 SMART 仿真 · S7 通信服务（让 STEP 7-Micro/WIN SMART 直接连仿真器）
// 只管协议；PLC 的读写、启停、程序装载通过 adapter 交给仿真引擎（桌面版里在界面进程，离线测试里在 Node 里）。
//
// adapter（方法都可以是 async）：
//   info() → { cpu: 'ST20', order: '6ES7 288-1ST20-0AA1' }
//   mode() → 'RUN' | 'STOP'；run() → { ok, msg }；stop()
//   read(area, byte, n) → Uint8Array      area：I Q M V SM AI AQ T C S
//   write(area, byte, bytes)；writeBit(area, byte, bit, v)
//   loadBlock(type, num, bytes)            下载激活时调用：type 0x08 程序 / 0x0a 数据块 / 0x0b 系统块
//   log(msg)
'use strict';
const net = require('net');

const AREA = { 0x81: 'I', 0x82: 'Q', 0x83: 'M', 0x84: 'V', 0x05: 'SM', 0x06: 'AI', 0x07: 'AQ', 0x04: 'S', 0x1e: 'C', 0x1f: 'T', 0x1c: 'C', 0x1d: 'T' };

// 使用合成的仿真标识。型号取自当前组态，不携带真实设备序列号。
const MAX_BLOCK = 2 * 1024 * 1024;
const MAX_PENDING = 128;

class S7Session {
  constructor(server, sock) {
    this.srv = server; this.sock = sock; this.buf = Buffer.alloc(0);
    this.up = null; this.down = null; this.connected = false; this.waiting = 0; this.staged = new Map();
    sock.on('data', (d) => this.onData(d));
    sock.on('error', () => {});
  }
  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 4) {
      const L = this.buf.readUInt16BE(2);
      if (this.buf[0] !== 3 || L < 7 || L > 8192 || this.waiting >= MAX_PENDING) return this.sock.destroy();
      if (this.buf.length < L) break;
      const tpkt = this.buf.subarray(0, L); this.buf = this.buf.subarray(L);
      this.waiting++;
      this.srv.queue = this.srv.queue.then(() => {
        if (!this.sock.destroyed) return this.onTpkt(tpkt);
      }).catch(e => { this.srv.log('通信异常，已关闭本次会话。'+e.message); this.sock.destroy(); })
        .finally(() => { this.waiting--; });
    }
  }
  send(payload) { const h = Buffer.from([3, 0, 0, 0]); h.writeUInt16BE(4 + payload.length, 2); const f = Buffer.concat([h, payload]); if (this.srv.trace) this.srv.trace('→', this.sock.remotePort, f); this.sock.write(f); }
  async onTpkt(tp) {
    if (this.srv.trace) this.srv.trace('←', this.sock.remotePort, tp);
    const li = tp[4], code = tp[5] & 0xf0;
    if (5 + li > tp.length || (code === 0xe0 && li < 6)) return this.sock.destroy();
    if (code === 0xe0) { // COTP CR → CC：参数原样带回
      const srcRef = tp.readUInt16BE(8), ps = {};
      for (let o = 11; o + 1 < 5 + li;) { ps[tp[o]] = tp.subarray(o, o + 2 + tp[o + 1]); o += 2 + tp[o + 1]; }
      // 真机 CC 的参数顺序：c0（TPDU 大小）、c1、c2
      const params = Buffer.concat([0xc0, 0xc1, 0xc2].filter((k) => ps[k]).map((k) => ps[k]));
      const cc = Buffer.concat([Buffer.from([0, 0xd0, srcRef >> 8, srcRef & 0xff, 0x00, 0x01, 0x00]), params]);
      cc[0] = cc.length - 1;
      this.send(cc); return;
    }
    if (code === 0x80) { this.sock.end(); return; } // DR
    if (code !== 0xf0) return;
    const pdu = tp.subarray(5 + li);
    if (pdu.length < 10 || pdu[0] !== 0x32) return; // 空 DT
    const res = await this.srv.handle(pdu, this);
    if (!this.connected && pdu[1] === 1 && pdu[10] === 0xf0 && res?.[1] === 3) {
      this.connected = true;
      this.srv.onConnection?.(this);
    }
    if (res) this.send(Buffer.concat([Buffer.from([2, 0xf0, 0x80]), res]));
  }
}

class S7Server {
  constructor(adapter, opts = {}) { this.a = adapter; this.opts = opts; this.queue = Promise.resolve(); this.blocks = new Map(); this.sessions = new Set(); }
  log(m) { if (this.a.log) this.a.log(m); }
  listen(host, port = 102) {
    return new Promise((resolve, reject) => {
      const tcp = net.createServer((sock) => {
        if (!this.opts.accept?.(sock.remoteAddress) || this.sessions.size >= 12) return sock.destroy();
        const session = new S7Session(this,sock);
        this.sessions.add(session);
        sock.on('close', () => {
          this.sessions.delete(session);
          if (session.connected) this.onDisconnect?.(session);
        });
        sock.setNoDelay(true);
        sock.setKeepAlive(true,15000);
      });
      tcp.once('error', (e) => { try { tcp.close(); } catch (x) { /* 没开成 */ } reject(e); });
      tcp.listen(port, host, () => { this.tcp = tcp; tcp.on('error', (e) => this.log('监听出错：' + e.code)); this.log(`S7 服务已启动：${host}:${port}`); resolve(); });
    });
  }
  close() {
    if (this.tcp?.listening) this.tcp.close();
    for (const s of this.sessions) s.sock.destroy();
    this.clearBlocks();
  }
  clearBlocks() {
    this.blocks.clear();
    for (const session of this.sessions) {
      session.staged.clear();
      session.up = session.down = null;
    }
  }

  /* ---------- S7 报文组装 ---------- */
  ack(ref, par, dat = Buffer.alloc(0)) {
    const h = Buffer.from([0x32, 3, 0, 0, ref >> 8, ref & 0xff, 0, 0, 0, 0, 0, 0]);
    h.writeUInt16BE(par.length, 6); h.writeUInt16BE(dat.length, 8);
    return Buffer.concat([h, par, dat]);
  }
  err(ref, cls, code) { return Buffer.from([0x32, 2, 0, 0, ref >> 8, ref & 0xff, 0, 0, 0, 0, cls, code]); }
  userResp(ref, typeGrp, sub, seq, dat, last = 0) {
    const par = Buffer.from([0x00, 0x01, 0x12, 0x08, 0x12, 0x80 | (typeGrp & 0x0f), sub, seq, 0x00, last, 0x00, 0x00]);
    const h = Buffer.from([0x32, 7, 0, 0, ref >> 8, ref & 0xff, 0, 0, 0, 0]);
    h.writeUInt16BE(par.length, 6); h.writeUInt16BE(dat.length, 8);
    return Buffer.concat([h, par, dat]);
  }

  /* ---------- 处理一条 S7 请求 ---------- */
  async handle(pdu, sess) {
    const ros = pdu[1], ref = pdu.readUInt16BE(4), parLen = pdu.readUInt16BE(6), datLen = pdu.readUInt16BE(8);
    if (10+parLen+datLen > pdu.length || !parLen) return this.err(ref,0x81,0x04);
    const par = pdu.subarray(10, 10 + parLen), dat = pdu.subarray(10 + parLen, 10 + parLen + datLen);
    if (ros === 7) return this.userdata(ref, par, dat);
    if (ros !== 1) return null;
    const fn = par[0];
    switch (fn) {
      case 0xf0: return this.ack(ref, Buffer.from([0xf0, 0x01, 0x00, 0x01, 0x00, 0x01, 0x00, 0xf0])); // PDU 240，和真机一样
      case 0x04: return this.readVar(ref, par);
      case 0x05: return this.writeVar(ref, par, dat);
      case 0x1d: return this.startUpload(ref, par, sess);
      case 0x1e: return this.upload(ref, sess);
      case 0x1f: sess.up = null; return this.ack(ref, Buffer.from([0x1f]));
      case 0xfa: {
        const nm = fileName(par,8);
        if (!/^_0(?:8|[ABab])\d{5}[AP]$/.test(nm) || sess.staged.size>=8) return this.err(ref,0xd2,0x09);
        sess.down={name:nm,parts:[],size:0};
        return this.ack(ref,Buffer.from([0xfa]));
      }
      case 0xfb: {
        if (!sess.down || dat.length<=4 || dat.length-4+sess.down.size>MAX_BLOCK) {
          sess.down=null;
          return this.err(ref,0xd2,0x09);
        }
        sess.down.parts.push(Buffer.from(dat.subarray(4)));
        sess.down.size+=dat.length-4;
        return this.ack(ref,Buffer.from([0xfb]));
      }
      case 0xfc: {
        if (!sess.down?.size) return this.err(ref,0xd2,0x09);
        const body=Buffer.concat(sess.down.parts);
        sess.staged.set(blockKey(sess.down.name),{name:sess.down.name,body});
        sess.down=null;
        return this.ack(ref, Buffer.from([0xfc]));
      }
      case 0x28: return this.plcControl(ref, par, sess);
      case 0x29: await this.a.stop('MicroWIN 切换到 STOP'); this.log('MicroWIN：STOP'); return this.ack(ref, Buffer.from([0x29]));
      default: this.log(`未处理的功能码 ${fn.toString(16)}`); return this.err(ref, 0x81, 0x04);
    }
  }

  /* ---------- 读写变量 ---------- */
  async readVar(ref, par) {
    const n = par[1], out = [];
    if (!n || n>32 || par.length<2+12*n) return this.err(ref,0x81,0x04);
    for (let i = 0; i < n; i++) {
      const it = par.subarray(2 + 12 * i, 14 + 12 * i);
      const ts = it[3], cnt = it.readUInt16BE(4), area = it[8], bitAddr = (it[9] << 16) | (it[10] << 8) | it[11];
      const byte = bitAddr >> 3, bit = bitAddr & 7;
      const size = ts === 1 ? 1 : ts === 2 ? cnt : ts === 4 ? 2 * cnt : ts === 6 ? 4 * cnt : cnt;
      if (!size || size>8191) return this.err(ref,0x81,0x04);
      let data;
      try { data = await this.readArea(area, byte, size); } catch (e) { out.push(Buffer.from([0x05, 0x00, 0x00, 0x00])); continue; }
      if (ts === 1) { const v = (data[0] >> bit) & 1; out.push(Buffer.from([0xff, 0x03, 0x00, 0x01, v])); }
      else { const h = Buffer.from([0xff, 0x04, 0, 0]); h.writeUInt16BE(size * 8, 2); out.push(Buffer.concat([h, Buffer.from(data)])); }
      if (i < n - 1 && out[out.length - 1].length % 2) out.push(Buffer.from([0])); // 条目之间补齐到偶数
    }
    return this.ack(ref, Buffer.from([0x04, n]), Buffer.concat(out));
  }
  async readArea(area, byte, n) {
    if (area === 0x03) return this.sysInfo(byte, n); // 200 系统信息区
    const ar = AREA[area];
    if (!ar) throw new Error('未知区域 ' + area);
    if (ar === 'SM' && byte + n > 1000) { // SM1000 起：硬件标识（订货号、固件）
      const base = Buffer.from(await this.a.read('SM', byte, n));
      const id = await this.identity();
      for (let k = 0; k < n; k++) { const o = byte + k - 1000; if (o >= 0 && o < id.length) base[k] = id[o]; }
      return base;
    }
    return this.a.read(ar, byte, n);
  }
  async identity() {
    const inf = await this.a.info(), id = Buffer.alloc(222);
    id.writeUInt16BE(42,0);
    id.write((inf.order || '6ES7 288-1ST20-0AA1').padEnd(19).slice(0,19),2,'latin1');
    id.write('SIM-0000000001'.padEnd(17),21,'latin1');
    id.writeUInt16BE(4,38);
    id.set([86,2,8,0],40);
    id.writeUInt16BE(1,48);
    if (inf.sbOrder) {
      id.writeUInt16BE(42,50);
      id.write(inf.sbOrder.padEnd(37).slice(0,37),52,'latin1');
      id.writeUInt16BE(2,89);
    }
    id.writeUInt16BE(4,100);
    return id;
  }
  async sysInfo(byte, n) {
    const inf = await this.a.info(), img = Buffer.alloc(2048);
    if (byte+n>img.length) throw new Error("超出系统信息区");
    Buffer.from(('CPU ' + inf.cpu).padEnd(16), 'latin1').copy(img, 0);
    img.writeUInt16BE(1, 186);
    img[483] = (await this.a.mode()) === 'RUN' ? 1 : 0; // MicroWIN 靠这个字节显示 RUN / STOP
    return img.subarray(byte, byte + n);
  }
  async writeVar(ref, par, dat) {
    const n = par[1], rc = [];
    if (!n || n>32 || par.length<2+12*n) return this.err(ref,0x81,0x04);
    let o = 0;
    for (let i = 0; i < n; i++) {
      const it = par.subarray(2 + 12 * i, 14 + 12 * i), area = it[8], bitAddr = (it[9] << 16) | (it[10] << 8) | it[11];
      const ts = dat[o + 1], bits = dat.readUInt16BE(o + 2), nb = ts === 3 ? 1 : bits >> 3;
      if (!nb || o+4+nb>dat.length) return this.err(ref,0x81,0x04);
      const val = dat.subarray(o + 4, o + 4 + nb);
      o += 4 + nb + (nb % 2 && i < n - 1 ? 1 : 0);
      try {
        const ar = AREA[area]; if (!ar) throw new Error('区域');
        if (ts === 3) await this.a.writeBit(ar, bitAddr >> 3, bitAddr & 7, val[0] & 1);
        else await this.a.write(ar, bitAddr >> 3, val);
        rc.push(0xff);
      } catch (e) { rc.push(0x05); }
    }
    return this.ack(ref, Buffer.from([0x05, n]), Buffer.from(rc));
  }

  /* ---------- 上传 ---------- */
  startUpload(ref, par, sess) {
    const nm = fileName(par, 8), b = this.blocks.get(blockKey(nm));
    if (!b) return this.err(ref, 0xd2, 0x09); // 真机：块不存在 → D209
    sess.up = { body: b.body, off: 0 };
    const len = Buffer.from(String(b.body.length).padStart(7, '0'), 'latin1');
    return this.ack(ref, Buffer.concat([Buffer.from([0x1d, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x01, 0x07]), len]));
  }
  upload(ref, sess) {
    if (!sess.up) return this.err(ref, 0xd2, 0x09);
    const { body } = sess.up, chunk = body.subarray(sess.up.off, sess.up.off + 208);
    sess.up.off += chunk.length;
    const more = sess.up.off < body.length ? 1 : 0;
    const h = Buffer.from([0, 0, 0x00, 0xef]); h.writeUInt16BE(chunk.length, 0);
    return this.ack(ref, Buffer.from([0x1e, more]), Buffer.concat([h, chunk]));
  }

  /* ---------- PLC 控制：激活下载的块 / RUN ---------- */
  async plcControl(ref, par, sess) {
    const pl = par.readUInt16BE(8), blk = par.subarray(10, 10 + pl), svcLen = par[10 + pl], svc = par.subarray(11 + pl, 11 + pl + svcLen).toString('latin1');
    if (svc === '_INSE') {
      const name = '_' + blk.subarray(2).toString('latin1'); // 01 00 + 「0800001P」
      const key = blockKey(name), b = sess.staged.get(key);
      if (!b) return this.err(ref,0xd2,0x09);
      sess.staged.delete(key);
      const type = parseInt(name.slice(1, 3), 16), num = parseInt(name.slice(3, 8), 10);
      try {
        const r = await this.a.loadBlock(type, num, b.body);
        this.blocks.set(key,b);
        this.log(`激活块 ${name}${r?.msg ? '，' + r.msg : ''}`);
      } catch (e) {
        this.log(`激活块 ${name} 失败，${e.message}`);
        return this.err(ref,0xd2,0x09);
      }
      return this.ack(ref, Buffer.from([0x28]));
    }
    if (svc === 'P_PROGRAM') {
      const r = await this.a.run();
      if (!r?.ok) { this.log('RUN 被拒绝，'+(r?.msg || '请检查程序')); return this.err(ref,0x81,0x04); }
      return this.ack(ref,Buffer.from([0x28]));
    }
    this.log('未处理的 PLC 控制：' + svc);
    return this.ack(ref, Buffer.from([0x28]));
  }

  /* ---------- Userdata ---------- */
  async userdata(ref, par, dat) {
    const tg = par[5], grp = tg & 0x0f, sub = par[6], seq = par[7];
    if (grp === 3 && sub === 3) { // 块信息：ff 09 00 2a 01 00 00 26 22 00 + 36 字节块头
      const nm = '_' + dat.subarray(4, 4 + dat.readUInt16BE(2)).toString('latin1');
      const b = this.blocks.get(blockKey(nm));
      if (!b) return this.userResp(ref, grp, sub, 1, Buffer.from([0x0a, 0, 0, 0]));
      return this.userResp(ref, grp, sub, 1, Buffer.concat([Buffer.from([0xff, 0x09, 0x00, 0x2a, 0x01, 0x00, 0x00, 0x26, 0x22, 0x00]), b.body.subarray(0, 36)]));
    }
    if (grp === 8) { // 程序状态（SMART 专用，格式见 src\plc\smart-status.js）
      if (sub === 0x0d) return this.userResp(ref, grp, sub, 1, Buffer.from('ff0900020101', 'hex'));
      if (sub === 0x0b) { // MicroWIN「全部取消强制」：请求数据 ff 09 00 02 02 00（2026-11-30 实连录到）
        if (this.a.unforceAll) await this.a.unforceAll();
        this.log('MicroWIN：全部取消强制');
        return this.userResp(ref, grp, sub, 1, Buffer.from('0a000000', 'hex'));
      }
      if (sub === 0x10) { // 要监控的指令范围：ff 09 00 04 + 起始(2) + 条数(2)
        const from = dat.length >= 8 ? dat.readUInt16BE(4) : 0, count = dat.length >= 8 ? dat.readUInt16BE(6) : 0;
        if (this.a.statusWatch) await this.a.statusWatch(from, count);
        return this.userResp(ref, grp, sub, 1, Buffer.from('0a000000', 'hex'));
      }
      if (sub === 0x11) {
        const body = this.a.statusRead ? Buffer.from(await this.a.statusRead()) : Buffer.from('00000000', 'hex');
        const h = Buffer.from([0xff, 0x09, 0, 0]); h.writeUInt16BE(body.length, 2);
        return this.userResp(ref, grp, sub, 0, Buffer.concat([h, body]));
      }
    }
    this.log(`未处理的 Userdata 组 ${grp} 子功能 ${sub.toString(16)}`);
    return this.userResp(ref, grp, sub, seq, Buffer.from([0x0a, 0, 0, 0]));
  }
}

/** 参数里 at 处：长度 + 文件名（如 _0800001A） */
function fileName(par, at) { const n = par[at]; return par.subarray(at + 1, at + 1 + n).toString('latin1'); }
/** 块的键：类型 + 编号（上传用 A、下载用 P，同一个块） */
function blockKey(name) { return name.slice(1, 8); }

module.exports = { S7Server };
