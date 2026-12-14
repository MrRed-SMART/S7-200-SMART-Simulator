// PLC 仿真自检：node tools/plc-selftest.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const ctx = { console, Date, Math, BigInt }; ctx.window = ctx; vm.createContext(ctx);
const S = path.join(__dirname, '..', 'src');
for (const f of ['plc/smart-hw.js', 'plc/smart-stl.js', 'plc/smart-cpu.js', 'plc/plc-sample.js']) vm.runInContext(fs.readFileSync(path.join(S, f), 'utf8'), ctx, { filename: f });
const P = ctx.XD.SMART;
const out = [];
const ok = (name, cond, extra) => out.push((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && !cond ? '   → ' + extra : ''));

function mk(awl, cfg = { cpu: 'ST30', em: ['AE04'] }, opts) {
  const cpu = new P.CPU(cfg);
  const r = cpu.load(P.parseAWL(awl, 'test'), opts);
  if (r.errors.length) throw new Error(r.errors.join('\n'));
  cpu.powerOn(); cpu.run();
  return cpu;
}
const main = (body, extra = '') => `ORGANIZATION_BLOCK MAIN:OB1\nBEGIN\n${body}\nEND_ORGANIZATION_BLOCK\n${extra}`;

// ---------- 位逻辑与堆栈 ----------
{
  const c = mk(main(`Network 1\nLD I0.0\nA I0.1\nLD I0.2\nAN I0.3\nOLD\n= Q0.0\nNetwork 2\nLD I0.0\nLPS\nA I0.1\n= Q0.1\nLPP\nAN I0.1\n= Q0.2`));
  const set = (v) => v.forEach((b, i) => c.setInput('I0.' + i, b));
  set([1, 1, 0, 0]); c.tick(20); ok('A/OLD：I0.0·I0.1 → Q0.0', c.getOutput('Q0.0') === 1);
  set([0, 0, 1, 1]); c.tick(20); ok('A/AN/OLD：I0.2·¬I0.3 为假 → Q0.0 断', c.getOutput('Q0.0') === 0);
  set([0, 0, 1, 0]); c.tick(20); ok('OLD 支路 2 → Q0.0', c.getOutput('Q0.0') === 1);
  set([1, 0, 0, 0]); c.tick(20); ok('LPS/LPP 分支', c.getOutput('Q0.1') === 0 && c.getOutput('Q0.2') === 1);
}
// ---------- 边沿 ----------
{
  const c = mk(main(`Network 1\nLD I0.0\nEU\n= M0.0\nLD M0.0\nCTU C0, +100\nNetwork 2\nLD I0.0\nLD I0.7\nCTU C1, +3\n= Q0.0`));
  c.setInput('I0.0', 1); c.tick(50);
  ok('EU 只在上升沿那一个周期为 1', c.peek('M0.0') === 0);
  c.setInput('I0.0', 0); c.tick(20); c.setInput('I0.0', 1); c.tick(20); c.setInput('I0.0', 0); c.tick(20); c.setInput('I0.0', 1); c.tick(20);
  ok('CTU 按上升沿计数 3 次 → C1 到达设定值', c.peek('C1').cur === 3 && c.getOutput('Q0.0') === 1, JSON.stringify(c.peek('C1')));
}
// ---------- 定时器：三种分辨率 ----------
{
  const c = mk(main(`Network 1\nLD I0.0\nTON T37, +10\nNetwork 2\nLD I0.0\nTON T33, +100\nNetwork 3\nLD I0.0\nTON T32, +1000\nNetwork 4\nLD T37\n= Q0.0`));
  c.setInput('I0.0', 1); c.tick(10);   // t=0 的扫描接通
  c.tick(880);                          // t=890（100 ms 定时器误差 0~−100 ms，和真机一样）
  ok('TON T37（100ms）设定 1 s：0.89 s 未到', c.getOutput('Q0.0') === 0, c.peek('T37').cur);
  c.tick(130);                          // t=1020
  ok('TON T37 1.0 s 后到位', c.getOutput('Q0.0') === 1, c.peek('T37').cur);
  ok('T33（10ms）、T32（1ms）同步到 1 s', c.peek('T33').bit === 1 && c.peek('T32').bit === 1, JSON.stringify([c.peek('T33'), c.peek('T32')]));
  c.setInput('I0.0', 0); c.tick(20);
  ok('断开后 TON 复位', c.peek('T37').cur === 0 && c.getOutput('Q0.0') === 0);
}
{ // 100ms 定时器在一个周期里执行两次：真机（ST20 实测）不会走快
  const c = mk(main(`Network 1\nLD I0.0\nTON T40, +100\nLD I0.0\nTON T40, +100\nNetwork 2\nLD I0.0\nTON T41, +100`));
  c.setInput('I0.0', 1); c.tick(3005);
  ok('100ms 定时器每周期执行两次 → 和执行一次一样快（真机实测）', c.peek('T40').cur === c.peek('T41').cur && c.peek('T41').cur === 30, [c.peek('T40').cur, c.peek('T41').cur]);
}
{ // 首次扫描：条件一直为 1 的 EU 不触发；SMB0 = 2#01001011
  const c = mk(main(`Network 1\nLD SM0.0\nEU\nINCW VW0\nNetwork 2\nLD SM0.1\nMOVB SMB0, VB2`));
  c.tick(50);
  ok('首次扫描常 1 的 EU 不触发、首次 SMB0 = 2#01001011（真机实测）', c.peek('VW0') === 0 && c.peek('VB2') === 0b01001011, [c.peek('VW0'), c.peek('VB2').toString(2)]);
}
{ // 指针区域码
  const c = mk(main(`Network 1\nLD SM0.0\nMOVD &VB100, VD0\nMOVD &IB0, VD4\nMOVD &QB0, VD8\nMOVD &MB0, VD12\nMOVD &SB0, VD16\nMOVD &SMB0, VD20`));
  c.tick(5);
  ok('指针区域码 V=08 I=00 Q=01 M=02 S=03 SM=04（真机实测）', [0, 4, 8, 12, 16, 20].map((o) => (c.peek('VD' + o) >>> 24)).join() === '8,0,1,2,3,4' && (c.peek('VD0') & 0xffffff) === 100);
}
{ // TOF
  const c = mk(main(`Network 1\nLD I0.0\nTOF T41, +20\nNetwork 2\nLD T41\n= Q0.0`));
  c.setInput('I0.0', 1); c.tick(30); ok('TOF 输入接通 → 立即为 1', c.getOutput('Q0.0') === 1);
  c.setInput('I0.0', 0); c.tick(1500); ok('TOF 断开 1.5 s（设定 2 s）仍为 1', c.getOutput('Q0.0') === 1);
  c.tick(600); ok('TOF 2 s 后断开', c.getOutput('Q0.0') === 0);
}
// ---------- 运算与状态位 ----------
{
  const c = mk(main(`Network 1\nLD SM0.1\nMOVW +32767, VW0\n+I +1, VW0\nMOVW +100, VW2\n/I +0, VW2\nMOVR 10.0, VD10\n/R 4.0, VD10\nMOVD +100000, VD20\n*D +3, VD20\nMOVW +7, VW30\nMOVW +0, VW32\nMOVW +2, VW32\nMOVD +0, VD34\nMOVW +20, VW36\nDIV +3, VD34`));
  c.tick(10);
  const c2 = mk(main(`Network 1\nLD SM0.0\nMOVW +32767, VW0\n+I +1, VW0\n= M0.0\nAENO\n= M0.1\nLD SM1.1\n= M0.2`));
  c2.tick(5);
  ok('+I 溢出：SM1.1 置位、AENO 取到 ENO=0（溢出后写回值待真机核对）', c2.peek('M0.2') === 1 && c2.peek('M0.0') === 1 && c2.peek('M0.1') === 0, [c2.peek('M0.2'), c2.peek('M0.1'), c2.peek('VW0')]);
  ok('/I 除零：结果不写', c.peek('VW2') === 100);
  ok('/R 10/4 = 2.5', c.peek('VD10', 'real') === 2.5);
  ok('*D 100000×3', c.peek('VD20') === 300000);
  ok('DIV 20/3 → 余 2 商 6', c.peek('VW34') === 2 && c.peek('VW36') === 6, [c.peek('VW34'), c.peek('VW36')]);
}
// ---------- 子程序参数 ----------
{
  const sbr = `SUBROUTINE_BLOCK ADD:SBR0\nVAR_INPUT\nA:INT;\nB:INT;\nEN2:BOOL;\nEND_VAR\nVAR_IN_OUT\nACC:INT;\nEND_VAR\nVAR_OUTPUT\nSUM:INT;\nBIG:BOOL;\nEND_VAR\nBEGIN\nNetwork 1\nLD SM0.0\nMOVW LW0, LW7\n+I LW2, LW7\n+I +1, LW5\nNetwork 2\nLDW> LW7, +100\n= L9.0\nEND_SUBROUTINE_BLOCK`;
  const c = mk(main(`Network 1\nLD SM0.0\nCALL SBR0, VW0, VW2, M0.0, VW4, VW6, M0.1`, sbr));
  c.poke('VW0', 60); c.poke('VW2', 50); c.tick(10);
  ok('子程序：L 区分配（A=LW0, B=LW2, EN2=L4.0, ACC=LW5, SUM=LW7, BIG=L9.0）', c.peek('VW6') === 110 && c.peek('M0.1') === 1 && c.peek('VW4') === c.scanCount, [c.peek('VW6'), c.peek('M0.1'), c.peek('VW4'), c.scanCount]);
}
// ---------- 错误提示 ----------
{
  const cpu = new P.CPU({ cpu: 'ST20' });
  const r = cpu.load(P.parseAWL(main(`Network 1\nLD I0.0\n= I0.1\nMOVW VW9000, VW0\nMBUS_MSG +1, +1\nXYZ V0.0`)));
  ok('编译错误能指出：写输入区、V 区越界、库指令、未知指令', r.errors.length === 4 && /输入/.test(r.errors[0]) && /超出/.test(r.errors[1]) && /库|暂不支持/.test(r.errors[2]), r.errors.join(' | '));
  ok('有错误时拒绝 RUN', cpu.run().ok === false);
}
// ---------- 内置示例：日用油箱自动补油 ----------
{
  const sm = P.SAMPLE, c = new P.CPU(sm.hw);
  const r = c.load(P.parseAWL(sm.awl, '示例程序.awl'));
  ok('示例程序编译', r.errors.length === 0, r.errors.join('\n'));
  c.powerOn(); c.run();
  for (const [a, v] of Object.entries(sm.inputs)) c.setInput(a, v);
  const lv = (pct) => c.setAI('AIW16', 5530 + 22118 * pct / 100);
  lv(50); c.tick(100);
  ok('示例：50% 液位不补油', c.getOutput('Q0.1') === 0 && c.getOutput('Q0.0') === 0 && Math.abs(c.peek('VD100', 'real') - 50) < 0.05, c.peek('VD100', 'real'));
  lv(25); c.tick(100);
  ok('示例：低于 30% → 开进油阀、低液位灯', c.getOutput('Q0.1') === 1 && c.getOutput('Q0.3') === 1 && c.getOutput('Q0.0') === 0);
  c.setInput('I0.5', 0); c.setInput('I0.4', 1); c.setInput('I0.3', 1); c.tick(100);
  ok('示例：阀开到位 → 停开阀输出、启泵', c.getOutput('Q0.1') === 0 && c.getOutput('Q0.0') === 1);
  lv(85); c.tick(100);
  ok('示例：到 80% → 停泵、关阀', c.getOutput('Q0.0') === 0 && c.getOutput('Q0.2') === 1 && c.getOutput('Q0.4') === 1);
  c.setInput('I0.4', 0); c.tick(31000);
  ok('示例：阀 30 s 关不到位 → 故障灯', c.getOutput('Q0.6') === 1 && c.peek('M2.0') === 1);
  c.setInput('I0.5', 1); c.setInput('I1.0', 1); c.tick(100); c.setInput('I1.0', 0); c.tick(100);
  ok('示例：到位后按复位 → 故障清除', c.getOutput('Q0.6') === 0);
  lv(5); c.tick(600);
  ok('示例：低低液位 → 蜂鸣器断续响', c.peek('M0.2') === 1);
  c.setAI('AIW16', 0); c.tick(200);
  ok('示例：变送器断线 → 故障灯、不补油', c.getOutput('Q0.6') === 1 && c.getOutput('Q0.1') === 0);
}
// ---------- 表格指令 ATT / FIFO / LIFO / FND（按手册：TBL = TL、EC、数据） ----------
{
  const c = mk(main(`Network 1\nLD SM0.1\nMOVW +3, VW200\nMOVW +0, VW202\nNetwork 2\nLD I0.0\nEU\nATT VW10, VW200\nNetwork 3\nLD I0.1\nEU\nFIFO VW200, VW20\nNetwork 4\nLD I0.2\nEU\nLIFO VW200, VW22\nNetwork 5\nLD I0.3\nEU\nMOVW +0, AC1\nFND= VW202, VW12, AC1\nMOVW AC1, VW24\nNetwork 6\nLD SM0.0\nMOVB SMB1, VB30`));
  const put = (v) => { c.poke('VW10', v); c.setInput('I0.0', 1); c.tick(10); c.setInput('I0.0', 0); c.tick(10); };
  const pulse = (i) => { c.setInput(i, 1); c.tick(10); c.setInput(i, 0); c.tick(10); };
  c.tick(10); // 先过首次扫描（首次扫描的上升沿不触发，和真机一样）
  put(11); put(22); put(33);
  ok('ATT：加 3 条，EC = 3，数据按顺序', c.peek('VW202') === 3 && c.peek('VW204') === 11 && c.peek('VW206') === 22 && c.peek('VW208') === 33, [c.peek('VW202'), c.peek('VW204'), c.peek('VW206'), c.peek('VW208')]);
  put(44);
  c.setInput('I0.0', 1); c.tick(10);
  ok('ATT：表满（TL = 3）→ 不加、SM1.4 = 1', c.peek('VW202') === 3 && (c.peek('VB30') & 0x10) !== 0, [c.peek('VW202'), c.peek('VB30')]);
  c.setInput('I0.0', 0); c.tick(10);
  c.poke('VW12', 22); pulse('I0.3');
  ok('FND=：找 22 → 条目号 1', c.peek('VW24') === 1, c.peek('VW24'));
  c.poke('VW12', 99); pulse('I0.3');
  ok('FND=：找不到 → 条目号 = EC（3）', c.peek('VW24') === 3, c.peek('VW24'));
  pulse('I0.1');
  ok('FIFO：取出最早的 11，其余上移，EC = 2', c.peek('VW20') === 11 && c.peek('VW202') === 2 && c.peek('VW204') === 22 && c.peek('VW206') === 33, [c.peek('VW20'), c.peek('VW202'), c.peek('VW204')]);
  pulse('I0.2');
  ok('LIFO：取出最后的 33，EC = 1', c.peek('VW22') === 33 && c.peek('VW202') === 1, [c.peek('VW22'), c.peek('VW202')]);
  pulse('I0.1'); c.setInput('I0.1', 1); c.tick(10);
  ok('FIFO：表空 → SM1.5 = 1、EC 不变 0', c.peek('VW202') === 0 && (c.peek('VB30') & 0x20) !== 0, [c.peek('VW202'), c.peek('VB30')]);
}
// ---------- 间隔定时器 BITIM / CITIM、立即读写字节 BIR / BIW ----------
{
  const c = mk(main(`Network 1\nLD SM0.1\nBITIM VD100\nNetwork 2\nLD SM0.0\nCITIM VD100, VD104\nBIR IB0, VB110\nBIW VB112, QB0`));
  c.tick(10); c.tick(1500);
  const d = c.peek('VD104');
  ok('BITIM / CITIM：1.5 s 后间隔 ≈ 1500 ms', d >= 1490 && d <= 1510, d);
  c.setInput('I0.3', 1); c.poke('VB112', 0x05); c.tick(10);
  ok('BIR IB0 → VB110、BIW VB112 → QB0', c.peek('VB110') === 0x08 && c.getOutput('Q0.0') === 1 && c.getOutput('Q0.2') === 1 && c.getOutput('Q0.1') === 0, [c.peek('VB110'), c.peek('QB0')]);
}
console.log(out.join('\n'));
process.exitCode = /FAIL/.test(out.join('\n')) ? 1 : 0;
