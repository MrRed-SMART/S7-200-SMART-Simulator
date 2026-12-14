// 只把可确定拓扑的 STL 段映射成只读梯形图。运行和跟踪始终来自同一组编译指令。
(function () {
  const S = window.XD.SMART;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const short = s => {
    let result = '', len = 0;
    for (const c of s) {
      len += c.charCodeAt(0) > 127 ? 2 : 1;
      if (len > 17) return result+'…';
      result += c;
    }
    return result;
  };
  function combine(kind, a, b) {
    const children = [a, b].flatMap(n => n.kind === kind ? n.children : [n]);
    const cols = kind === 'series' ? a.cols + b.cols : Math.max(a.cols, b.cols);
    const rows = kind === 'parallel' ? a.rows + b.rows : Math.max(a.rows, b.rows);
    return {kind, children, cols, rows};
  }
  function plan(cpu, blk, indexes, names = {}) {
    const stack = [], rungs = [];
    let edge = null;
    const no = reason => ({reason, rungs:[]});
    if (indexes.length > 180) return no('长程序段');
    for (const pc of indexes) {
      const {ins, invalid} = blk.code[pc];
      if (invalid) return no('存在未编译指令');
      const {op, args} = ins;
      const resolved = args.map(a=>cpu.resolve(blk,a).toUpperCase());
      const addr = resolved[0], parsed = addr && S.parseAddr(addr);
      const node = {pc, op, line:ins.line, cols:1, rows:1, addr, name:names[addr] || '', fmt:'bool'};
      const bit = /^(LD|A|O)(N?)$/.exec(op);
      const cmp = /^(LD|A|O)([BWDR])(==|=|<>|>=|<=|>|<)$/.exec(op);
      if (bit || cmp) {
        if (edge) return no('边沿后的组合逻辑');
        if (bit) {
          if (!parsed || !['bit','T','C'].includes(parsed.k)) return no('非位触点');
          node.kind = bit[2] ? 'nc' : 'no';
        } else {
          if (resolved.some(a=>!S.parseAddr(a) || ['ind','adr'].includes(S.parseAddr(a).k))) return no('间接比较');
          node.kind = 'compare';
          node.expr = resolved.join(' '+cmp[3]+' ');
          node.fmt = cmp[2] === 'R' ? 'real' : 'dec';
          if (parsed.k === 'const') node.addr = resolved[1];
          if (node.expr.length > 16) node.cols = 2;
        }
        if (parsed && ['T','C'].includes(parsed.k)) node.fmt = 'dec';
        if (!/^LD/.test(op) && !cpu.traceReaders?.[pc]) return no('无触点跟踪');
        const command = (bit || cmp)[1];
        if (command === 'LD') stack.push(node);
        else {
          if (!stack.length) return no('跨段逻辑栈');
          stack.push(combine(command === 'A' ? 'series' : 'parallel', stack.pop(), node));
        }
      } else if (op === 'ALD' || op === 'OLD') {
        if (edge || stack.length < 2) return no('逻辑栈结构');
        const b = stack.pop(), a = stack.pop();
        stack.push(combine(op === 'ALD' ? 'series' : 'parallel', a, b));
      } else if (op === 'EU' || op === 'ED') {
        if (edge || stack.length !== 1) return no('复杂边沿');
        edge = {...node,kind:'edge'};
      } else if (['=','S','R','TON','TOF','TONR'].includes(op)) {
        if (stack.length !== 1) return no('多重输出或跨段逻辑');
        if (op === 'S' || op === 'R') {
          if (S.parseAddr(resolved[1])?.v !== 1 || parsed?.k !== 'bit') return no('多位置位或复位');
        }
        if (op === '=' && parsed?.k !== 'bit') return no('特殊输出');
        node.kind = op.startsWith('T') ? 'timer' : 'coil';
        if (node.kind === 'timer') { node.preset = resolved[1]; node.fmt = 'dec'; }
        const tree = stack.pop();
        if (tree.rows > 24 || tree.cols > 20) return no('支路过多');
        rungs.push({tree, edge, output:node});
        edge = null;
      } else return no(op + ' 指令');
    }
    if (edge || stack.length || !rungs.length) return no('非独立梯级');
    return {rungs};
  }

  // 数据采样在 CPU 执行指令时完成。串联由前级提供通路，并联支路共享同一入口。
  function evaluate(rung,c,last) {
    const states = new Map();
    const active = pc => last >= 0 && c.traceScan[pc] === last;
    const pass = (n,input) => {
      let output = false;
      if (n.kind === 'series') {
        output = input;
        for (const child of n.children) output = pass(child,output);
      } else if (n.kind === 'parallel') {
        for (const child of n.children) output = pass(child,input) || output;
      } else {
        const has = active(n.pc);
        output = !!(has && input && c.traceContact[n.pc]);
        states.set(n,{input:has && input,output,closed:has && !!c.traceContact[n.pc],has});
        return output;
      }
      states.set(n,{input,output,has:true});
      return output;
    };
    const valid = active(rung.output.pc);
    let flow = pass(rung.tree,valid);
    if (rung.edge) {
      const edge = rung.edge, has = active(edge.pc);
      const result = has && !!c.traceVal[edge.pc];
      states.set(edge,{input:flow,output:result,has});
      flow = result;
    }
    const result = valid && !!c.traceVal[rung.output.pc];
    states.set(rung.output,{input:flow,output:result,closed:result,has:valid});
    return states;
  }

  const W = 118, H = 72;
  const line = (kind, x,y,x2,y2) => `<path class="${kind}" d="M${x},${y}L${x2},${y2}"/>`;
  function render(rung, id, width) {
    const parts = [], nodes = [];
    const draw = (n,x,y,w) => {
      const idx = nodes.push(n)-1;
      if (n.kind === 'series') {
        let left = x;
        for (const child of n.children) {
          const span = w*child.cols/n.cols;
          draw(child,left,y,span);
          left += span;
        }
        return;
      }
      if (n.kind === 'parallel') {
        let top=y, bottom=y;
        for (const child of n.children) {
          draw(child,x+8,top,w-16);
          bottom = top;
          top += child.rows*H;
        }
        parts.push(`<g data-node="${idx}">${line('in',x,y,x+8,y)}${line('in',x+8,y,x+8,bottom)}${line('out',x+w-8,y,x+w-8,bottom)}${line('out',x+w-8,y,x+w,y)}</g>`);
        return;
      }
      const isPin = n.addr && S.parseAddr(n.addr) && !['const','ind','adr'].includes(S.parseAddr(n.addr).k) && !/^L/.test(n.addr);
      const pin = isPin ? `role="button" tabindex="0" data-lad-pin="${esc(n.addr)}" data-fmt="${n.fmt}" aria-label="监视 ${esc(n.addr)}"` : '';
      const mid = x + w/2, caption = n.kind === 'compare' ? n.expr : n.addr || (n.op === 'EU' ? '上升沿' : '下降沿');
      let mark = '', gap = 7;
      if (n.kind === 'coil') {
        gap=14;
        mark = `<path d="M-8,-11 C-16,-7 -16,7 -8,11 M8,-11 C16,-7 16,7 8,11"/><text y="4">${n.op === '=' ? '' : n.op}</text>`;
      } else if (n.kind === 'timer' || n.kind === 'compare' || n.kind === 'edge') {
        gap = n.kind === 'timer' ? 40 : n.kind === 'compare' ? 23 : 16;
        const text = n.kind === 'timer' ? n.op+' '+n.preset : n.kind === 'compare' ? n.op.replace(/^(LD|A|O)/,'') : n.op === 'EU' ? 'P' : 'N';
        mark = `<rect x="-${gap}" y="-11" width="${gap*2}" height="22" rx="1"/><text y="4">${esc(text)}</text>`;
      } else mark = `<path d="M-7,-10v20 M7,-10v20${n.kind === 'nc' ? ' M-11,11L11,-11' : ''}"/>`;
      parts.push(`<g class="ld-item" data-node="${idx}" ${pin} transform="translate(${mid},${y})">
        <title>第 ${n.line} 行 · ${esc(n.op+' '+caption+' '+n.name)}${isPin?' · 点击监视':''}</title>
        <rect class="hit" x="${-w/2+1}" width="${w-2}" y="-32" height="63" rx="3"/>
        ${line('in',-w/2,0,-gap,0)}${line('out',gap,0,w/2,0)}
        <g class="mark">${mark}</g>
        <text y="-18" class="label">${esc(caption)}</text>
        <text y="26" class="name">${esc(short(n.name))}</text></g>`);
    };
    const y=37, end=width*W+14, start=14;
    draw(rung.tree,start,y,rung.tree.cols*W);
    let right=start+rung.tree.cols*W;
    if (rung.edge) { draw(rung.edge,right,y,W); right+=W; }
    if (right<end-W) {
      parts.push(`<g data-node="${nodes.push(rung.output)-1}">${line('in',right,y,end-W,y)}</g>`);
    }
    draw(rung.output,end-W,y,W);
    const h = rung.tree.rows*H;
    const html = `<svg class="lad-rung" data-rung="${id}" viewBox="0 0 ${end+14} ${h}" width="${end+14}" height="${h}" aria-label="梯级 ${id+1}">
      ${line('rail',start,5,start,h-5)}${line('rail',end,5,end,h-5)}${parts.join('')}</svg>`;
    return {html,nodes,rung};
  }
  function update(svg, model, cpu, last) {
    const states = evaluate(model.rung,cpu,last);
    if (!model.groups) model.groups = [...svg.querySelectorAll('g[data-node]')].map(el => [el,model.nodes[+el.dataset.node]]);
    for (const [el,node] of model.groups) {
      const s = states.get(node);
      const state = !s.has ? '-' : (s.input?'i':'') + (s.output?'o':'') + (s.closed?'c':'');
      if (el.dataset.flow !== state) el.dataset.flow=state;
    }
  }
  S.Ladder = {plan,evaluate,render,update};
})();
