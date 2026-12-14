// S7 服务 ↔ 仿真 CPU 的适配层（浏览器和 Node 都能用）
// S7 服务（electron/s7server.js）只管协议，读写 / 启停 / 装载程序都通过这里交给 XD.SMART.CPU。
// 用法：const ad = XD.SMART.s7Adapter(() => cpu, { inflate, onProgram(parsed, awl) {...} })
(function () {
  const S = (window.XD = window.XD || {}).SMART = window.XD.SMART || {};

  S.s7Adapter = function (getCpu, opt = {}) {
    const cpu = () => getCpu();
    const memOf = (c, area) => {
      if (Object.hasOwn(c.mem,area)) return c.mem[area];
      throw new Error('不支持的区域 ' + area);
    };
    const range = (byte,n,limit)=>{
      if(!Number.isSafeInteger(byte) || !Number.isSafeInteger(n) || byte<0 || n<1 || byte+n>limit)
        throw new RangeError('超出范围');
    };
    // 改变外部输入，在下个扫描点整体采样。提前写入映像会让边沿中断错过变化。
    const writable=(c,area,byte,n)=>{
      const m=area==='AI' ? c.inputBytes : area==='I' ? c.extI : memOf(c,area);
      range(byte,n,m.length);
      if(area==='SM') c.checkWrite(area,byte,'SMB'+byte,n);
      return m;
    };
    return {
      info() {
        const c = cpu(), hw = S.HW.CPU[c.cfg.cpu] || {};
        return { cpu: c.cfg.cpu, sbOrder:S.HW.SB[c.cfg.sb]?.order, order: (hw.order || '').replace(/-0AA0$/, '-0AA1') };
      },
      mode() { return cpu().mode; },
      run() { return cpu().run(); },
      stop(reason) { cpu().stop(reason); },
      read(area, byte, n) {
        const c=cpu();
        if (area==='T' || area==='C') {
          const cur=area==='T' ? c.Tcur : c.Ccur;
          range(byte,n,cur.byteLength);
          const out=new Uint8Array(n);
          for (let k=0;k<n;k++) {
            const pos=byte+k;
            out[k]=cur[pos>>1] >>> ((pos&1) ? 0 : 8);
          }
          return out;
        }
        let m=memOf(c,area);
        if(c.mode!=='RUN' && area==='AI') m=c.inputBytes;
        if(c.mode!=='RUN' && area==='I') m=c.extI;
        range(byte,n,m.length);
        return m.slice(byte,byte+n);
      },
      write(area, byte, bytes) {
        const c=cpu();
        if (area==='T' || area==='C') {
          const cur=area==='T' ? c.Tcur : c.Ccur;
          range(byte,bytes.length,cur.byteLength);
          if((byte|bytes.length)&1) throw new RangeError('定时器和计数器需要按完整的字写入');
          for (let k=0;k<bytes.length;k+=2) cur[(byte+k)>>1]=(bytes[k]<<8)|bytes[k+1];
          return;
        }
        writable(c,area,byte,bytes.length).set(bytes,byte);
      },
      writeBit(area, byte, bit, v) {
        if(!Number.isInteger(bit) || bit<0 || bit>7) throw new RangeError('位号超出范围');
        const m=writable(cpu(),area,byte,1);
        if (v) m[byte]|=1<<bit; else m[byte]&=~(1<<bit);
      },
      loadBlock(type, num, bytes) {
        const c = cpu();
        if (type === 0x08) {
          const r = S.MC.decodeBlock(bytes, opt.inflate);
          const parsed = S.parseAWL(r.awl, 'MicroWIN 下载');
          if (opt.onProgram) return opt.onProgram(parsed, r.awl, r);
          const res = c.load(parsed, { lenient: true });
          if (res.errors.length) throw new Error(res.errors.slice(0, 3).join('；'));
          c.log('MicroWIN 下载程序块：' + r.blocks.length + ' 个 POU', 'ok');
          return { msg: `程序 ${r.blocks.length} 个 POU` + (res.warnings.length ? `，${res.warnings.length} 条指令暂按空操作` : '') };
        }
        if (type === 0x0a) { // 数据块：V 区初值（下载时立即写入，以后每次上电也按它初始化）
          const d = S.SDB.parseDataBlock(bytes);
          if (opt.onDataBlock) return opt.onDataBlock(d.bytes);
          c.dataImage = d.bytes; c.mem.V.set(d.bytes.subarray(0, Math.min(d.bytes.length, c.mem.V.length)));
          return { msg: `数据块：V 区 ${d.bytes.length} 字节` };
        }
        if (type === 0x0b) { // 系统块：CPU 型号、信号板、扩展模块
          const cfg = S.SDB.parseSystemBlock(bytes);
          if (opt.onSystemBlock) return opt.onSystemBlock(cfg);
          return { msg: `系统块：CPU ${cfg.cpu}${cfg.sb ? ' + SB ' + cfg.sb : ''}${cfg.em.length ? ' + ' + cfg.em.map((x) => x || '空').join(' / ') : ''}` };
        }
        throw new Error('不支持的块类型 ' + type);
      },
      /** 程序状态（MicroWIN 在线监控）：smart-status.js */
      statusWatch(from, count) { const c = cpu(); if (c.statusWatch) c.statusWatch(from, count); },
      unforceAll() { const c = cpu(); c.forces.clear(); c.log('MicroWIN：全部取消强制', 'info'); },
      statusRead() { const c = cpu(); return c.statusRead ? c.statusRead() : new Uint8Array(4); },
      log(m) { if (opt.log) opt.log(m); },
    };
  };
})();
