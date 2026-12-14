/* 设备视图：按真机比例画 S7-200 SMART CPU + 扩展模块正面（SVG）
 * 尺寸依据用户提供的 S7-200SMART 图块：高 100 mm；CPU 20/30/40/60 宽 90/110/125/175 mm；EM 45 mm（DT32/DR32/DP01 70 mm）
 * 每个 I/O 点一个指示灯（data-a = 地址），CPU 有 RUN / STOP / ERROR，模块有 DIAG。
 * 只负责画；状态刷新由 plc-ui.js 按 data-* 改 class。
 */
(function () {
  const XD = (window.XD = window.XD || {});
  const S = XD.SMART;
  const K = 3.1; // px / mm
  const H = 100 * K;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /** 一排端子：n 个螺钉，labels 可选 */
  function terminals(x, y, w, n, labels) {
    const h = 15 * K * 0.62, out = [`<rect class="rk-tb" x="${x}" y="${y}" width="${w}" height="${h}" rx="2"/>`];
    const step = w / Math.max(n, 1);
    for (let i = 0; i < n; i++) {
      const cx = x + step * (i + 0.5);
      out.push(`<circle class="rk-screw" cx="${cx}" cy="${y + h * 0.58}" r="${Math.min(step * 0.32, 5)}"/><line class="rk-slot" x1="${cx - 2.6}" y1="${y + h * 0.58}" x2="${cx + 2.6}" y2="${y + h * 0.58}"/>`);
      if (labels && labels[i]) out.push(`<text class="rk-tl" x="${cx}" y="${y + 7}">${esc(labels[i])}</text>`);
    }
    return out.join('');
  }
  /** 一排 I/O 灯：addrs 每 8 个一组，组前写字节号 */
  function ledRow(x, y, w, addrs, kind) {
    const out = [];
    if (!addrs.length) return '';
    const bytes = [];
    for (const a of addrs) { const p = S.parseAddr(a); const key = (kind === 'in' ? 'I' : 'Q') + p.byte; let g = bytes.find((b) => b.key === key); if (!g) bytes.push((g = { key, list: [] })); g.list.push({ a, bit: p.bit }); }
    const gw = w / bytes.length, lw = Math.min(9, (gw - 18) / 8 - 2.4);
    bytes.forEach((g, gi) => {
      const gx = x + gi * gw;
      out.push(`<text class="rk-bl" x="${gx + 1}" y="${y + 8}">${g.key}</text>`);
      for (const it of g.list) {
        const lx = gx + 17 + it.bit * (lw + 2.4);
        out.push(`<g class="rk-io ${kind}" data-a="${it.a}"><title>${it.a}</title><rect class="rk-led" x="${lx}" y="${y}" width="${lw}" height="7" rx="1"/><text class="rk-ln" x="${lx + lw / 2}" y="${y + 15}">${it.bit}</text></g>`);
      }
    });
    return out.join('');
  }

  function cpuFront(x, info, hw, sbType) {
    const w = info.width * K, c = info;
    const pts = S.HW.points(S.HW.layout({ cpu: hw.cpu, em: [], sb: null }));
    const topN = c.di + 3, botN = c.dq + 4;
    const topL = [c.supply === 'DC' ? 'L+' : 'L1', c.supply === 'DC' ? 'M' : 'N', '1M', ...pts.di.map((p) => '.' + p.addr.split('.')[1])];
    const botL = [c.out === 'relay' ? '1L' : '2L+', c.out === 'relay' ? '' : '2M', ...pts.dq.map((p) => '.' + p.addr.split('.')[1]), 'L+', 'M'];
    const s = [];
    s.push(`<g class="rk-mod" data-mod="CPU" transform="translate(${x},0)">`);
    s.push(`<rect class="rk-body" x="0" y="0" width="${w}" height="${H}" rx="4"/>`);
    s.push(terminals(4, 4, w - 8, topN, topL.map((l) => (topN > 22 ? '' : l))));
    s.push(terminals(4, H - 4 - 15 * K * 0.62, w - 8, botN, botL.map((l) => (botN > 22 ? '' : l))));
    const fy = 4 + 15 * K * 0.62 + 6, fh = H - 2 * (4 + 15 * K * 0.62 + 6);
    s.push(`<rect class="rk-face" x="4" y="${fy}" width="${w - 8}" height="${fh}" rx="2"/>`);
    // 左侧：状态灯、以太网、RS485
    s.push(`<g class="rk-st"><rect class="rk-stled run" x="12" y="${fy + 14}" width="9" height="6" rx="1"/><text class="rk-sl" x="25" y="${fy + 20}">RUN</text>
      <rect class="rk-stled stop" x="12" y="${fy + 26}" width="9" height="6" rx="1"/><text class="rk-sl" x="25" y="${fy + 32}">STOP</text>
      <rect class="rk-stled err" x="12" y="${fy + 38}" width="9" height="6" rx="1"/><text class="rk-sl" x="25" y="${fy + 44}">ERROR</text></g>`);
    s.push(`<rect class="rk-port" x="10" y="${fy + 56}" width="26" height="22" rx="2"/><rect class="rk-portin" x="14" y="${fy + 60}" width="18" height="12" rx="1"/><text class="rk-sl" x="10" y="${fy + 88}">X1 P1</text>`);
    s.push(`<rect class="rk-led link" x="38" y="${fy + 58}" width="6" height="4" rx="1"/><rect class="rk-led rxtx" x="38" y="${fy + 66}" width="6" height="4" rx="1"/>`);
    s.push(`<path class="rk-db9" d="M10 ${fy + fh - 46} h28 l-3 30 h-22 z"/><text class="rk-sl" x="8" y="${fy + fh - 6}">RS485</text>`);
    // 中间：信号板槽
    const sbx = 52, sbw = Math.min(70, w * 0.34);
    s.push(`<rect class="rk-sb${sbType ? ' on' : ''}" x="${sbx}" y="${fy + 12}" width="${sbw}" height="${fh * 0.42}" rx="2"/><text class="rk-sbt" x="${sbx + sbw / 2}" y="${fy + 12 + fh * 0.22}">${sbType ? 'SB ' + esc(sbType) : '信号板'}</text>`);
    // 右侧：型号、I/O 灯
    const rx = sbx + sbw + 8, rw = w - rx - 10;
    s.push(`<text class="rk-brand" x="${w - 10}" y="${fy + 18}">S7-200 SMART</text><text class="rk-model" x="${w - 10}" y="${fy + 34}">CPU ${esc(hw.cpu)}</text>`);
    s.push(ledRow(rx, fy + 48, rw, pts.di.map((p) => p.addr), 'in'));
    s.push(ledRow(rx, fy + fh - 34, rw, pts.dq.map((p) => p.addr), 'out'));
    s.push(`<rect class="rk-sd" x="${w - 34}" y="${fy + fh - 12}" width="22" height="5" rx="1"/>`);
    s.push(`<text class="rk-order" x="${sbx}" y="${fy + fh - 6}">${esc(c.order)}</text>`);
    s.push('</g>');
    return { svg: s.join(''), w };
  }

  function emFront(x, n, type, st) {
    const e = S.HW.EM[type], w = e.width * K, s = [];
    const base = { i: 8 + 4 * n, a: 16 + 16 * n };
    s.push(`<g class="rk-mod em${st && st.cls ? ' ' + st.cls : ''}" data-mod="EM${n}" transform="translate(${x},0)">`);
    s.push(`<rect class="rk-body" x="0" y="0" width="${w}" height="${H}" rx="4"/>`);
    const an = e.ai || e.aq;
    const topN = an ? 2 + 2 * Math.min(4, e.ai || e.aq) : (e.di ? Math.min(e.di, 8) + 1 : 4) + (e.dq && !e.di ? 2 : 0);
    const botN = an ? (e.ai > 4 ? 8 : 4) : e.dq ? Math.min(e.dq, 8) + 2 : (e.di > 8 ? 9 : 4);
    s.push(terminals(4, 4, w - 8, topN));
    s.push(terminals(4, H - 4 - 15 * K * 0.62, w - 8, botN));
    const fy = 4 + 15 * K * 0.62 + 6, fh = H - 2 * (4 + 15 * K * 0.62 + 6);
    s.push(`<rect class="rk-face" x="4" y="${fy}" width="${w - 8}" height="${fh}" rx="2"/>`);
    s.push(`<rect class="rk-stled diag" x="10" y="${fy + 10}" width="9" height="6" rx="1"/><text class="rk-sl" x="22" y="${fy + 16}">DIAG</text>`);
    s.push(`<text class="rk-model" x="${w - 8}" y="${fy + fh / 2 + 4}">EM ${esc(type)}</text>`);
    const lw = w - 16;
    if (e.di) s.push(ledRow(8, fy + 26, lw, Array.from({ length: e.di }, (_, i) => `I${base.i + (i >> 3)}.${i & 7}`), 'in'));
    if (e.dq) s.push(ledRow(8, fy + fh - 34, lw, Array.from({ length: e.dq }, (_, i) => `Q${base.i + (i >> 3)}.${i & 7}`), 'out'));
    if (an) {
      const chs = [...Array.from({ length: e.ai || 0 }, (_, i) => ['AIW' + (base.a + 2 * i), 'AI ' + i]), ...Array.from({ length: e.aq || 0 }, (_, i) => ['AQW' + (base.a + 2 * i), 'AQ ' + i])];
      chs.forEach(([addr, lab], i) => {
        const col = i % 2, row = (i / 2) | 0;
        const lx = 10 + col * (lw / 2), ly = fy + 30 + row * 16;
        s.push(`<g class="rk-ch" data-ch="${addr}"><title>${addr}</title><rect class="rk-led" x="${lx}" y="${ly}" width="8" height="6" rx="1"/><text class="rk-sl" x="${lx + 11}" y="${ly + 6}">${lab}</text></g>`);
      });
    }
    s.push(`<text class="rk-order" x="8" y="${fy + fh - 6}">${esc(e.order.replace('6ES7 ', ''))}</text>`);
    s.push('</g>');
    return { svg: s.join(''), w };
  }

  function rack(hw) {
    const c = S.HW.CPU[hw.cpu];
    let x = 18;
    const parts = [];
    const cpu = cpuFront(x, c, hw, hw.sb);
    parts.push(cpu.svg); x += cpu.w + 3;
    for (let n = 0; n < 6; n++) {
      if (!hw.em[n]) continue;
      const p = {type: hw.em[n]};
      const m = emFront(x, n, p.type, p); parts.push(m.svg); x += m.w + 3;
    }
    const W = x + 15;
    return `<svg class="rk" viewBox="0 0 ${W} ${H + 34}" width="${W}" height="${H + 34}" xmlns="http://www.w3.org/2000/svg">
      <rect class="rk-rail" x="4" y="${H / 2 - 17}" width="${W - 8}" height="34" rx="2"/><rect class="rk-rail2" x="4" y="${H / 2 - 12}" width="${W - 8}" height="24"/>
      ${parts.join('')}
      <text class="rk-cap" x="18" y="${H + 24}">DIN 导轨 · 从左到右 CPU、EM 0 ~ EM 5 · 地址按槽位：EM n → I/Q (8+4n).x，AIW / AQW (16+16n)</text></svg>`;
  }

  const CSS = `
  svg.rk { display: block; max-width: none; font-family: "Segoe UI", "Microsoft YaHei", Arial, sans-serif; user-select: none; }
  .rk-rail { fill: #b9c0c7; } .rk-rail2 { fill: #cfd5da; }
  .rk-body { fill: #3b4046; stroke: #1c1f22; stroke-width: 1.2; }
  .rk-face { fill: #43494f; stroke: #2a2e32; }
  .rk-tb { fill: #1e2124; stroke: #0f1112; } .rk-screw { fill: #8d939a; stroke: #2b2f33; } .rk-slot { stroke: #33373b; stroke-width: 1.2; }
  .rk-tl { fill: #c8ced4; font-size: 6.5px; text-anchor: middle; }
  .rk-bl { fill: #aeb6bf; font-size: 8px; font-weight: 600; }
  .rk-ln { fill: #8f98a2; font-size: 6.5px; text-anchor: middle; }
  .rk-sl { fill: #c7cdd3; font-size: 7.5px; }
  .rk-brand { fill: #d9dee3; font-size: 10px; font-weight: 700; text-anchor: end; letter-spacing: .3px; }
  .rk-model { fill: #ffffff; font-size: 11px; font-weight: 700; text-anchor: end; }
  .em .rk-model { font-size: 10px; }
  .rk-order { fill: #9aa3ad; font-size: 6.5px; }
  .rk-port { fill: #22262a; } .rk-portin { fill: #0e1012; } .rk-db9 { fill: #22262a; stroke: #0e1012; }
  .rk-sb { fill: #393e44; stroke: #2a2e32; stroke-dasharray: 3 2; } .rk-sb.on { fill: #4d545b; stroke-dasharray: none; }
  .rk-sbt { fill: #a8b0b8; font-size: 8px; text-anchor: middle; }
  .rk-sd { fill: #26292d; }
  .rk-led { fill: #3c4a3f; stroke: #222; stroke-width: .6; }
  .rk-stled { fill: #3a3f3a; stroke: #222; stroke-width: .6; }
  .rk-io.in { cursor: pointer; } .rk-io.in:hover .rk-led { stroke: #fff; stroke-width: 1.2; }
  .rk-io.on .rk-led { fill: #45ff74; filter: drop-shadow(0 0 2.5px #45ff74); }
  .rk-io.forced .rk-led { stroke: #ffd21f; stroke-width: 1.6; }
  .rk-stled.run.on { fill: #45ff74; filter: drop-shadow(0 0 3px #45ff74); }
  .rk-stled.stop.on { fill: #ffc21f; filter: drop-shadow(0 0 3px #ffc21f); }
  .rk-stled.err.on, .rk-stled.diag.bad { fill: #ff3b30; filter: drop-shadow(0 0 3px #ff3b30); }
  .rk-stled.diag.ok { fill: #45ff74; filter: drop-shadow(0 0 2px #45ff74); }
  .rk-led.link.on, .rk-led.rxtx.on { fill: #ffc21f; }
  .rk-ch.ok .rk-led { fill: #45ff74; } .rk-ch.bad .rk-led { fill: #ff3b30; filter: drop-shadow(0 0 2px #ff3b30); }
  .rk-mod.sel .rk-body { stroke: #00a3b4; stroke-width: 2.5; }
  .rk-mod.mismatch .rk-body { stroke: #ff3b30; stroke-width: 2.5; stroke-dasharray: 6 3; }
  .rk-mod.offline .rk-face { opacity: .55; }
  .rk-empty rect { fill: rgba(255,255,255,.03); stroke: #3a4a63; stroke-dasharray: 5 4; }
  .rk-empty text { fill: #6f86a8; font-size: 10px; text-anchor: middle; } .rk-empty text.warn { fill: #ff5a52; font-weight: 700; }
  .rk-busbreak { fill: none; stroke: #ff3b30; stroke-width: 3; } .rk-bbt { fill: #ff5a52; font-size: 9px; font-weight: 700; }
  .rk-cap { fill: #8b97ab; font-size: 11px; }
  `;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);

  XD.PlcRack = { rack, K };
})();
