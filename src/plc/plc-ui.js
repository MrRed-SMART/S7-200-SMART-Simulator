// S7-200 SMART · 独立仿真 CPU 工作台
(function () {
  const XD = (window.XD = window.XD || {});
  const S = XD.SMART;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const CPU_LIST = Object.keys(S.HW.CPU), EM_LIST = Object.keys(S.HW.EM), SB_LIST = Object.keys(S.HW.SB);
  const FMT = { bool: '布尔', dec: '有符号十进制', udec: '无符号十进制', hex: '十六进制', bin: '二进制', real: '浮点数' };

  const CSS = `
  .plc { --acc: #3b9eff; --acc2: rgba(59,158,255,.10); --op: #111a28; padding: 0 0 24px; min-width: 760px; }
  .plc-op { position: sticky; top: 0; z-index: 5; display: flex; flex-wrap: wrap; align-items: center; gap: 14px; padding: 9px 16px; background: var(--op); color: #dfe6ec; border-bottom: 1px solid var(--line); box-shadow: 0 4px 10px rgba(0,0,0,.35); }
  .plc-op .leds { display: flex; gap: 6px; }
  .plc-op .lamp { font: 700 11px/1 Consolas, monospace; letter-spacing: .5px; padding: 5px 8px; border-radius: 4px; background: #1a2536; color: #5d6b82; border: 1px solid #2f3d55; min-width: 44px; text-align: center; }
  .plc-op .lamp.on.run { background: #1f9d4c; color: #fff; border-color: #2fd06b; box-shadow: 0 0 8px rgba(47,208,107,.6); }
  .plc-op .lamp.on.stop { background: #c98a00; color: #fff; border-color: #ffc21f; box-shadow: 0 0 8px rgba(255,194,31,.5); }
  .plc-op .lamp.on.err { background: #c62828; color: #fff; border-color: #ff5a4f; box-shadow: 0 0 8px rgba(255,90,79,.6); }
  .plc-op .lamp.on.frc { background: #b8860b; color: #fff; border-color: #ffd21f; }
  .plc-op button, .plc-op select { font: 600 12.5px "Microsoft YaHei", sans-serif; padding: 5px 12px; border-radius: 5px; border: 1px solid #2f3d55; background: #1a2536; color: #e7edf2; cursor: pointer; }
  .plc-op button:hover { background: #22304a; border-color: #3b9eff; }
  .plc-op button.run { background: #1f9d4c; border-color: #26b85a; } .plc-op button.run:hover { background: #22ad54; }
  .plc-op button.stop { background: #b7791f; border-color: #d38f26; } .plc-op button.stop:hover { background: #c98623; }
  .plc-op .grp { display: flex; gap: 6px; align-items: center; background: none; padding: 0; }
  .plc-op .sep { width: 1px; height: 26px; background: #2f3d55; }
  .plc-in { padding: 14px 18px; }
  .plc h3 { margin: 18px 0 8px; font-size: 14px; color: var(--text); display: flex; align-items: center; gap: 8px; }
  .plc h3:first-child { margin-top: 0; }
  .plc .hint { color: var(--muted); font-size: 12px; line-height: 1.7; }
  .plc .card { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; }
  .plc .btn { font: 12.5px "Microsoft YaHei", sans-serif; padding: 5px 12px; border: 1px solid var(--line2); border-radius: 5px; background: var(--panel2); cursor: pointer; color: var(--text); }
  .plc .btn:hover { border-color: var(--acc); color: #9ccfff; }
  .plc .btn.pri { background: var(--acc); border-color: var(--acc); color: #04122a; font-weight: 600; } .plc .btn.pri:hover { filter: brightness(1.1); color: #04122a; }
  .plc .btn.warn { color: var(--bad); border-color: rgba(255,90,82,.45); }
  .plc .bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 8px 0; }
  .plc .mono { font-family: Consolas, "Courier New", monospace; }
  .plc .rackwrap { overflow-x: auto; background: linear-gradient(#172234, #0f1726); border: 1px solid var(--line); border-radius: 8px; padding: 14px 6px 4px; box-shadow: inset 0 1px 0 rgba(255,255,255,.04); }
  .plc .devgrid { display: grid; grid-template-columns: minmax(300px, 1fr) minmax(320px, 1.2fr); gap: 14px; margin-top: 14px; }
  .plc .kv { display: grid; grid-template-columns: 110px 1fr; gap: 5px 10px; font-size: 12.5px; } .plc .kv span:nth-child(odd) { color: var(--muted); }
  .plc .badge { display: inline-block; padding: 1px 8px; border-radius: 10px; font-size: 11.5px; font-weight: 600; background: rgba(52,209,122,.15); color: #5fe39a; }
  .plc .badge.bad { background: rgba(255,90,82,.16); color: #ff8f88; } .plc .badge.warn { background: rgba(245,165,36,.16); color: #ffc261; } .plc .badge.off { background: #1f2a3d; color: #8b97ab; }
  .plc .ach { display: grid; grid-template-columns: 64px 1fr 150px; gap: 10px; align-items: center; font-size: 12.5px; padding: 6px 0; border-top: 1px solid var(--line); }
  .plc .ach:first-of-type { border-top: 0; }
  .plc .ach input[type=range] { width: 100%; accent-color: var(--acc); }
  .plc .ach .v { text-align: right; } .plc .ach small { color: var(--muted); display: block; }
  .plc .aqbar { height: 8px; background: #1f2a3d; border-radius: 4px; overflow: hidden; } .plc .aqbar i { display: block; height: 100%; background: var(--acc); width: 0; }
  .plc table.g { border-collapse: separate; border-spacing: 0; width: 100%; font-size: 12.5px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
  .plc table.g th { background: #111a28; color: #8fa3c0; font-weight: 600; text-align: left; padding: 7px 10px; border-bottom: 1px solid var(--line); white-space: nowrap; letter-spacing: .3px; }
  .plc table.g td { padding: 5px 10px; border-bottom: 1px solid #1d283b; vertical-align: middle; }
  .plc table.g tr:last-child td { border-bottom: 0; }
  .plc table.g tr:hover td { background: #1a2640; }
  .plc table.g input[type=text], .plc table.g select { font: 12.5px Consolas, "Microsoft YaHei", monospace; padding: 3px 6px; border: 1px solid var(--line2); border-radius: 4px; background: var(--field); color: var(--text); }
  .plc .pill { display: inline-block; min-width: 50px; text-align: center; padding: 2px 8px; border-radius: 4px; font: 700 11.5px Consolas, monospace; background: #1f2a3d; color: #8b97ab; }
  .plc .pill.t { background: rgba(52,209,122,.18); color: #5fe39a; }
  .plc .fx { color: #ffc261; font-weight: 700; }
  .plc .x { color: #5d6b82; cursor: pointer; border: 0; background: none; font-size: 15px; } .plc .x:hover { color: var(--bad); }
  .plc tr.add td { background: #121b2a; }
  .plc .stl td.rlo { width: 8px; padding: 0; } .plc .stl td.rlo i { display: block; width: 5px; height: 18px; border-radius: 2px; background: #263349; margin: 0 auto; }
  .plc .stl td.rlo i.on { background: #2ee05a; box-shadow: 0 0 6px rgba(46,224,90,.5); } .plc .stl td.rlo i.na { background: transparent; border: 1px dashed #2f3d55; }
  .plc .stl td.op { font: 700 12.5px Consolas, monospace; color: #7cb8ff; width: 70px; }
  .plc .stl tr.net td { background: #111a28; font-weight: 600; color: #8fa3c0; }
  .plc .stl .arg { font-family: Consolas, monospace; margin-right: 14px; } .plc .stl .arg b { font-weight: 600; }
  .plc .stl .arg em { font-style: normal; margin-left: 5px; padding: 0 5px; border-radius: 3px; background: #1f2a3d; color: #8fa3c0; }
  .plc .stl .arg em.t { background: rgba(52,209,122,.18); color: #5fe39a; } .plc .stl .arg .sym { color: var(--muted); margin-left: 4px; font-family: "Microsoft YaHei", sans-serif; font-size: 11.5px; }
  .plc .tabs { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 10px; }
  .plc .tabs button { border: 1px solid var(--line); background: var(--panel); padding: 4px 12px; border-radius: 15px; font-size: 12.5px; cursor: pointer; }
  .plc .tabs button.act { background: var(--acc); border-color: var(--acc); color: #04122a; font-weight: 600; }
  .plc .dg td.c-err { color: #ff8f88; } .plc .dg td.c-warn { color: #ffc261; } .plc .dg td.c-ok { color: #5fe39a; }
  .plc .errs { margin: 6px 0; padding-left: 18px; } .plc .errs li { color: var(--bad); font-size: 12.5px; margin: 3px 0; }
  .plc .okmsg { color: #5fe39a; font-weight: 600; }
  .plc .hwgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
  .plc .hwgrid label { font-size: 12px; color: var(--muted); display: flex; flex-direction: column; gap: 4px; }
  .plc .hwgrid select { font: 12.5px "Microsoft YaHei", sans-serif; padding: 5px; border: 1px solid var(--line2); border-radius: 5px; }
  .plc .callout { border-left: 3px solid var(--acc); background: var(--acc2); padding: 9px 12px; border-radius: 0 6px 6px 0; font-size: 12.5px; line-height: 1.7; }
  `;

  /** 地址的默认显示格式 */
  function defFmt(addr) {
    const a = S.parseAddr(addr);
    if (!a) return 'dec';
    if (a.k === 'bit') return 'bool';
    if (a.k === 'mem' && a.size === 1) return 'udec';
    return 'dec';
  }
  function toWatch(list) { return list.map((w) => (typeof w === 'string' ? { addr: w.split(':')[0].toUpperCase(), fmt: w.split(':')[1] === 'real' ? 'real' : defFmt(w.split(':')[0]) } : w)); }

  class PlcUI {
    constructor(app) {
      this.app = app;
      this.hw = { cpu: 'ST30', sb: null, em: [] };
      this.sources = [];
      this.names = {}; // 地址 → 符号名
      this.watch = toWatch(['SMW22', 'VD100:real']);
      this.selMod = 'CPU';
      this.make();
      const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
      this.link = new S.LinkGuide(this);
      const dismiss = e => document.querySelectorAll('.plc-op details[open]').forEach(m => {
        if (e.key === 'Escape' || !m.contains(e.target)) m.open = false;
      });
      document.addEventListener('pointerdown', dismiss);
      document.addEventListener('keydown', e => { if (e.key === 'Escape') dismiss(e); });
    }

    /* ================= Modbus 主站（虚拟）：像触摸屏 / 上位机一样读写仿真 PLC 的 Modbus 从站 ================= */
    renderModbus() {
      const f = (this.mbForm = this.mbForm || { chan: 'rtu', unit: 1, addr: 40001, count: 10, vals: '', poll: false });
      this.body.innerHTML = `
        <h3>Modbus 主站（虚拟）</h3>
        <p class="hint">PLC 程序用了 Modbus 从站库（MBUS_INIT + MBUS_SLAVE 或 MBUS_SERVER）时，这里相当于一台触摸屏 / 上位机去读写它。地址按 Modbus 习惯：00001 线圈 = Q，10001 触点 = I，30001 输入寄存器 = AIW，40001 保持寄存器 = HoldStart 起的 V 字。</p>
        <div class="card"><div class="kv"><span>RTU 从站</span><span id="mbRtu"></span><span>TCP 服务器</span><span id="mbTcp"></span></div></div>
        <div class="bar">
          <label>通道 <select id="mbChan"><option value="rtu">RTU（MBUS_SLAVE）</option><option value="tcp">TCP（MBUS_SERVER）</option></select></label>
          <label>站号 <input id="mbUnit" type="number" min="0" max="247" style="width:60px"></label>
          <label>起始地址 <input id="mbAddr" type="number" style="width:90px"></label>
          <label>数量 <input id="mbCount" type="number" min="1" max="125" style="width:60px"></label>
          <button class="btn pri" data-mb="read">读取</button>
          <label title="写线圈填 0/1；写保持寄存器填整数（-32768~65535），多个用逗号隔开">写入值 <input id="mbVals" placeholder="如 100, 200" style="width:160px"></label>
          <button class="btn" data-mb="write">写入</button>
          <label><input type="checkbox" id="mbPoll"> 每秒自动读</label>
        </div>
        <div id="mbRes"></div>
        <h3>通信记录</h3><div id="mbLog" class="mono" style="font-size:12px;max-height:260px;overflow:auto"></div>`;
      const q = (s) => this.body.querySelector(s);
      q('#mbChan').value = f.chan; q('#mbUnit').value = f.unit; q('#mbAddr').value = f.addr; q('#mbCount').value = f.count; q('#mbVals').value = f.vals; q('#mbPoll').checked = f.poll;
      const sync = () => { f.chan = q('#mbChan').value; f.unit = +q('#mbUnit').value; f.addr = +q('#mbAddr').value; f.count = +q('#mbCount').value; f.vals = q('#mbVals').value; f.poll = q('#mbPoll').checked; };
      this.body.querySelectorAll('input,select').forEach((el) => el.addEventListener('change', () => { sync(); this.mbPollSet(); }));
      this.body.querySelectorAll('[data-mb]').forEach((b) => b.addEventListener('click', () => { sync(); this.mbDo(b.dataset.mb === 'write'); }));
      this.mbStatus(); this.mbLogPaint(); this.mbPollSet();
    }
    mbStatus() {
      const {rtu,tcp}=S.Modbus.state(this.cpu);
      const put=(id,text)=>{
        const el=this.body.querySelector(id);
        if(el && el.textContent!==text) el.textContent=text;
      };
      const tip=this.cpu.mode==='RUN' ? '未启用' : 'CPU 处于 STOP';
      put('#mbRtu',rtu.on ? `站号 ${rtu.addr}，${rtu.baud} bps，端口 ${rtu.port}，保持寄存器 ${rtu.cfg.maxHold} 个从 VB${rtu.cfg.hold} 起` : tip+' · 由 MBUS_INIT 启用');
      put('#mbTcp',tcp.on ? `虚拟端口 ${tcp.port}，保持寄存器 ${tcp.cfg.maxHold} 个从 VB${tcp.cfg.hold} 起` : tip+' · 检查 MBUS_SERVER 的 Connect');
    }
    mbPollSet() {
      clearInterval(this.mbTimer);
      if (this.mbForm && this.mbForm.poll && this.page === 'plc:modbus') this.mbTimer = setInterval(() => { if (this.page !== 'plc:modbus') return clearInterval(this.mbTimer); this.mbDo(false, true); }, 1000);
    }
    async mbDo(write, quiet) {
      const M=S.Modbus,f={...this.mbForm},a=M.parseAddress(f.addr);
      const cpu=this.cpu,view=this.body;
      if (quiet && (!this.app.engine.running || cpu.mode!=='RUN' || this.mbBusy)) return;
      const log = (msg, cls) => { (this.mbLog = this.mbLog || []).unshift({ t: new Date().toLocaleTimeString(), msg, cls }); if (this.mbLog.length > 200) this.mbLog.length = 200; this.mbLogPaint(); };
      if (!a) return log(`地址 ${f.addr} 不对：要 00001~09999、10001~19999、30001~39999、40001~49999`, 'bad');
      if(!Number.isInteger(f.unit) || f.unit<0 || f.unit>247) return log('站号需要填写 0 至 247 的整数','bad');
      if(!write && (!Number.isInteger(f.count) || f.count<1 || f.count>125)) return log('读取数量需要填写 1 至 125 的整数','bad');
      let vals=[];
      if(write) {
        vals=String(f.vals).split(/[,，\s]+/).filter(Boolean).map(Number);
        if (!vals.length || vals.some(v=>!Number.isInteger(v))) return log('请输入整数，多个值用逗号隔开','bad');
        if (a.table===0 && (vals.length>256 || vals.some(v=>v!==0 && v!==1))) return log('线圈只接受 0 或 1，一次最多 256 个','bad');
        if (a.table===4 && (vals.length>123 || vals.some(v=>v< -32768 || v>65535))) return log('寄存器值应在 -32768 至 65535 之间，一次最多 123 个','bad');
      }
      const count=write?vals.length:f.count;
      if(M.parseAddress(f.addr+count-1)?.table!==a.table) return log('请求超出当前地址区','bad');
      const pdu=M.buildPdu(a.table,write,a.index,count,vals);
      if (!pdu) return log(`${f.addr} 是只读区（触点 / 输入寄存器），不能写`, 'bad');
      const hex = (u) => Array.from(u, (x) => x.toString(16).padStart(2, '0')).join(' ');
      if(!this.app.engine.running || cpu.mode!=='RUN') return log('请先切换到 RUN 并继续仿真','bad');
      if(this.mbBusy) return log('上一条虚拟请求仍在等待扫描，请稍后重试','bad');
      let resp;
      this.mbBusy=true;
      try { resp=await M.request(cpu,f.chan,f.unit,pdu,1000); }
      finally { this.mbBusy=false; }
      if(cpu!==this.cpu || view!==this.body) return;
      if(f.unit===0 && f.chan==='rtu') return log('RTU 广播不返回应答，可切换到实际站号回读。','ok');
      if (!resp) return log(`→ 站 ${f.unit} 功能码 ${pdu[0]}：${hex(pdu)}　←（超时没回答：从站没启用、站号不对或 PLC 在 STOP）`, 'bad');
      if (resp[0] & 0x80) return log(`→ ${hex(pdu)}　← 异常 ${resp[1]}（${M.EXC[resp[1]] || ''}）`, 'bad');
      if (!quiet || write) log(`→ ${hex(pdu)}　← ${hex(resp)}`, 'ok');
      const res = this.body && this.body.querySelector('#mbRes');
      if (!res || write) return;
      const st = M.state(this.cpu), cfg = (f.chan === 'rtu' ? st.rtu : st.tcp).cfg, rows = [];
      if (resp[0] === 1 || resp[0] === 2) for (let k = 0; k < f.count; k++) rows.push([f.addr + k, M.parseAddress(f.addr + k).cpu(cfg), (resp[2 + (k >> 3)] >> (k & 7)) & 1]);
      else for (let k = 0; k < resp[1] / 2; k++) { const v = (resp[2 + 2 * k] << 8) | resp[3 + 2 * k]; rows.push([f.addr + k, M.parseAddress(f.addr + k).cpu(cfg), `${v > 32767 ? v - 65536 : v}（16#${v.toString(16).toUpperCase().padStart(4, '0')}）`]); }
      res.innerHTML = `<table class="g"><tr><th>Modbus 地址</th><th>PLC 地址</th><th>值</th></tr>${rows.map((r) => `<tr><td class="mono">${String(r[0]).padStart(5, '0')}</td><td class="mono">${esc(r[1])}</td><td class="mono">${esc(r[2])}</td></tr>`).join('')}</table>`;
    }
    mbLogPaint() {
      const el = this.body && this.body.querySelector('#mbLog');
      if (el) el.innerHTML = (this.mbLog || []).map((l) => `<div style="color:${l.cls === 'bad' ? 'var(--bad)' : 'inherit'}">${esc(l.t)}　${esc(l.msg)}</div>`).join('') || '<span class="hint">还没有通信</span>';
    }
    /** MicroWIN 下载的数据块：V 区初值（立即写入；以后上电也按它初始化） */
    loadDataImage(bytes) {
      if (bytes.length>this.cpu.mem.V.length) throw new Error('数据块超出当前 CPU 的 V 区容量');
      this.dbText = '';
      this.cpu.dataBlock = [];
      this.dataImage = bytes;
      const c = this.cpu;
      c.dataImage = bytes;
      c.mem.V.set(bytes.subarray(0, Math.min(bytes.length, c.mem.V.length)));
      c.log(`MicroWIN 下载数据块：V 区初值 ${bytes.length} 字节`, 'ok');
      return { msg: `数据块：V 区 ${bytes.length} 字节` };
    }
    /** MicroWIN 下载的系统块：按系统块更新 CPU 和模块 */
    loadSystemBlock(cfg) {
      if (!cfg.cpu) throw new Error('系统块没有可识别的 CPU 型号，已保留原组态。');
      const want = {cpu:cfg.cpu,sb:cfg.sb || null,em:Array.from(cfg.em)};
      if (want.em.some(x=>!x)) throw new Error('系统块存在空槽或未知模块，无法保持原有地址。');
      const layout=S.HW.layout(want),errors=layout.errors;
      if(this.dataImage?.length>layout.vSize) throw new Error('当前数据块超出目标 CPU 的 V 区容量，已保留原组态。');
      if (errors.length) throw new Error(errors.join('，'));
      const desc = (h) => `CPU ${h.cpu}${h.sb ? ' + SB ' + h.sb : ''}${h.em.length ? ' + ' + h.em.map((x) => x || '空').join(' / ') : ''}`;
      // 模拟量输入通道组态（电压 / 电流、量程）→ AIW 地址：EMn 通道 k = AIW(16 + 16n + 2k)，SB = AIW12 起
      const aiCfg = {};
      for (const [k, arr] of Object.entries(cfg.ai || {})) arr.forEach((c, i) => { const base = k === 'SB' ? 12 : 16 + 16 * Number(k.slice(2)); aiCfg['AIW' + (base + 2 * i)] = c; });
      this.aiCfg = aiCfg; this.cpu.aiCfg = aiCfg; this.cpu.aiWarned = {};
      // 启动模式、硬件容错、保持范围
      if (cfg.startMode) this.startMode = cfg.startMode;
      this.retain = cfg.retain || []; this.cpu.retain = this.retain;
      this.cpu.log(`系统块：上电后 ${cfg.startMode || 'STOP'}${cfg.allowMissing === undefined ? '' : `，${cfg.allowMissing ? '允许' : '不允许'}缺少硬件，${cfg.allowMismatch ? '允许' : '不允许'}硬件配置错误`}${this.retain.length ? '，保持范围 ' + this.retain.map((r) => `${r.area}B${r.start} 起 ${r.count} 个`).join('、') : ''}`, 'info');
      if (Object.keys(aiCfg).length) this.cpu.log('系统块模拟量组态：' + Object.entries(aiCfg).map(([a, c]) => `${a} ${c.type === 'I' ? '电流' : '电压'} ${c.range}`).join('，'), 'info');
      const same = want.cpu === this.hw.cpu && (want.sb || null) === (this.hw.sb || null) && want.em.join('|') === (this.hw.em || []).join('|');
      if (cfg.unknown.length) this.cpu.log('系统块里有没认出的编码：' + cfg.unknown.join('；'), 'warn');
      if (same) { this.redraw(); this.cpu.log('MicroWIN 下载系统块：' + desc(want) + '（和当前组态一致）', 'ok'); return { msg: '系统块：' + desc(want) }; }
      this.hw = want;
      const old = this.cpu;
      old.stop('MicroWIN 下载系统块，硬件组态改变');
      this.make(); // 新建 CPU，沿用诊断缓冲区，重新编译当前程序
      this.cpu.aiCfg = this.aiCfg; this.cpu.retain = this.retain;
      if (this.dataImage) this.loadDataImage(this.dataImage);
      this.cpu.log(`MicroWIN 下载系统块：硬件组态换成 ${desc(want)}`, 'ok');
      if (this.host && this.page) setTimeout(() => this.redraw(), 0);
      return { msg: '系统块：硬件换成 ' + desc(want) };
    }
    /** MicroWIN 下载来的程序（主进程已从机器码翻译成 STL）：替换当前程序 */
    loadDownloaded(awl, pous, unknownSegs = 0) {
      // 先在临时 CPU 上完整校验，编译失败不能清空正在使用的程序和输入。
      const test=new S.CPU(this.hw);
      const check=test.load(S.parseAWL(awl,'MicroWIN 下载.awl'),{lenient:true});
      if(check.errors.length) throw new Error(check.errors.slice(0,3).join('，'));
      // 空主程序（MicroWIN 新建工程就是这样）照常接收，只提示
      const emptyMain = !test.main?.code.some(i=>!i.invalid);
      this.dbText='';
      this.statusBlk=null;
      if (this.sampleOn) {
        this.names = {};
        this.monitorPins = null;
        this.watch=toWatch(['SM0.5','I0.0','Q0.0','M0.0','SMW22']);
      }
      this.sources = [{ name: 'MicroWIN 下载.awl', text: awl, fromPlc: true }];
      this.sampleOn = false;
      this.compile();
      const r = this.result || { errors: ['没有程序'], warnings: [] };
      if (r.errors.length) { this.redraw(); throw new Error(r.errors.slice(0, 3).join('；')); }
      const unsupported = r.warnings.length;
      if (unknownSegs) r.warnings.push(`${unknownSegs} 段机器码未识别，未参与仿真`);
      const extra = (unknownSegs ? `，${unknownSegs} 段机器码不认识` : '') + (unsupported ? `，${unsupported} 条指令仿真器暂不支持` : '');
      this.cpu.log(`MicroWIN 下载程序：${pous} 个 POU${extra}${extra ? '（这些按空操作执行，详情见程序块页）' : ''}`, extra ? 'warn' : 'ok');
      for (const w of r.warnings.slice(0, 20)) this.cpu.log(w, 'warn');
      if (emptyMain) this.cpu.log('下载的主程序没有可执行指令（空程序或全部未识别），CPU 运行时不会有动作', 'warn');
      this.redraw();
      return { msg: `程序 ${pous} 个 POU${extra}` };
    }
    make() {
      const old = this.cpu;
      this.cpu = new S.CPU(this.hw);
      if (old) {
        old.stop('更换 CPU');
        this.cpu.scanMs = old.scanMs;
        this.cpu.extI.set(old.extI);
        this.cpu.inputBytes.set(old.inputBytes);
        this.cpu.diag = old.diag; this.cpu.diagN = old.diagN;
        this.cpu.dataImage = old.dataImage;
        this.cpu.aiCfg = this.aiCfg;
        this.cpu.retain = this.retain || [];
      }
      this.compile();
    }
    compile() {
      if (this.app.clock) this.app.clock.reset();
      const parsed = this.sources.map((s) => S.parseAWL(s.text, s.name));
      const symbols = Object.create(null);
      for (const [k, v] of Object.entries(this.names)) symbols[v] = k;
      this.result = parsed.length ? this.cpu.load(parsed, { symbols, dataBlock: this.dbText || undefined, lenient: this.sources.some((s) => s.fromPlc) }) : null;
      if (!parsed.length && this.cpu.main) this.cpu.clearProgram();
    }
    loadSample() {
      this.monitorPins = null; this.dataImage = null; this.symCount = 0;
      this.selMod = 'CPU'; this.statusBlk = null;
      this.aiCfg={}; this.retain=[]; this.startMode='STOP';
      if (this.sources.length) this.link.api?.clear().catch(e=>this.toast(e.message));
      const sm = S.SAMPLE;
      this.watch = toWatch(sm.watch);
      this.hw = { ...sm.hw, em: [...sm.hw.em] };
      this.sources = [{ name: '示例程序.awl', text: sm.awl }];
      this.dbText = '';
      this.names = { ...sm.symbols };
      this.cpu?.stop();
      this.cpu = null; this.make();
      for (const [a, v] of Object.entries(sm.inputs)) this.cpu.setInput(a, v);
      for (const [a, v] of Object.entries(sm.ai)) this.cpu.setAI(a, v);
      this.sampleOn = true;
    }

    groups() {
      return [
        { title: '设备与组态', items: [
          { id: 'plc:dev', title: '设备视图', hint: '切换输入、调节模拟量，观察 CPU 和模块指示灯' },
          { id: 'plc:hw', title: '硬件组态', hint: '选择 CPU 和扩展模块，核对各通道地址' },
        ] },
        { title: '编程与调试', items: [
          { id: 'plc:prog', title: '程序块', hint: '导入 AWL、符号表和数据块，查看编译结果' },
          { id: 'plc:status', title: '程序状态', hint: '查看扫描结果，点击程序中的地址即可监视' },
          { id: 'plc:sim', title: 'SIM 监视表', hint: '查看或修改变量，设置和取消 I/Q 位强制' },
        ] },
        { title: '在线与诊断', items: [
          { id: 'plc:diag', title: '诊断缓冲区', hint: '按时间查看下载、启停和运行故障' },
          { id: 'plc:modbus', title: 'Modbus 主站', hint: '在仿真器内部测试 RTU 和 TCP 从站读写' },
        ] },
      ];
    }
    renderTree() {
      const tree = document.getElementById('nav');
      const labels = ['DEV','HW','OB','STL','SIM','LOG','MB'];
      tree.innerHTML = '<div class="nav-h">项目树</div>' + this.groups().map(g =>
        `<div class="nav-g"><div class="nav-gt">${g.title}</div>${g.items.map(it =>
          `<button data-page="${it.id}" title="${it.hint}" class="${this.app.page === it.id ? 'act' : ''}"><span>${labels.shift()}</span>${it.title}</button>`).join('')}</div>`).join('') +
          '<div id="navCpu"></div>';
      tree.querySelectorAll('[data-page]').forEach(b => b.onclick = () => {
        this.app.showPage(b.dataset.page);
        if (window.innerWidth <= 820) document.body.classList.remove('nav-fold');
      });
    }
    releaseViews() {
      clearInterval(this.mbTimer);
      this.monitor?.destroy(); this.monitor = null;
      this.simRows?.destroy(); this.simRows = null;
      this.inputButtons = null;
    }
    redraw() {
      if (this.host && this.page && this.app.page === this.page) this.show(this.page, this.host);
    }
    show(id, host) {
      if (id === 'plc:io' || id === 'plc:mon') id = id === 'plc:io' ? 'plc:dev' : 'plc:sim';
      this.releaseViews();
      this.page = id; this.host = host;
      // 保留上次打开的块，在设备页或 SIM 表单扫后返回时仍能看到刚才的逻辑通路。
      if (!this.cpu.traceBlk && this.cpu.main && id !== 'plc:status') this.cpu.setTrace(this.cpu.main);
      host.innerHTML = `<div class="plc">${this.opbar()}<div class="plc-in" id="plcBody"></div></div>`;
      this.body = host.querySelector('#plcBody');
      this.body.dataset.view = id.slice(4);
      host.querySelector('.plc').addEventListener('click', (e) => this.onClick(e));
      const sel = host.querySelector('#plcStart');
      sel.value = this.startMode || 'STOP';
      sel.addEventListener('change', () => { this.startMode = sel.value; });
      this.link.paint();
      ({ 'plc:dev': () => this.renderDev(), 'plc:sim': () => this.renderSim(), 'plc:status': () => this.renderStatus(), 'plc:prog': () => this.renderProg(), 'plc:diag': () => this.renderDiag(), 'plc:modbus': () => this.renderModbus(), 'plc:hw': () => this.renderHw() }[id] || (() => {}))();
      this.update();
    }
    opbar() {
      return `<div class="plc-op">
        <div class="leds"><span class="lamp run" id="ledRun">RUN</span><span class="lamp stop" id="ledStop">STOP</span><span class="lamp err" id="ledErr">ERROR</span><span class="lamp frc" id="ledFrc" title="存在强制点">FORCE</span></div>
        <div class="grp">
          <button class="run" data-a="run" title="启动 CPU 并继续仿真">▶ RUN</button>
          <button class="stop" data-a="stop" title="停止 CPU，现场时钟继续">■ STOP</button>
          <button data-a="step" title="仅执行一次扫描，然后暂停仿真">单次扫描</button>
        </div>
        <details id="cpuMenu"><summary>CPU 操作</summary><div class="op-menu">
          <label>上电模式 <select id="plcStart"><option value="STOP">STOP</option><option value="RUN">RUN</option><option value="LAST">保持上次</option></select></label>
          <button data-a="power">重新上电</button>
          <button data-a="mres" title="复位非保持数据并停机">复位存储器 · MRES</button>
          <button data-a="unforce">取消全部强制</button>
          <button data-a="clearprog">清除程序与数据块</button>
        </div></details>
        <div id="plcInfo" class="info"></div>
        ${this.link.api ? '<button id="linkMenu" data-a="s7" title="查看本机直连状态与设置">MicroWIN <span id="linkState"></span></button>' : ''}
      </div>`;
    }
    onClick(e) {
      const b = e.target.closest('[data-a]');
      if (!b) return;
      const a = b.dataset.a, c = this.cpu;
      if (['run','stop','step','mres','clearprog','power','unforce','clear'].includes(a)) {
        this.host.querySelector('#cpuMenu').open = false;
        if (a === 'run') {
          const r = c.run();
          if (!r.ok) this.toast(r.msg); else this.app.setRunning(true);
        }
        if (a === 'stop') c.stop('手动切到 STOP');
        if (a === 'step') this.app.singleScan();
        if (a === 'unforce') { c.forces.clear(); c.log('已取消全部强制'); }
        if (a === 'mres' || a === 'power') {
          const was = c.mode;
          c.stop(a === 'power' ? '重新上电' : '存储器复位');
          c.powerOn();
          if (a === 'power' && (this.startMode === 'RUN' || (this.startMode === 'LAST' && was === 'RUN'))) {
            const r = c.run(); if (!r.ok) this.toast(r.msg);
          }
        }
        if (a === 'clearprog' || a === 'clear') {
          if (!confirm('清除仿真 CPU 的程序、数据块和强制点，并切换到 STOP？本地文件会保留。')) return;
          this.sources = []; this.dbText = ''; this.sampleOn = false; this.result = null;
          this.dataImage = null; this.names = {}; this.symCount = 0; this.monitorPins = null;
          c.clearProgram();
          this.link.api?.clear().catch(e=>this.toast(e.message));
          this.redraw();
        }
        this.app.refresh();
        return;
      }
      if (a === 's7') { this.link.open(); return; }
      if (a === 'sample') { this.loadSample(); this.show('plc:prog', this.host); }
      if (a === 'imp') this.pick('.awl,.txt', true, (fs) => this.importFiles(fs));
      if (a === 'db') this.pick('.txt,.db,.awl', false, async (fs) => { this.dbText = await readText(fs[0]); this.dataImage = this.cpu.dataImage = null; this.compile(); this.redraw(); });
      if (a === 'sym') this.pick('.csv,.txt,.tsv', false, async (fs) => { this.importSymbols(await readText(fs[0])); this.compile(); this.redraw(); });
      if (a === 'go') this.app.showPage(b.dataset.p);
      if (a === 'applyhw') {
        const q = (s) => this.body.querySelector(s);
        const em = [...this.body.querySelectorAll('.emSel')].map(s => s.disabled ? '' : s.value);
        while (em.length && !em.at(-1)) em.pop();
        if (em.includes('')) return this.toast('扩展模块需从 EM 0 连续放置，中间不能留空。');
        const hw = { cpu: q('#hwCpu').value, sb: q('#hwSb').disabled ? null : q('#hwSb').value || null, em };
        const errors = S.HW.layout(hw).errors;
        if (errors.length) return this.toast(errors.join('，'));
        this.hw = hw; this.selMod = 'CPU';
        this.cpu.stop('修改硬件组态'); this.make(); this.cpu.stop('硬件已更新'); this.show('plc:hw', this.host);
      }
      if (a === 'wdel') { this.watch.splice(+b.dataset.i, 1); this.renderSim(); this.update(); }
      if (a === 'wpoke') this.pokeRow(+b.dataset.i);
      if (a === 'wsyms') {
        const known=new Set(this.watch.map(w=>w.addr));
        let skipped=0;
        for(const addr of Object.keys(this.names)) {
          if(known.has(addr)) continue;
          try { c.peek(addr); } catch { skipped++;continue; }
          this.watch.push({addr,fmt:defFmt(addr)});
        }
        this.renderSim(); this.update();
        if(skipped) this.toast('已跳过 '+skipped+' 个当前 CPU 无法监视的地址');
      }
      if (a === 'blk') { this.statusBlk = b.dataset.b; this.renderStatus(); this.update(); }
      if (a === 'diagclr') { c.diag.length = 0; this.renderDiag(); }
    }
    toast(msg) {
      const el = document.getElementById('plcToast') || document.createElement('div');
      el.id = 'plcToast'; el.setAttribute('role', 'status'); el.textContent = msg;
      document.body.appendChild(el);
      clearTimeout(this.toastTimeout);
      this.toastTimeout = setTimeout(() => el.remove(), 4600);
    }
    pick(accept, multi, cb) {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = accept; inp.multiple = multi;
      inp.onchange = () => { if (inp.files.length) cb([...inp.files]); };
      inp.click();
    }
    async importFiles(fs) {
      const target = this.cpu;
      const incoming = await Promise.all(fs.map(async f => ({ name: f.name, text: await readText(f) })));
      if (this.cpu !== target) return this.toast('CPU 已切换，请重新选择程序文件');
      if (this.sampleOn || this.sources.some(s => s.fromPlc)) {
        this.sources = []; this.sampleOn = false; this.monitorPins = null;
        if (!this.symCount) this.names = {};
        this.dataImage = null; this.cpu.dataImage = null;
      }
      this.link.api?.clear().catch(e=>this.toast(e.message));
      for (const f of incoming) {
        const text = f.text;
        const i = this.sources.findIndex((s) => s.name === f.name);
        if (i >= 0) this.sources[i] = { name: f.name, text }; else this.sources.push({ name: f.name, text });
      }
      this.compile();
      this.redraw();
    }
    /** 符号表：每行「符号 地址 注释」，Tab 或逗号分隔（MicroWIN 符号表整表复制 / 导出 CSV 都行） */
    importSymbols(text) {
      let n = 0;
      for (const ln of text.split(/\r?\n/)) {
        const f = ln.split(/\t|,/).map((s) => s.trim().replace(/^"|"$/g, ''));
        const ai = f.findIndex((x) => S.parseAddr(x) && S.parseAddr(x).k !== 'const');
        if (ai < 0) continue;
        const name = f.find((x, i) => i !== ai && x && !/^(符号|symbol|地址|address|注释|comment)$/i.test(x));
        if (!name) continue;
        this.names[f[ai].toUpperCase()] = name; n++;
      }
      this.symCount = n;
    }

    /* ================= 设备视图 ================= */
    renderDev() {
      const {di,ai,aq} = S.HW.points(this.cpu.hw);
      this.body.innerHTML = `
        <div class="rackwrap" id="rackWrap">${XD.PlcRack.rack(this.hw)}</div>
        <p class="hint">点击输入灯切换信号。右键点击输入或输出灯可设置或解除强制。点击模块查看详情。</p>
        ${di.length ? `<details class="input-panel" open>
          <summary>数字量输入 · 点击切换</summary>
          <div id="inputGrid">${di.map(p => `<button class="input-toggle" data-input="${p.addr}" aria-pressed="false" title="${esc(this.names[p.addr] || p.addr)}"><b>${p.addr}</b><span>${esc(this.names[p.addr] || p.mod)}</span><i>0</i></button>`).join('')}</div>
        </details>` : ''}
        <div class="devgrid">
          <div class="card" id="modCard"></div>
          <div class="card"><h3>模拟量通道</h3><div id="anaList">${ai.length || aq.length ? '' : '<p class="hint">当前组态没有模拟量模块。可以在「硬件组态」里加 EM AE04 / AM06 等。</p>'}
            ${ai.map((p) => `<div class="ach" data-ai="${p.addr}"><b class="mono">${p.addr}<small>${esc(this.names[p.addr] || p.mod)}</small></b><input type="range" min="0" max="20" step="0.01" aria-label="${p.addr} 电流 mA"><span class="v mono"></span></div>`).join('')}
            ${aq.map((p) => `<div class="ach" data-aq="${p.addr}"><b class="mono">${p.addr}<small>${esc(this.names[p.addr] || p.mod)}</small></b><div class="aqbar"><i></i></div><span class="v mono"></span></div>`).join('')}</div></div>
        </div>`;
      const c = this.cpu, svg = this.body.querySelector('svg.rk');
      this.inputButtons = [...this.body.querySelectorAll('button[data-input]')].map(el => {
        const a = el.dataset.input;
        el.onclick = () => this.toggleInput(a);
        return {el, a, p:S.parseAddr(a)};
      });
      svg.addEventListener('click', (e) => {
        const io = e.target.closest('.rk-io.in');
        if (io) { this.toggleInput(io.dataset.a); return; }
        const m = e.target.closest('[data-mod]'); if (m) { this.selMod = m.dataset.mod; this.renderModCard(); this.update(); }
      });
      svg.addEventListener('contextmenu', (e) => {
        const io = e.target.closest('.rk-io'); if (!io) return;
        e.preventDefault();
        const a = io.dataset.a;
        if (c.forces.has(a)) c.force(a, null); else c.force(a, io.classList.contains('on') ? 0 : 1);
        this.update();
      });
      this.body.querySelectorAll('[data-ai]').forEach((row) => {
        const a = row.dataset.ai, r = row.querySelector('input');
        r.value = (c.extAI.getInt16(S.parseAddr(a).byte) / 27648) * 20;
        r.addEventListener('input', () => { c.setAI(a, (+r.value / 20) * 27648); this.update(); });
      });
      this.renderModCard();
    }
    toggleInput(a) {
      const c = this.cpu, p = S.parseAddr(a);
      if (c.forces.has(a)) c.force(a, null);
      else this.setBit(a, !((c.extI[p.byte] >> p.bit) & 1));
      this.update();
    }
    renderModCard() {
      const card = this.body.querySelector('#modCard');
      if (!card) return;
      const h = this.hw, sel = this.selMod;
      let html;
      if (sel === 'CPU') {
        const ci = S.HW.CPU[h.cpu];
        html = `<h3>CPU ${esc(h.cpu)} <span class="badge" id="cardBadge"></span></h3><div class="kv">
          <span>订货号</span><span class="mono">${esc(ci.order)}</span>
          <span>本体 I/O</span><span>${ci.di} 入 / ${ci.dq} 出（${ci.out === 'relay' ? '继电器' : '晶体管'}输出，${ci.supply === 'DC' ? 'DC 24V' : 'AC 85–264V'} 供电）</span>
          <span>数据区</span><span>V 区 ${ci.v / 1024} KB（VB0 ~ VB${ci.v - 1}）</span>
          <span>扩展能力</span><span>${ci.em ? `最多 ${ci.em} 个扩展模块 + 1 块信号板` : '紧凑型，不能扩展'}</span>
          <span>信号板</span><span>${h.sb ? 'SB ' + esc(h.sb) : '无'}</span>
          <span>程序</span><span>${this.result ? (this.result.errors.length ? `<span class="badge bad">${this.result.errors.length} 个错误</span>` : `${this.result.stats.blocks} 个块 · ${this.result.stats.instructions} 条指令`) : '未载入'}</span>
          <span>系统字节</span><span class="mono" id="cardSm"></span></div>`;
      } else {
        const n = +sel.replace('EM', ''), cfg = h.em[n];
        const type = cfg;
        if (!type) { card.innerHTML = '<p class="hint">空槽位。</p>'; return; }
        const e = S.HW.EM[type], bI = 8 + 4 * n, bA = 16 + 16 * n;
        const rng = [];
        if (e.di) rng.push(`输入 I${bI}.0 ~ I${bI + ((e.di - 1) >> 3)}.${(e.di - 1) & 7}`);
        if (e.dq) rng.push(`输出 Q${bI}.0 ~ Q${bI + ((e.dq - 1) >> 3)}.${(e.dq - 1) & 7}`);
        if (e.ai) rng.push(`AIW${bA} ~ AIW${bA + 2 * (e.ai - 1)}`);
        if (e.aq) rng.push(`AQW${bA} ~ AQW${bA + 2 * (e.aq - 1)}`);
        html = `<h3>EM ${n} · ${esc(type)} <span class="badge" id="cardBadge"></span></h3><div class="kv">
          <span>订货号</span><span class="mono">${esc(e.order)}</span>
          <span>系统块组态</span><span>${esc(type)}</span>
          <span>地址</span><span class="mono">${rng.join('<br>') || '—'}</span>
          <span>SM 字节</span><span class="mono" id="cardSm"></span></div>
          <p class="hint" style="margin-top:8px">在「硬件组态」中可以更换扩展模块。</p>`;
      }
      card.innerHTML = html;
    }

    /* ================= SIM 表 ================= */
    renderSim() {
      const isIQ = (a) => { const p = S.parseAddr(a); return p && p.k === 'bit' && (p.area === 'I' || p.area === 'Q'); };
      this.body.innerHTML = `
        <div class="bar"><span class="hint" style="margin-right:auto">位地址点「修改」列的方框直接翻转；I / Q 位可以强制。数值行填好修改值按回车或「→」写入。</span>
          <button class="btn" data-a="wsyms">＋ 添加全部符号</button></div>
        <table class="g" id="simT"><thead><tr><th style="width:26px"></th><th>名称</th><th>地址</th><th>显示格式</th><th>监视值</th><th>修改</th><th>强制</th></tr></thead><tbody>
        ${this.watch.map((w, i) => {
          const bit = defFmt(w.addr) === 'bool';
          return `<tr data-i="${i}"><td><button class="x" data-a="wdel" data-i="${i}" title="删除">✕</button></td>
            <td>${esc(this.names[w.addr] || '')}</td><td class="mono"><b>${esc(w.addr)}</b></td>
            <td><select class="wfmt">${(bit ? ['bool'] : /^[TC]\d/i.test(w.addr) ? ['dec'] : ['dec', 'udec', 'hex', 'bin', ...(/^(V|M|SM|L|I|Q|S)D|^AC/i.test(w.addr) ? ['real'] : [])]).map((f) => `<option value="${f}" ${f === w.fmt ? 'selected' : ''}>${FMT[f]}</option>`).join('')}</select></td>
            <td class="mono val"></td>
            <td>${bit ? `<input type="checkbox" class="wbit" title="点一下翻转">` : `<input type="text" class="wval" style="width:110px" placeholder="修改值"> <button class="btn" data-a="wpoke" data-i="${i}" style="padding:2px 8px">→</button>`}</td>
            <td>${isIQ(w.addr) ? `<input type="checkbox" class="wfrc" title="强制">` : ''}</td></tr>`;
        }).join('')}
        <tr class="add"><td></td><td colspan="6"><input type="text" id="wAdd" style="width:260px" placeholder="＋ 添加地址，如 VW100、M0.0、VD100、T37，回车"> <span class="hint">也可以填符号名</span></td></tr>
        </tbody></table>`;
      const tb = this.body.querySelector('#simT');
      this.simRows?.destroy();
      this.simRows = S.trackRows(this.body, tb.querySelectorAll('tr[data-i]'),()=>this.updSim());
      tb.querySelectorAll('tr[data-i]').forEach((tr) => {
        const i = +tr.dataset.i, w = this.watch[i];
        tr.querySelector('.wfmt').addEventListener('change', (e) => { w.fmt = e.target.value; this.update(); });
        const p=S.parseAddr(w.addr);
        try { this.cpu.peek(w.addr); }
        catch(err) {
          for(const el of tr.querySelectorAll('.wbit,.wval,.wfrc,[data-a=wpoke]')) { el.disabled=true;el.title=err.message; }
          return;
        }
        if (p?.area==='SM' || p?.k==='HC') {
          try {
            if (p.k==='HC') throw new Error('高速计数器仅供监视');
            this.cpu.checkWrite(p.area,p.byte,w.addr,p.size);
          } catch (err) {
            for (const el of tr.querySelectorAll('.wbit,.wval,[data-a=wpoke]')) { el.disabled=true; el.title=err.message; }
          }
        }
        const vb = tr.querySelector('.wbit');
        if (vb) vb.addEventListener('change', () => this.setBit(w.addr, vb.checked ? 1 : 0));
        const fr = tr.querySelector('.wfrc');
        if (fr) fr.addEventListener('change', () => { if (fr.checked) this.cpu.force(w.addr, this.desiredBit(w.addr)); else this.cpu.force(w.addr, null); this.update(); });
        const vv = tr.querySelector('.wval');
        if (vv) vv.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.pokeRow(i); });
      });
      const add = this.body.querySelector('#wAdd');
      add.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        let v = add.value.trim(); if (!v) return;
        const sym = Object.entries(this.names).find(([, n]) => n === v); if (sym) v = sym[0];
        v = v.toUpperCase();
        try { this.cpu.peek(v); } catch (err) { add.style.borderColor = 'var(--bad)'; add.title = err.message; this.toast(err.message); return; }
        const existing = this.watch.findIndex(w => w.addr === v);
        if (existing >= 0) {
          const row = tb.querySelector(`tr[data-i="${existing}"]`);
          row.scrollIntoView({block:'center'}); row.querySelector('.wfmt').focus();
          this.toast(v + ' 已在监视表中'); return;
        }
        this.watch.push({ addr: v, fmt: defFmt(v) }); this.renderSim(); this.update();
        this.body.querySelector('#wAdd').focus();
      });
    }
    desiredBit(addr) {
      const c=this.cpu,p=S.parseAddr(addr);
      if(c.forces.has(addr)) return c.forces.get(addr).v;
      if(p.area==='I') return (c.extI[p.byte]>>p.bit)&1;
      return c.peek(addr);
    }
    setBit(addr, v) {
      const c = this.cpu, p = S.parseAddr(addr);
      if (c.forces.has(addr)) c.force(addr, v);
      else if (p.area === 'I') c.setInput(addr, v);
      else if (p.area === 'Q') c.force(addr, v);
      else c.poke(addr, v);
      this.update();
    }
    pokeRow(i) {
      const w = this.watch[i], tr = this.body.querySelector(`tr[data-i="${i}"]`), inp = tr && tr.querySelector('.wval');
      if (!inp || inp.disabled) return;
      const s = inp.value.trim(); if (!s) return;
      let v;
      if (/^16#[0-9a-f]+(_[0-9a-f]+)*$/i.test(s)) v = parseInt(s.slice(3).replaceAll('_', ''), 16);
      else if (/^2#[01]+(_[01]+)*$/.test(s)) v = parseInt(s.slice(2).replaceAll('_', ''), 2);
      else if (w.fmt === 'real' ? /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s) : /^[+-]?\d+$/.test(s)) v = Number(s);
      const a = S.parseAddr(w.addr), bits = (a.size || (a.k === 'T' || a.k === 'C' ? 2 : 4)) * 8;
      if (!Number.isFinite(v) || (w.fmt === 'real' ? !Number.isFinite(Math.fround(v)) : v < -(2 ** (bits - 1)) || v >= 2 ** bits)) {
        inp.style.borderColor = 'var(--bad)'; this.toast('数值格式不正确或超出地址范围'); return;
      }
      try {
        const c=this.cpu;
        c.watchAddress(w.addr);
        if (a.area==='AI') c.setAI(w.addr,v>32767?v-65536:v);
        else if (a.area==='I') {
          const view=new DataView(c.extI.buffer);
          if (a.size===1) view.setUint8(a.byte,v);
          else if(a.size===2) view.setUint16(a.byte,v);
          else if(w.fmt==='real') view.setFloat32(a.byte,v);
          else view.setUint32(a.byte,v);
        } else c.poke(w.addr,v,w.fmt==='real'?'real':undefined);
        inp.style.borderColor=''; inp.value='';
      } catch (err) { this.toast(err.message); }
      this.update();
    }
    fmtVal(addr, fmt) {
      const c = this.cpu, p = S.parseAddr(addr);
      const v = c.peek(addr, fmt === 'real' ? 'real' : undefined);
      if (typeof v === 'object') return `${v.cur}  <span class="pill${v.bit ? ' t' : ''}">${v.bit ? '到' : '—'}</span>`;
      if (fmt === 'bool') return `<span class="pill${v ? ' t' : ''}">${v ? 'TRUE' : 'FALSE'}</span>`;
      const size = p.k === 'mem' ? p.size : 4, bits = size * 8, u = size === 4 ? v >>> 0 : v & ((1 << bits) - 1);
      if (fmt === 'real') return S.fmtReal(v);
      if (fmt === 'hex') return '16#' + u.toString(16).toUpperCase().padStart(size * 2, '0');
      if (fmt === 'bin') return '2#' + u.toString(2).padStart(bits, '0').replace(/(.{4})(?=.)/g, '$1_');
      if (fmt === 'udec') return String(u);
      return String(v);
    }

    /* ================= 程序状态 ================= */
    renderStatus() {
      this.monitor?.destroy();
      this.body.scrollTop = 0;
      this.monitor = new S.Monitor(this);
    }

    /* ================= 程序块 ================= */
    renderProg() {
      const r = this.result, c = this.cpu;
      const ops = r ? Object.entries(r.stats.ops).sort((a, b) => b[1] - a[1]) : [];
      this.body.innerHTML = `
        <div class="callout">在这里导入 AWL 文本并编译。也可以点「连接教程」，了解如何从 MicroWIN 下载到仿真 CPU。</div>
        <div class="bar" style="margin-top:12px"><button class="btn pri" data-a="imp">导入程序（.awl）…</button><button class="btn" data-a="db">导入数据块…</button><button class="btn" data-a="sym">导入符号表…</button><button class="btn" data-a="sample">载入示例程序</button><button class="btn" data-a="clear">清空</button>
          <label class="hint" style="margin-left:auto">扫描周期 <input id="scanMs" type="number" min="1" max="500" value="${c.scanMs}" style="width:64px"> ms</label></div>
        <p class="hint">MicroWIN SMART：文件 → 导出 → POU，把主程序、子程序、中断一起导出成 .awl（可以多选）。GBK / UTF-8 都能读。${this.symCount ? ` · 已导入符号 ${this.symCount} 个` : ''}${this.dbText ? ' · 已导入数据块' : ''}</p>
        <h3>程序块</h3>
        ${c.blocks && c.blocks.length ? `<table class="g"><thead><tr><th>块</th><th>名称</th><th>指令数</th><th>局部变量</th><th>来源文件</th></tr></thead><tbody>${c.blocks.map((b) => `<tr><td class="mono"><b>${b.kind}${b.num}</b></td><td>${esc(b.name)}</td><td>${b.ins.length}</td><td>${b.locals.length ? b.locals.map((v) => `<span class="mono">${esc(v.name)}</span>`).join('、') : '—'}</td><td class="hint">${esc(b.file)}</td></tr>`).join('')}</tbody></table>` : '<p class="hint">还没有程序。点「载入示例程序」试一下。</p>'}
        <h3>编译结果</h3>
        ${!r ? '<p class="hint">—</p>' : r.errors.length ? `<p style="color:var(--bad);font-weight:600">${r.errors.length} 个错误，不能 RUN：</p><ul class="errs">${r.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : `<p class="okmsg">✔ 编译通过：${r.stats.blocks} 个块，${r.stats.instructions} 条指令，可以 RUN。</p>`}
        ${r?.warnings.length ? `<h3>未完整仿真的指令</h3><ul class="errs">${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
        ${ops.length ? `<h3>用到的指令</h3><p class="mono" style="font-size:12px;line-height:1.9;color:var(--muted)">${ops.map(([k, n]) => `${esc(k)}×${n}`).join('　')}</p>` : ''}`;
      const sm = this.body.querySelector('#scanMs');
      sm.addEventListener('change', () => {
        c.scanMs = Math.max(1, Math.min(500, Math.round(+sm.value || 1))); sm.value = c.scanMs;
      });
    }

    /* ================= 诊断缓冲区 ================= */
    renderDiag() {
      const d = this.cpu.diag;
      this.diagShown = d.length ? d[0].n : 0;
      this.body.innerHTML = `
        <div class="bar"><span class="hint" style="margin-right:auto">CPU 的事件记录，最新的在最上面（最多 200 条）。时间是 PLC 实时时钟。</span><button class="btn" data-a="diagclr">清空</button></div>
        <table class="g dg"><thead><tr><th style="width:50px">序号</th><th style="width:190px">时间</th><th>事件</th></tr></thead><tbody>
        ${d.length ? d.map((x) => `<tr><td class="mono">${x.n}</td><td class="mono">${x.time}</td><td class="c-${x.cls}">${esc(x.msg)}</td></tr>`).join('') : '<tr><td colspan="3" class="hint">暂无事件</td></tr>'}</tbody></table>`;
    }

    /* ================= 硬件组态 ================= */
    renderHw() {
      const h = this.hw, ci = S.HW.CPU[h.cpu];
      const opt = (list, v, empty) => (empty ? `<option value="">${empty}</option>` : '') + list.map((x) => `<option value="${x}" ${x === v ? 'selected' : ''}>${x}</option>`).join('');
      const lay = this.cpu.hw, pts = S.HW.points(lay);
      const rng = (a) => (a.length ? `${a[0].addr} ~ ${a[a.length - 1].addr}` : '—');
      this.body.innerHTML = `
        <div class="rackwrap" style="margin-top:12px">${XD.PlcRack.rack(h, null)}</div>
        <h3>系统块</h3>
        <div class="card"><div class="hwgrid">
          <label>CPU<select id="hwCpu">${opt(CPU_LIST, h.cpu)}</select></label>
          <label>信号板 SB<select id="hwSb" ${ci.sb ? '' : 'disabled'}>${opt(SB_LIST, h.sb, '（无）')}</select></label>
          ${Array.from({ length: 6 }, (_, i) => `<label>EM ${i}<select class="emSel" ${ci.em ? '' : 'disabled'}>${opt(EM_LIST, h.em[i], '（空）')}</select></label>`).join('')}
        </div>
        <div class="bar" style="margin-top:10px"><button class="btn pri" data-a="applyhw">应用组态</button><span class="hint">程序会重新编译、CPU 停到 STOP。${esc(h.cpu)} 的 V 区：VB0 ~ VB${lay.vSize - 1}</span></div>
        ${lay.errors.length ? `<ul class="errs">${lay.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}</div>
        <h3>地址分配</h3>
        <table class="g"><thead><tr><th>位置</th><th>型号</th><th>订货号</th><th>数字量输入</th><th>数字量输出</th><th>模拟量输入</th><th>模拟量输出</th></tr></thead><tbody>
        ${lay.mods.map((m) => { const f = (arr) => rng(arr.filter((p) => p.mod === m.slot)); return `<tr><td>${m.slot}</td><td><b>${m.type}</b></td><td class="mono">${m.order}</td><td class="mono">${f(pts.di)}</td><td class="mono">${f(pts.dq)}</td><td class="mono">${f(pts.ai)}</td><td class="mono">${f(pts.aq)}</td></tr>`; }).join('')}
        </tbody></table>`;
      const cpuSel = this.body.querySelector('#hwCpu');
      cpuSel.onchange = () => {
        const next = S.HW.CPU[cpuSel.value];
        this.body.querySelector('#hwSb').disabled = !next.sb;
        this.body.querySelectorAll('.emSel').forEach((sel,i) => { sel.disabled = i >= next.em; });
      };
    }

    /* ================= 刷新 ================= */
    update() {
      if (!this.host || !this.body || !this.host.contains(this.body)) return;
      this.link.paintCpu();
      const c = this.cpu, st = c.status();
      const q = (s) => this.host.querySelector(s);
      const lamp = (id, on) => { const el = q(id); if (el) el.classList.toggle('on', !!on); };
      lamp('#ledRun', st.mode === 'RUN'); lamp('#ledStop', st.mode !== 'RUN'); lamp('#ledErr', st.fault || (c.main && st.errors.length)); lamp('#ledFrc', st.forced > 0);
      const running = st.mode === 'RUN';
      const disabled = (sel, flag) => { const b = q(sel); if (b && b.disabled !== !!flag) b.disabled = !!flag; };
      disabled('[data-a=run]', (running && this.app.engine.running));
      disabled('[data-a=stop]', !running);
      disabled('[data-a=unforce]', !st.forced);
      const info = q('#plcInfo');
      const state = st.fault || (st.errors.length ? st.errors[0] : !this.app.engine.running ? '仿真暂停' : running ? '正在扫描' : '已停止');
      const t = state + (st.forced ? ' · 强制 ' + st.forced + ' 点' : '');
      if (info && info.textContent !== t) { info.textContent = t; info.title = st.fault || st.stopReason || t; }
      const cpu = document.getElementById('navCpu');
      const summary = 'CPU ' + c.cfg.cpu + ' · ' + '独立仿真' + '\n' + (c.cfg.em.length ? c.cfg.em.map(x => 'EM ' + x).join(' / ') : '未接扩展模块');
      if (cpu && cpu.textContent !== summary) cpu.textContent = summary;
      if (this.page === 'plc:dev') this.updDev();
      if (this.page === 'plc:sim') this.updSim();
      if (this.page === 'plc:modbus') this.mbStatus();
      if (this.page === 'plc:status') this.monitor?.update();
      if (this.page === 'plc:diag' && c.diag.length && c.diag[0].n !== this.diagShown) this.renderDiag();
    }
    updDev() {
      const c = this.cpu, svg = this.body.querySelector('svg.rk');
      if (!svg) return;
      const run = c.mode === 'RUN';
      for (const {el,a,p} of this.inputButtons || []) {
        const forced = c.forces.get(a);
        const v = forced ? forced.v : ((c.extI[p.byte] >> p.bit) & 1);
        const state = forced ? 'F' + v : String(v);
        if (el.lastElementChild.textContent !== state) {
          el.lastElementChild.textContent = state;
          el.setAttribute('aria-pressed',String(!!v));
          el.classList.toggle('forced',!!forced);
        }
      }
      svg.querySelectorAll('.rk-io').forEach((g) => {
        const a = g.dataset.a, p = S.parseAddr(a);
        const on = p.area==='I' ? this.desiredBit(a) : c.getOutput(a);
        g.classList.toggle('on', !!on); g.classList.toggle('forced', c.forces.has(a));
      });
      const set = (sel, cls, on) => svg.querySelectorAll(sel).forEach((el) => el.classList.toggle(cls, !!on));
      set('[data-mod="CPU"] .rk-stled.run', 'on', run);
      set('[data-mod="CPU"] .rk-stled.stop', 'on', !run);
      set('[data-mod="CPU"] .rk-stled.err', 'on', c.fault || (c.main && c.errors.length));
      set('.rk-led.link', 'on', true);
      svg.querySelectorAll('.rk-mod.em').forEach((g) => {
        g.querySelectorAll('.rk-ch').forEach(ch=>ch.classList.add('ok'));
        const d = g.querySelector('.rk-stled.diag');
        d.classList.add('ok');
        g.classList.toggle('sel', this.selMod === g.dataset.mod);
      });
      svg.querySelector('[data-mod="CPU"]').classList.toggle('sel', this.selMod === 'CPU');
      this.body.querySelectorAll('[data-ai]').forEach((row) => {
        const v = c.extAI.getInt16(S.parseAddr(row.dataset.ai).byte), r = row.querySelector('input');
        if (r.disabled || document.activeElement !== r) r.value = (v / 27648) * 20;
        if (row._raw === v) return;
        row._raw = v;
        row.querySelector('.v').innerHTML = `${((v / 27648) * 20).toFixed(2)} mA<small>${v}</small>`;
      });
      this.body.querySelectorAll('[data-aq]').forEach((row) => {
        const v = c.getAQ(row.dataset.aq);
        row.querySelector('.aqbar i').style.width = Math.max(0, Math.min(100, (v / 27648) * 100)) + '%';
        if (row._raw === v) return;
        row._raw = v;
        row.querySelector('.v').innerHTML = `${((v / 27648) * 20).toFixed(2)} mA<small>${v}</small>`;
      });
      const b = this.body.querySelector('#cardBadge');
      if (b) {
        let txt = '正常', cls = '';
        if (this.selMod === 'CPU') { txt = c.fault ? '故障' : c.mode; cls = c.fault ? 'bad' : c.mode === 'RUN' ? '' : 'warn'; }
        b.textContent = txt; b.className = 'badge ' + cls;
      }
      const sm = this.body.querySelector('#cardSm');
      if (sm) {
        const SM = c.mem.SM, h2 = (v) => '16#' + v.toString(16).toUpperCase().padStart(2, '0');
        sm.textContent = this.selMod === 'CPU' ? `SMB6 = ${h2(SM[6])}　SMB7 = ${h2(SM[7])}` : (() => { const n = +this.selMod.replace('EM', ''); return `SMB${8 + 2 * n} = ${h2(SM[8 + 2 * n])}（ID）　SMB${9 + 2 * n} = ${h2(SM[9 + 2 * n])}（错误）`; })();
      }
    }
    updSim() {
      const c = this.cpu;
      this.simRows?.visible.forEach((tr) => {
        const w = this.watch[+tr.dataset.i];
        if (!w) return;
        let html;
        try {
          html=this.fmtVal(w.addr,w.fmt);
          const p=S.parseAddr(w.addr);
          let pending=false;
          if(p?.area==='AI') pending=c.extAI.getInt16(p.byte)!==c.dv.AI.getInt16(p.byte);
          if(p?.area==='I' && p.k==='mem') {
            for(let j=p.byte;j<p.byte+p.size;j++) pending ||= c.extI[j]!==c.mem.I[j];
          }
          if(p?.k==='bit' && (p.area==='I' || c.forces.has(w.addr))) pending=this.desiredBit(w.addr)!==c.peek(w.addr);
          if(pending) html+=' <small class="pending-io">待扫描</small>';
        } catch(e) { html=`<span style="color:var(--bad)">✖ ${esc(e.message)}</span>`; }
        const td = tr.querySelector('.val'); if (td._value !== html) { td.innerHTML = html; td._value = html; }
        const forced = c.forces.has(w.addr);
        td.classList.toggle('fx', forced);
        const vb = tr.querySelector('.wbit'); if (vb) { try { vb.checked = !!this.desiredBit(w.addr); } catch (e) { /* 地址无效 */ } }
        const fr = tr.querySelector('.wfrc'); if (fr) fr.checked = forced;
      });
    }
  }

  async function readText(f) {
    const buf = await f.arrayBuffer(), u8 = new Uint8Array(buf);
    if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
    const t = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    return t.includes('�') ? new TextDecoder('gbk').decode(buf) : t;
  }

  XD.PlcUI = PlcUI;
})();
