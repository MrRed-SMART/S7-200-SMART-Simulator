// 程序状态视图，STL 与 LAD 共用同一个扫描跟踪。大块按段分页，只更新可见区域。
(function () {
  const S = window.XD.SMART;
  const esc = v => String(v).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const realPos = {DTR:[1], ROUND:[0], TRUNC:[0], SITR:[3, 4, 5]};
  const realOp = /^(?:MOVR|[+\-*/]R|(?:LD|A|O)R[<>=]+|SQRT|LN|EXP|SIN|COS|TAN)$/;
  const put = (el, v) => { if (el.textContent !== v) el.textContent = v; };
  const fmtReal = v => String(Number(v.toPrecision(7)));
  S.fmtReal = fmtReal;

  S.trackRows = function (root, rows, onEnter) {
    const visible = new Set();
    let alive = true;
    const observer = new IntersectionObserver(entries => {
      if (!alive) return;
      let entered = false;
      for (const entry of entries) {
        if (entry.isIntersecting) { visible.add(entry.target); entered = true; }
        else visible.delete(entry.target);
      }
      if (entered) onEnter?.();
    }, { root, rootMargin: '180px 0px' });
    for (const row of rows) observer.observe(row);
    return { visible, destroy() { alive = false; observer.disconnect(); visible.clear(); } };
  };

  const viewState = new WeakMap();
  const LIMIT = 240;
  function indexBlock(c, blk, names) {
    const networks = [];
    for (const [pc,item] of blk.code.entries()) {
      const {net,op,args} = item.ins;
      let n = networks.at(-1);
      if (!n || n.num !== net || n.pcs.length === LIMIT) {
        const part = n?.num === net ? n.part+1 : 1;
        if (part > 1) n.split=true;
        const title = blk.networks?.[net] || '';
        n = {num:net,id:networks.length,title,part,split:part>1,pcs:[],search:title.toUpperCase()};
        networks.push(n);
      }
      n.pcs.push(pc);
      n.search += ' '+op+' '+args.map(t=>{
        const addr = c.resolve(blk,t).toUpperCase();
        return addr+' '+t.toUpperCase()+' '+(names[addr] || '').toUpperCase();
      }).join(' ');
    }
    return networks;
  }

  function pageGroups(nets) {
    const pages = [[]];
    let size=0;
    for (const n of nets) {
      if (size+n.pcs.length > LIMIT) { pages.push([]); size=0; }
      pages.at(-1).push(n);
      size+=n.pcs.length;
    }
    return pages;
  }

  class Monitor {
    constructor(ui) {
      this.ui = ui;
      this.host = ui.body;
      const c = ui.cpu, blocks = (c.blocks || []).filter(b => b.code);
      if (!blocks.length) {
        this.host.innerHTML = '<div class="callout">尚未载入程序。 <button class="btn pri" data-a="go" data-p="plc:prog">打开程序块</button></div>';
        return;
      }
      const key = b => b.kind + b.num;
      const blk = this.blk = blocks.find(b => key(b) === ui.statusBlk) || blocks.find(b => b.kind === 'OB') || blocks[0];
      ui.statusBlk = key(blk);
      if (blk !== c.traceBlk) c.setTrace(blk);
      const saved = viewState.get(blk);
      this.lad = ui.ladView ?? !!ui.sampleOn;
      this.folded = saved?.folded || new Set();
      const nets = this.networks = indexBlock(c,blk,ui.names);
      this.host.innerHTML = `<div class="monitor">
        <div class="monitor-tools">
          <select id="monBlock" aria-label="程序块">${blocks.map(b => `<option value="${key(b)}" ${b === blk ? 'selected' : ''}>${key(b)} · ${esc(b.name)}</option>`).join('')}</select>
          <div class="mon-mode" aria-label="监控方式"><button id="monStl" title="语句表">STL</button><button id="monLad" title="梯形图监控">LAD</button></div>
          <select id="monNet" aria-label="定位程序段"><option value="">定位程序段</option>${nets.map(n => `<option value="${n.id}">${n.num}${n.split?' ('+n.part+')':''}　${esc(n.title)}</option>`).join('')}</select>
          <input type="search" id="monFind" placeholder="查找地址、符号或指令" aria-label="查找">
          <span id="monCount"></span>
          <button class="btn" id="monFold">全部折叠</button>
          <button class="btn" id="monWatch" aria-expanded="true">监视区</button>
        </div>
        <div class="monitor-grid">
          <div id="networks">
            <div class="column-key"></div>
            <div id="monContent"></div>
          </div>
          <div id="quickWatch"><div class="watch-title">实时监视<button class="btn" data-a="go" data-p="plc:sim">SIM 表</button><button class="btn" id="hideWatch" title="收起监视区" aria-label="收起监视区">×</button></div>
            ${ui.sampleOn ? `<details id="sampleInputs" ${ui.sampleInputsOpen===false ? '' : 'open'}>
              <summary>示例输入<span id="samplePending"></span></summary>
              <div class="sample-line"><span>液位</span><button data-level="20" title="AIW16 设为 7.2 mA">20%</button><button data-level="50" title="AIW16 设为 12 mA">50%</button><button data-level="85" title="AIW16 设为 17.6 mA">85%</button></div>
              <div class="sample-line"><span>阀位</span><button data-valve="open" title="I0.4 = 1，I0.5 = 0">开到位</button><button data-valve="closed" title="I0.4 = 0，I0.5 = 1">关到位</button></div>
              <div class="sample-line"><span>泵反馈</span><button data-pump="1" title="I0.3 = 1">运行</button><button data-pump="0" title="I0.3 = 0">停止</button></div>
            </details>` : ''}
            <div id="pinList"></div><p class="hint">点程序中的地址添加监视。在 SIM 表中修改数值或设置强制。</p>
          </div>
        </div></div>`;
      const q = this.q = s => this.host.querySelector(s);
      this.grid = q('.monitor-grid');
      this.pins = q('#pinList');
      ui.monitorPins ||= ui.sampleOn
        ? ['VD100','Q0.1','Q0.0','Q0.2','I0.4','I0.3','M2.0'].map(addr=>({addr,fmt:addr==='VD100'?'real':'bool'}))
        : ui.watch.slice(0, 7).map(w => ({...w}));
      this.installInputs();
      this.drawPins();
      const pane = q('#monWatch');
      const togglePane = (open, byUser=true) => {
        this.grid.classList.toggle('no-watch', !open);
        pane.setAttribute('aria-expanded', String(open));
        if (byUser && !this.narrow) ui.watchOpen = open;
      };
      const adapt = () => {
        const narrow = this.host.clientWidth <= 860;
        if (narrow !== this.narrow) {
          this.narrow = narrow;
          togglePane(!narrow && ui.watchOpen !== false,false);
        }
        if (narrow) {
          const y = Math.ceil(q('.monitor-tools').getBoundingClientRect().bottom);
          this.grid.style.setProperty('--dock-y',y+'px');
        }
      };
      adapt();
      this.resize = new ResizeObserver(adapt);
      this.resize.observe(this.host);
      pane.onclick = () => { togglePane(pane.getAttribute('aria-expanded') !== 'true'); this.update(); };
      q('#hideWatch').onclick = () => { togglePane(false); pane.focus(); };
      q('#monBlock').onchange = ev => { ui.statusBlk = ev.target.value; ui.renderStatus(); ui.update(); };
      const mode = lad => {
        if (this.lad === lad) return;
        const current = this.firstVisible();
        ui.ladView = this.lad = lad;
        this.renderPage(this.page);
        if (current) this.locate(current);
      };
      q('#monStl').onclick = () => mode(false);
      q('#monLad').onclick = () => mode(true);
      const search = q('#monFind'), jump = q('#monNet');
      const filter = () => {
        const term = search.value.trim().toUpperCase();
        const found = term ? nets.filter(n => n.search.includes(term)) : nets;
        if (term) for (const n of found) this.folded.delete(n.id);
        this.pages = pageGroups(found);
        put(q('#monCount'),term ? `${found.length} / ${nets.length} 段` : `${nets.length} 段`);
        jump.value = '';
        this.renderPage(0);
      };
      search.oninput = () => {
        clearTimeout(this.searchTimer);
        if (nets.length>100) this.searchTimer=setTimeout(filter,120);
        else filter();
      };
      search.onkeydown = e => {
        if (e.key === 'Enter' && !e.isComposing) { clearTimeout(this.searchTimer); filter(); }
      };
      jump.onchange = () => {
        if (jump.value === '') return;
        const id = Number(jump.value);
        clearTimeout(this.searchTimer);
        if (search.value) { search.value=''; filter(); jump.value=String(id); }
        const page = this.pages.findIndex(items => items.some(n => n.id===id));
        if (page<0) return;
        if (page!==this.page) this.renderPage(page);
        this.locate(id);
      };
      q('#monFold').onclick = () => {
        const open = !this.sections.some(el => el.open);
        for (const el of this.sections) el.open = open;
        this.updateFold();
      };
      const pin = e => {
        const b = e.target.closest('[data-pin],[data-lad-pin]');
        if (!b) return;
        const addr = b.dataset.pin || b.dataset.ladPin, w = {addr,fmt:b.dataset.fmt};
        ui.monitorPins = [w, ...ui.monitorPins.filter(x => x.addr !== addr)];
        if (!ui.watch.some(x => x.addr === addr)) ui.watch.push({...w});
        togglePane(true);
        this.drawPins(); this.update(); this.pins.scrollTop = 0;
      };
      q('#networks').onclick = pin;
      q('#networks').onkeydown = e => {
        if (e.target.closest('[data-lad-pin]') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pin(e); }
      };
      this.pins.onclick = e => {
        const btn = e.target.closest('[data-unpin]');
        if (!btn) return;
        ui.monitorPins.splice(+btn.dataset.unpin,1);
        this.drawPins(); this.update();
      };
      if (saved) search.value = saved.search;
      filter();
      if (saved) {
        if (saved.page && this.pages[saved.page]) this.renderPage(saved.page);
        jump.value = saved.jump;
        this.host.scrollTop = saved.scroll;
      }
    }
    installInputs() {
      const ui = this.ui, c = ui.cpu, box = this.q('#sampleInputs');
      if (!box) return;
      box.ontoggle = () => { ui.sampleInputsOpen = box.open; };
      const controls = [...box.querySelectorAll('button')];
      const pending = this.q('#samplePending');
      box.onclick = e => {
        const b = e.target.closest('button');
        if (!b) return;
        const d = b.dataset;
        if (d.level) c.setAIcurrent('AIW16',4+Number(d.level)*0.16);
        else if (d.valve) {
          if (c.forces.has('I0.4') || c.forces.has('I0.5')) return ui.toast('阀位已被强制，请先在 SIM 表中解除。');
          c.setInput('I0.4',d.valve==='open');
          c.setInput('I0.5',d.valve==='closed');
        } else if (d.pump) {
          if (c.forces.has('I0.3')) return ui.toast('泵反馈已被强制，请先在 SIM 表中解除。');
          c.setInput('I0.3',Number(d.pump));
        }
        this.update();
      };
      let lastKey;
      this.paintInputs = () => {
        const bits = c.extI[0], raw = c.extAI.getInt16(16);
        const forced = ['I0.3','I0.4','I0.5'].some(a=>c.forces.has(a));
        const changed = ((bits^c.mem.I[0])&56) || raw!==c.dv.AI.getInt16(16);
        const key = [bits,raw,forced,!!changed].join(',');
        if (key===lastKey) return;
        lastKey = key;
        put(pending,forced ? '有强制' : changed ? '待扫描' : '');
        for (const b of controls) {
          const d=b.dataset;
          const on = d.level ? Math.abs(raw-(4+Number(d.level)*0.16)*S.AI_FULL/20)<1
            : d.valve ? (bits&48)===(d.valve==='open'?16:32) : ((bits>>3)&1)===Number(d.pump);
          b.setAttribute('aria-pressed',String(on));
        }
      };
    }
    firstVisible() {
      const y = this.q('.column-key').getBoundingClientRect().bottom;
      return this.sections.find(el => el.getBoundingClientRect().bottom > y)?.dataset.net;
    }
    locate(id) {
      const el = this.q(`[data-net="${id}"]`);
      if (!el) return;
      el.open = true;
      this.host.scrollTop += el.getBoundingClientRect().top - this.q('.column-key').getBoundingClientRect().bottom;
    }
    updateFold() {
      const open = this.sections.some(el => el.open);
      put(this.q('#monFold'), (this.pages.length > 1 ? '本页' : '全部') + (open?'折叠':'展开'));
    }
    renderPage(page) {
      this.page = page;
      this.rows?.destroy();
      this.ladderModels = [];
      const q = this.q, nets=this.pages[page], multi=this.pages.length>1;
      q('#monLad').setAttribute('aria-pressed',String(this.lad));
      q('#monStl').setAttribute('aria-pressed',String(!this.lad));
      q('.monitor').classList.toggle('large-block',multi);
      const key = q('.column-key');
      key.classList.toggle('lad',this.lad);
      key.innerHTML = (this.lad ?
        '<div class="lad-key"><b>绿色</b> 逻辑流　·　线圈表示指令条件，当前值见监视区</div>' :
        '<span>行</span><span>指令</span><span>操作数 / 符号 / 当前值</span><span title="本条执行后的逻辑结果，横线表示本扫描未执行">逻辑结果</span>') +
        (multi ? `<div class="mon-pages"><button id="monPrev" ${page===0?'disabled':''}>上页</button>${page+1} / ${this.pages.length}<button id="monNext" ${page===this.pages.length-1?'disabled':''}>下页</button></div>` : '');
      if (multi) {
        q('#monPrev').onclick=()=>this.renderPage(page-1);
        q('#monNext').onclick=()=>this.renderPage(page+1);
      }
      q('#monContent').innerHTML = nets.map(n => {
        let content = '', fallback = '';
        if (this.lad) {
          const plan = n.split ? {reason:'长程序段'} : S.Ladder.plan(this.ui.cpu,this.blk,n.pcs,this.ui.names);
          if (plan.reason) fallback = `<small class="lad-fallback" title="此段保留原语句">STL · ${esc(plan.reason)}</small>`;
          else {
            const width = Math.max(5, ...plan.rungs.map(r=>r.tree.cols+(r.edge ? 2 : 1)));
            content='<div class="lad-scroll">'+plan.rungs.map(r=>{
              const model = S.Ladder.render(r,this.ladderModels.length,width);
              this.ladderModels.push(model);
              return model.html;
            }).join('')+'</div>';
          }
        }
        if (!content) content = `<table class="stl"><colgroup><col style="width:48px"><col style="width:76px"><col><col style="width:78px"></colgroup><tbody>${n.pcs.map(pc=>this.stlRow(pc)).join('')}</tbody></table>`;
        return `<details class="network" ${this.folded.has(n.id)?'':'open'} data-net="${n.id}"><summary><b>程序段 ${n.num}${n.split?' · '+n.part:''}</b><span>${esc(n.title)}</span>${fallback}</summary>${content}</details>`;
      }).join('') || '<p id="monEmpty">没有匹配的程序段</p>';
      this.sections = [...this.host.querySelectorAll('.network')];
      for (const el of this.sections) el.ontoggle = () => {
        if (!el.isConnected) return;
        if (el.open) this.folded.delete(+el.dataset.net); else this.folded.add(+el.dataset.net);
        this.updateFold();
      };
      this.updateFold();
      this.rows = S.trackRows(this.host,this.host.querySelectorAll('tr[data-pc],svg[data-rung]'),()=>this.update());
      this.host.scrollTop = 0;
    }
    stlRow(pc) {
      const ins = this.blk.code[pc].ins, c = this.ui.cpu;
      const args = ins.args.map((t,k)=>{
        const address = c.resolve(this.blk,t).toUpperCase(), a = S.parseAddr(address);
        if (!a || ['const','adr','ind'].includes(a.k)) return `<span class="constant">${esc(t)}</span>`;
        const real = realPos[ins.op] ? realPos[ins.op].includes(k) : realOp.test(ins.op);
        const fmt = real && (a.size === 4 || a.k === 'AC') ? 'real' : a.k === 'bit' ? 'bool' : 'dec';
        const name = this.ui.names[address] || (t.toUpperCase() !== address ? t : '');
        const local = a.area === 'L' && this.blk.kind !== 'OB', tag = local ? 'span' : 'button';
        return `<${tag} class="operand" ${local ? 'title="局部区在调用结束后不再有效"' : `data-pin="${esc(address)}" data-fmt="${fmt}" title="加入右侧监视区"`}>
          <b>${esc(address)}</b><span class="sym">${esc(name)}</span>${local?'<em>局部</em>':'<em>—</em>'}</${tag}>`;
      }).join('');
      return `<tr data-pc="${pc}"><td class="line-no">${ins.line}</td><td class="op">${esc(ins.op)}</td><td><div class="args">${args}</div></td><td class="result">—</td></tr>`;
    }
    drawPins() {
      this.pins.innerHTML = this.ui.monitorPins.map(({addr,fmt},i) => `<div class="pin-row" data-pin="${esc(addr)}" data-fmt="${fmt}"><b>${esc(addr)}</b><em>—</em><button data-unpin="${i}" title="从监视区移除，保留 SIM 表地址" aria-label="移除 ${esc(addr)}">×</button><small>${esc(this.ui.names[addr] || '')}</small></div>`).join('');
      this.pinCells = [...this.pins.children];
    }
    update() {
      const c = this.ui.cpu;
      if (!this.rows || c.traceBlk !== this.blk) return;
      const last = c.mode === 'RUN' && c.scanCount ? c.scanCount - 1 : -2;
      const cache = new Map();
      const paint = node => {
        const {pin:addr,fmt} = node.dataset, key = addr + fmt;
        let value = cache.get(key);
        if (!value) {
          let text = '?', on = false;
          try {
            const v = c.peek(addr,fmt);
            if (typeof v === 'object') { text = v.cur + (v.bit ? ' ●' : ''); on = !!v.bit; }
            else { text = fmt === 'real' ? fmtReal(v) : String(v); on = fmt === 'bool' && !!v; }
          } catch { /* 导入错误或更换 CPU 后，失效地址显示问号 */ }
          value = {text, cls:c.forces.has(addr) ? 'fx' : on ? 't' : ''};
          cache.set(key,value);
        }
        const em = node.querySelector('em');
        put(em,value.text);
        if (em.className !== value.cls) em.className = value.cls;
      };
      for (const tr of this.rows.visible) {
        if (tr.hasAttribute('data-rung')) {
          S.Ladder.update(tr,this.ladderModels[+tr.dataset.rung],c,last);
          continue;
        }
        const pc = +tr.dataset.pc, ran = c.traceScan[pc] === last;
        const val = ran ? String(c.traceVal[pc]) : '—';
        if (tr.dataset.rlo !== val) { tr.dataset.rlo = val; put(tr.lastElementChild,val); }
        tr.querySelectorAll('[data-pin]').forEach(paint);
      }
      if (!this.grid.classList.contains('no-watch')) {
        this.paintInputs?.();
        this.pinCells.forEach(paint);
      }
    }
    destroy() {
      if (this.blk && this.host.querySelector('#monFind')) {
        viewState.set(this.blk, {folded:this.folded,page:this.page,search:this.q('#monFind').value,
          jump:this.q('#monNet').value,scroll:this.host.scrollTop});
      }
      clearTimeout(this.searchTimer);
      this.resize?.disconnect();
      this.rows?.destroy();
    }
  }
  S.Monitor = Monitor;
})();
