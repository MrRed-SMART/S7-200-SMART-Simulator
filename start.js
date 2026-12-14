// 同一套工作台用于桌面和离线网页，只有桌面版提供本机直连。
(function () {
  const XD = window.XD, q = selector => document.querySelector(selector);
  function put(selector, value) {
    const el = q(selector);
    if (el.textContent !== value) el.textContent = value;
  }
  const app = XD.app = {
    mode:'plc', engine:{running:true,speed:1},
    advance(ms) { this.plcUI.cpu.tick(ms); },
    showPage(id) {
      if (this.page === id) return;
      this.page = id;
      const entry = this.plcUI.groups().flatMap(g=>g.items).find(i=>i.id===id);
      put('#pageTitle',entry.title);
      put('#pageHint',(window.smartSim?.s7?'· ':'· 离线网页 · ')+entry.hint);
      this.plcUI.renderTree();
      this.plcUI.show(id,q('#page'));
      this.refresh();
    },
    refresh() {
      this.plcUI.update();
      const c = this.plcUI.cpu;
      const t = Math.floor(c.t/1000), pad = n=>String(n).padStart(2,'0');
      put('#simTime', Math.floor(t/3600)+':'+pad(Math.floor(t/60)%60)+':'+pad(t%60));
      const error = c.fault || c.errors[0] || c.warnings[0];
      put('#alarmBadge',error ? '提示' : '正常');
      q('#alarmBadge').classList.toggle('bad',!!error);
      put('#alarmText',error || '');
      put('#clockState',!this.engine.running ? '仿真暂停' : this.clock?.late ? '仿真滞后 · 建议降低倍速' : '仿真时钟 '+this.engine.speed+'×');
      put('#status .right','独立 CPU   ·   '+c.scanMs+' ms / 扫描   ·   已扫描 '+c.scanCount+' 次');
    }
  };
  if (window.smartSim?.s7) {
    document.title='S7-200 SMART 仿真器 · 独立桌面版';
  }
  app.plcUI = new XD.PlcUI(app);
  app.plcUI.loadSample();
  q('#toggleNav').onclick = () => document.body.classList.toggle('nav-fold');
  q('#openProgram').onclick = () => app.showPage('plc:prog');
  app.showPage('plc:status');
  XD.mountSimulation(app);
})();
