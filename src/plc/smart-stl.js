/* S7-200 SMART 仿真 · STL（AWL 导出文本）解析
 * 输入：MicroWIN SMART「导出 POU」得到的 .awl 文本（主程序 + 子程序 + 中断，可多个文件拼接）
 * 输出：{ blocks: [{kind, name, num, vars, ins:[{op,args,line,net}]}], errors: [] }
 * 子程序局部变量按 MicroWIN 规则分配 L 区地址：BOOL 按位紧排，其它类型从下一个整字节开始，
 *   顺序 IN → IN_OUT → OUT → TEMP（与 MicroWIN 生成的 LD1 / LW21 / L29.2 等一致）。
 */
(function () {
  const XD = (window.XD = window.XD || {});
  const S = (XD.SMART = XD.SMART || {});

  const TYPE_SIZE = { BOOL: 0, BYTE: 1, WORD: 2, INT: 2, DWORD: 4, DINT: 4, REAL: 4, STRING: 255 };
  const SECTION = { VAR_INPUT: 'in', VAR_IN_OUT: 'inout', VAR_OUTPUT: 'out', VAR: 'temp' };

  function allocVars(vars) {
    let byte = 0, bit = 0;
    const out = [];
    for (const sec of ['in', 'inout', 'out', 'temp']) {
      for (const v of vars[sec]) {
        const sz = TYPE_SIZE[v.type];
        if (sz === undefined) { v.error = '不支持的局部变量类型 ' + v.type; out.push(v); continue; }
        if (v.type === 'BOOL') {
          v.addr = `L${byte}.${bit}`;
          if (++bit === 8) { bit = 0; byte++; }
        } else {
          if (bit) { bit = 0; byte++; }
          v.addr = 'L' + ({ 1: 'B', 2: 'W', 4: 'D' }[sz] || 'B') + byte;
          byte += sz;
        }
        v.sec = sec;
        out.push(v);
      }
    }
    if (bit) byte++;
    return { list: out, size: byte };
  }

  /** 拆分参数：逗号分隔，但字符串常量里的逗号不算 */
  function splitArgs(s) {
    const a = [];
    let cur = '', q = false;
    for (const ch of s) {
      if (ch === "'") q = !q;
      if (ch === ',' && !q) { a.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) a.push(cur.trim());
    return a;
  }

  function parseAWL(text, fileName) {
    const lines = String(text).replace(/^﻿/, '').split(/\r?\n/);
    const blocks = [], errors = [];
    let blk = null, sec = null, net = 0;
    const head={OB:'ORGANIZATION_BLOCK',SBR:'SUBROUTINE_BLOCK',INT:'INTERRUPT_BLOCK'};
    const unclosed=()=>errors.push(`${where(blk.line-1)} 的 ${blk.name} 缺少 END_${head[blk.kind]}`);
    const where = (i) => (fileName ? fileName + ' ' : '') + '第 ' + (i + 1) + ' 行';
    for (let i = 0; i < lines.length; i++) {
      let ln = lines[i];
      const raw = ln;
      // 去掉行尾注释（字符串常量里的 // 不算）
      const ci = ln.indexOf('//');
      if (ci >= 0 && (ln.slice(0, ci).match(/'/g) || []).length % 2 === 0) ln = ln.slice(0, ci);
      ln = ln.trim();
      if (!ln) continue;
      let m;
      if ((m = ln.match(/^(ORGANIZATION_BLOCK|SUBROUTINE_BLOCK|INTERRUPT_BLOCK)\s+(.+?)\s*:\s*(OB|SBR|INT)(\d+)\s*$/i))) {
        if(blk) unclosed();
        if(head[m[3].toUpperCase()]!==m[1].toUpperCase()) errors.push(where(i)+' 的块类型和编号前缀不一致');
        blk = { kind: m[3].toUpperCase(), name: m[2].trim(), num: +m[4], vars: { in: [], inout: [], out: [], temp: [] }, ins: [], title: '', line: i + 1, file: fileName || '' };
        blocks.push(blk); sec = null; net = 0; continue;
      }
      if (/^END_(ORGANIZATION|SUBROUTINE|INTERRUPT)_BLOCK$/i.test(ln)) {
        if(!blk || ln.toUpperCase()!=='END_'+head[blk.kind]) errors.push(where(i)+' 的块结束符不匹配');
        blk=null; sec=null; continue;
      }
      if (!blk) {
        // 块外：数据块等内容由 parseDataBlock 处理，这里忽略
        continue;
      }
      if ((m = ln.match(/^TITLE\s*=(.*)$/i))) { if (!blk.ins.length) blk.title = m[1].trim(); continue; }
      if (/^BEGIN$/i.test(ln)) { sec = null; continue; }
      if (/^(VAR_INPUT|VAR_IN_OUT|VAR_OUTPUT|VAR)$/i.test(ln)) { sec = SECTION[ln.toUpperCase()]; continue; }
      if (/^END_VAR$/i.test(ln)) { sec = null; continue; }
      if (sec) {
        if ((m = ln.match(/^([^:]+?)\s*:\s*([A-Za-z_]+)\s*;?$/))) blk.vars[sec].push({ name: m[1].trim(), type: m[2].toUpperCase(), line: i + 1 });
        else errors.push(`${where(i)}：看不懂的局部变量声明「${raw.trim()}」`);
        continue;
      }
      if ((m = ln.match(/^Network\s+(\d+)/i))) { net = +m[1]; (blk.networks ||= {})[net] = ci >= 0 ? raw.slice(ci + 2).trim() : ''; continue; }
      // 指令：助记符 + 空白 + 参数
      m = ln.match(/^(\S+)\s*(.*)$/);
      const op = m[1].toUpperCase();
      const args = m[2] ? splitArgs(m[2]) : [];
      blk.ins.push({ op, args, line: i + 1, net, src: ln, file: fileName || '' });
    }
    if(blk) unclosed();
    for (const b of blocks) {
      const a = allocVars(b.vars);
      b.locals = a.list;
      b.localSize = a.size;
      for (const v of a.list) if (v.error) errors.push(`${b.name}（${b.kind}${b.num}）：${v.error}`);
      if (a.size > 64) errors.push(`${b.name}（${b.kind}${b.num}）：局部变量 ${a.size} 字节，超过 L 区 64 字节`);
    }
    return { blocks, errors };
  }

  /** 数据块文本（MicroWIN 数据块页内容）：
   *   VB0 1, 2, 3      VW10 100      VD20 1.5      VB100 'ABC'
   * 返回 [{addr:'VB0', values:[...], line}]
   */
  function parseDataBlock(text) {
    const out = [], errors = [];
    String(text).replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
      let ln = raw;
      const ci = ln.indexOf('//');
      if (ci >= 0) ln = ln.slice(0, ci);
      ln = ln.trim();
      if (!ln) return;
      const m = ln.match(/^(V[BWD]?\d+(?:\.\d)?)\s+(.+)$/i);
      if (!m) { errors.push(`数据块第 ${i + 1} 行看不懂：「${raw.trim()}」`); return; }
      out.push({ addr: m[1].toUpperCase(), values: splitArgs(m[2]), line: i + 1 });
    });
    return { items: out, errors };
  }

  S.parseAWL = parseAWL;
  S.parseDataBlock = parseDataBlock;
  S.splitArgs = splitArgs;
  S.TYPE_SIZE = TYPE_SIZE;
})();
