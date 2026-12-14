// 仿真时间和 UI 刷新分别计时。欠下的时间留到后续任务执行，避免在一帧里追赶数千次扫描。
(function () {
  const XD = window.XD;
  class SimulationClock {
    constructor(advance, notify, now = () => performance.now()) {
      this.advance = advance;
      this.notify = notify;
      this.now = now;
      this.reset();
    }
    reset() {
      this.last = this.now();
      this.pending = 0;
      this.late = false;
    }
    pump(running, speed, quantum) {
      const start = this.now();
      const elapsed = Math.max(0, start - this.last);
      this.last = start;
      if (!running) { this.pending = 0; this.late = false; return; }
      // 休眠、阻塞式系统对话框或持续过载时冻结这段墙钟时间，仿真内部时序仍连续。
      if (elapsed > 5000 || this.pending > speed * 5000) {
        this.notify('仿真时钟已重新同步，休眠或积压期间未推进。可调低倍速。');
        this.reset();
        return;
      }
      this.pending += elapsed * speed;
      for (let n = 0; n < 120 && this.pending >= quantum; n++) {
        this.advance(quantum);
        this.pending -= quantum;
        if (this.now() - start >= 8) break;
      }
      this.late = this.pending > 150 * speed;
    }
  }

  function mount(app) {
    const btn = document.getElementById('btnRun'), speed = document.getElementById('speed');
    const warn = (msg) => { app.plcUI.cpu.log(msg, 'warn'); app.plcUI.toast(msg); };
    const clock = app.clock = new SimulationClock((ms) => app.advance(ms), warn);
    let paintAt = 0, slowAt = 0;
    app.setRunning = (v) => {
      paintAt = 0;
      app.engine.running = !!v;
      clock.reset();
      btn.textContent = v ? '暂停仿真' : '继续仿真';
      btn.setAttribute('aria-pressed', String(!v));
      app.refresh();
    };
    app.singleScan = () => {
      const c = app.plcUI.cpu;
      if (c.mode !== 'RUN') {
        const r = c.run();
        if (!r.ok) return app.plcUI.toast(r.msg);
      }
      if (!c.traceBlk && c.main) c.setTrace(c.main);
      // 首扫在 t=0。其后只推进到下一扫描点。
      app.engine.running = true;
      try { app.advance(Math.max(0, c.nextScan - c.t)); }
      finally { app.setRunning(false); }
    };
    btn.addEventListener('click', () => app.setRunning(!app.engine.running));
    speed.addEventListener('change', () => { app.engine.speed = Number(speed.value); app.refresh(); });
    app.setRunning(app.engine.running);
    const loop = () => {
      const now = performance.now();
      if (paintAt === Infinity && !app.engine.running) { schedule(); return; }
      try {
        // 独立 CPU 按 10 ms 分批。CPU 始终按设定周期扫描。
        clock.pump(app.engine.running, app.engine.speed, 10);
        if (now >= paintAt) {
          paintAt = now + (document.hidden ? 250 : 75);
          app.refresh();
          if (app.slowRefresh && now >= slowAt) { slowAt = now + 300; app.slowRefresh(); }
        }
      } catch (err) {
        // 异常只报告一次，停止继续推进不可信的状态。
        console.error(err);
        app.engine.running = false;
        btn.textContent = '继续仿真';
        warn('仿真已暂停，' + err.message);
        clock.reset();
        paintAt = Infinity;
      }
      schedule();
    };
    let timer;
    const schedule = () => { timer = setTimeout(loop, clock.late ? 1 : app.engine.running ? 10 : 80); };
    btn.addEventListener('click', () => { paintAt = 0; clearTimeout(timer); schedule(); });
    schedule();
  }
  XD.SimulationClock = SimulationClock;
  XD.mountSimulation = mount;
})();
