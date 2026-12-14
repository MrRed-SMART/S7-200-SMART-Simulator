// 一处显示本机直连设置、两端操作和实际连接状态。网页模式只展示说明。
(function () {
  const S = window.XD.SMART;
  const put = (el,value) => { if (el && el.textContent !== value) el.textContent=value; };
  const states = {
    web:'离线网页', off:'未开启', busy:'连接中', waiting:'等待连接', connected:'已连接', error:'开启失败'
  };
  class LinkGuide {
    constructor(ui) {
      this.ui=ui;
      this.api=window.smartSim?.s7;
      this.available=[];
      this.selected='';
      this.state={on:false,sessions:0,state:'off'};
      this.button=document.getElementById('btnGuide');
      this.button.onclick=()=>this.open();
      if (!this.api) return;
      const api=this.api;
      const adapter=S.s7Adapter(()=>ui.cpu,{
        onDataBlock:bytes=>ui.loadDataImage(bytes),
        onSystemBlock:cfg=>ui.loadSystemBlock(cfg)
      });
      api.onCall(async (method,args)=>{
        if (method==='loadProgram') return ui.loadDownloaded(...args);
        if (!Object.hasOwn(adapter,method)) throw new Error('未支持的仿真操作');
        const r=await adapter[method](...args);
        if (method==='run' && r?.ok && !ui.app.engine.running) ui.app.setRunning(true);
        if (method==='run' || method==='stop') ui.app.refresh();
        return r;
      });
      api.onLog(e=>{
        ui.cpu.log('MicroWIN · '+e.msg,e.level);
        if (e.level==='err') ui.toast(e.msg);
      });
      api.onState(s=>this.sync(s));
      api.status().then(s=>this.sync(s)).catch(e=>this.error(e));
    }
    sync(status) {
      this.state=status;
      if (status.on && status.host) this.selected=status.host;
      this.paint();
    }
    error(e) {
      this.notice=e.message || '未能读取本机通信状态。';
      this.paint();
    }
    key() {
      if (!this.api) return 'web';
      if (this.busy || this.state.state==='busy') return 'busy';
      if (this.state.on) return this.state.sessions>0 ? 'connected' : 'waiting';
      return this.state.state==='error' ? 'error' : 'off';
    }
    paint() {
      const key=this.key(), status=this.state;
      const badge=document.getElementById('linkState');
      if(badge) { put(badge,states[key]); badge.className=key; }
      if(!this.dlg?.open) return;
      const q=id=>this.dlg.querySelector('#'+id);
      this.dlg.dataset.state=key;
      put(q('connState'),states[key]);
      const ip=status.on ? status.host : this.selected;
      const selected=this.available.find(i=>i.ip===ip);
      const busy=key==='busy', web=key==='web', on=status.on;
      q('connSelect').disabled=busy || web || on || this.refreshing;
      q('connRefresh').disabled=busy || on || this.refreshing;
      q('connToggle').disabled=busy || (!on && (!ip || this.refreshing));
      q('connCoordinate').hidden=!status.cooperate || on || ip!==status.host || busy;
      q('connCopy').disabled=!ip || busy;
      put(q('connToggle'),on?'断开直连':busy?'正在开启…':'开启直连');
      put(q('connIP'),web?'请查看桌面版':ip || '请先选择网卡');
      const nic=selected?.description || selected?.name;
      put(q('connAdapter'),nic ? nic+'  ·  TCP/IP' : '选择与仿真器相同的网卡，接口选 TCP/IP');
      const help={
        web:'网页可离线练习。连接编程软件时，请打开 Windows 独立桌面版。',
        off:this.refreshing?'正在读取本机网卡…':selected?.loopback?'回环地址用于本机测试。MicroWIN 建议选 PLCSIM 虚拟网卡。':
          selected?'点「开启直连」，看到「等待连接」再打开 MicroWIN。':'选择本机仿真用网卡，建议使用 PLCSIM 虚拟网卡。',
        busy:'正在准备本机通信…',
        waiting:'仿真器已准备好。请在 MicroWIN 端添加下方 IP，打开在线监视。',
        connected:'S7 通信已建立。可在下方确认 CPU 模式和扫描状态。',
        error:status.msg || '请检查网卡和端口，处理后重试。'
      };
      put(q('connMessage'),this.notice || help[key]);
      this.paintCpu();
    }
    paintCpu() {
      if (!this.dlg?.open) return;
      const c=this.ui.cpu;
      const program = c.errors.length ? '程序未就绪' : c.warnings.length ? '部分指令未执行' :
        this.ui.sampleOn ? '内置示例' : this.ui.sources.some(s=>s.fromPlc)?'已接收下载':'本地程序';
      const run=c.mode==='RUN' ? this.ui.app.engine.running?'RUN · 扫描中':'RUN · 仿真暂停' : 'STOP';
      put(this.dlg.querySelector('#connCpu'),c.cfg.cpu+'  ·  '+program+'  ·  '+run);
      const bit=c.mode==='RUN' && c.scanCount>0 ? c.peek('SM0.5') : '—';
      const clock=this.dlg.querySelector('#connClock');
      if (clock.dataset.bit!==String(bit)) {
        clock.dataset.bit=String(bit); put(clock,'SM0.5   '+bit);
      }
      this.dlg.querySelector('#connRun').hidden=!this.api || !this.ui.sampleOn || (c.mode==='RUN' && this.ui.app.engine.running);
      const read=this.dlg.querySelector('#connRead');
      const first=!this.api ? '在桌面版点「运行示例」，' :
        c.mode==='RUN' && this.ui.app.engine.running ? '保持 1× 倍速，' :
        this.ui.sampleOn ? '点「运行示例」，' :
        !c.main || c.errors.length ? '先返回「程序块」载入可运行的程序，点 RUN，' : '返回工作台点 RUN，';
      put(read,first+'在 MicroWIN 的「状态图表」填入 SM0.5，开启「图表状态」。两边数值都在 0 和 1 之间变化，就读到了仿真 CPU。');
    }
    async refresh() {
      if (!this.api || this.refreshing || this.state.on && this.available.length) return;
      this.refreshing=true; this.notice=''; this.paint();
      try {
        const list=await this.api.ifaces();
        this.available=list;
        this.refreshedAt=performance.now();
        const previous=this.state.on ? this.state.host : this.selected;
        this.selected=list.find(i=>i.ip===previous)?.ip || list.find(i=>i.recommended)?.ip || '';
        const select=this.dlg.querySelector('#connSelect');
        select.replaceChildren(new Option('选择本机 IPv4 网卡',''));
        for(const i of list) {
          const suffix=i.recommended?' · PLCSIM':i.loopback?' · 本机回环':'';
          select.add(new Option(i.name+suffix+'  /  '+i.ip,i.ip));
        }
        select.value=this.selected;
        if(!list.length) this.notice='本机没有可用的 IPv4 地址。检查网卡后点「刷新」。';
      } catch(e) { this.error(e); }
      finally { this.refreshing=false; this.paint(); }
    }
    async toggle(cooperate=false) {
      if(!this.api || this.busy || (!this.selected && !this.state.on)) return;
      this.busy=true; this.notice=''; this.paint();
      try {
        this.sync(await (this.state.on ? this.api.stop() :
          cooperate ? this.api.coordinate(this.selected) : this.api.start(this.selected)));
      } catch(e) { this.error(e); }
      finally { this.busy=false; this.paint(); }
    }
    build() {
      const d=this.dlg=document.createElement('dialog');
      d.id='connectionGuide';
      d.setAttribute('aria-labelledby','connectionTitle');
      d.innerHTML=`
        <div class="conn-head"><h2 id="connectionTitle">MicroWIN 直连</h2>
          <span id="connState" role="status"></span>
          <button id="connClose" aria-label="关闭连接教程" title="关闭教程（Esc）">×</button></div>
        <div class="conn-body">
          <p class="conn-purpose">没有实体 PLC，也能在同一台电脑上用编程软件调试程序。</p>
          <div class="conn-flow">
            <div><b>STEP 7-Micro/WIN SMART</b><span>写程序 · 下载 · 在线监控</span></div>
            <div class="conn-wire"><span>本机 TCP/IP</span><i></i></div>
            <div><b>200 SMART 仿真 CPU</b><span>执行程序 · 模拟输入 · 查看输出</span></div>
          </div>
          <section class="conn-step" id="connLocal"><b>1</b><div>
            <h3>先在桌面仿真器开启直连</h3>
            <p>优先选 PLCSIM 虚拟网卡。同一台电脑只需开启一处直连。</p>
            <div id="connControls">
              <select id="connSelect" aria-label="本机仿真网卡"><option>选择本机 IPv4 网卡</option></select>
              <button id="connRefresh">刷新</button>
              <button id="connToggle" class="conn-primary">开启直连</button>
            </div>
            <p id="connMessage" role="status"></p>
            <button id="connCoordinate" hidden>协调端口</button>
          </div></section>
          <section class="conn-step" id="connRemote"><b>2</b><div>
            <h3>在 MicroWIN 中选择这台仿真 CPU</h3>
            <p>双击项目树的「通信」，选同一张网卡的 TCP/IP 接口。点「添加 CPU」，填下方 IP，确定后选中该 CPU，再点「确定」。</p>
            <div class="conn-address">
              <div><span id="connAdapter"></span><strong id="connIP"></strong></div><button id="connCopy">复制 IP</button>
            </div>
            <p class="conn-note">只填 IP，不加端口。核对地址后再下载，下载会替换仿真器内的程序。</p>
          </div></section>
          <section class="conn-step" id="connCheck"><b>3</b><div>
            <h3>先验证通信，再下载程序</h3>
            <p id="connRead">点「运行示例」后，在 MicroWIN 的「状态图表」填入 SM0.5，开启「图表状态」。两边的数值都在 0 和 1 之间变化，就读到了仿真 CPU。</p>
            <div class="conn-result"><span id="connCpu"></span><b id="connClock">SM0.5 · —</b><button id="connRun">运行示例</button></div>
          </div></section>
          <details class="conn-help">
            <summary>一直在等待连接，或者看不到数值变化？</summary>
            <p>「等待连接」表示直连已开启。请使用「添加 CPU」手动填 IP，本版无需搜索。网卡在 Windows 中的名称可能与 MicroWIN 不同，请核对上方网卡描述。</p>
            <p>「已连接」只表示通信已建立。若读数不动，请确认 CPU 为 RUN、仿真未暂停，倍速设为 1×。结束在线监视后，连接可能回到等待状态。</p>
            <p>若提示端口占用，先检查其他仿真器是否开着直连。换网卡时先断开，刷新后再选。程序问题请看「程序块」和「诊断缓冲区」。</p>
          </details>
        </div>
        <div class="conn-bottom"><span>关闭教程会保留当前连接。</span><button id="connBack">返回工作台</button></div>`;
      document.body.append(d);
      const q=id=>d.querySelector('#'+id);
      q('connClose').onclick=q('connBack').onclick=()=>d.close();
      q('connControls').hidden=q('connCopy').hidden=!this.api;
      if(!this.api) {
        q('connRemote').querySelector('p').textContent='在 Windows 桌面版开启直连后，打开 MicroWIN 的「通信」，选择同一张网卡的 TCP/IP 接口。点「添加 CPU」，填桌面版显示的 IP，选中后确定。';
        q('connCheck').querySelector('.conn-result').hidden=true;
        d.querySelector('.conn-bottom span').textContent='网页只演示连接步骤。';
      }
      q('connRun').onclick=()=>{
        const ui=this.ui;
        if(!this.api || !ui.sampleOn) return;
        const r=ui.cpu.run();
        if(!r.ok) {this.notice=r.msg;this.paint();return;}
        ui.app.setRunning(true);
        this.paintCpu();
      };
      q('connSelect').onchange=e=>{
        this.selected=e.target.value;
        if(!this.state.on && this.state.state==='error') this.state={state:'off',on:false};
        this.notice=''; this.paint();
      };
      q('connRefresh').onclick=()=>this.refresh();
      q('connToggle').onclick=()=>this.toggle();
      q('connCoordinate').onclick=()=>this.toggle(true);
      q('connCopy').onclick=async()=>{
        try {
          await this.api.copyIP(this.selected);
          put(q('connCopy'),'已复制');
          clearTimeout(this.copyTimer);
          this.copyTimer=setTimeout(()=>put(q('connCopy'),'复制 IP'),1600);
        } catch { this.notice='请选中上面的地址，按 Ctrl+C 复制。'; this.paint(); }
      };
    }
    open() {
      if(!this.dlg) this.build();
      if(this.dlg.open) return;
      this.notice=''; this.dlg.showModal();
      this.dlg.querySelector('.conn-body').scrollTop=0;
      this.paint();
      if(!this.available.length || performance.now()-this.refreshedAt>30000) this.refresh();
    }
  }
  S.LinkGuide=LinkGuide;
})();
