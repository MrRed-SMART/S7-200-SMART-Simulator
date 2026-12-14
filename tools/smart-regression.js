// 无外部工程、无需网络。node tools/smart-regression.js
const assert = require('node:assert/strict');
const path = require('node:path');
global.window = global;
for (const id of ['smart-hw','smart-stl','smart-cpu','smart-status','smart-clock','plc-ladder','plc-monitor','plc-sample'])
  require(path.join(__dirname,'..','src','plc',id+'.js'));
const S = XD.SMART;
function test(name, run) { run(); console.log('PASS',name); }
const program = (ops) => S.parseAWL('ORGANIZATION_BLOCK MAIN:OB1\nBEGIN\nNetwork 1 // 调试\n'+ops+'\nEND_ORGANIZATION_BLOCK');
function start(ops, cfg) {
  const c = new S.CPU(S.SAMPLE.hw);
  assert.deepEqual(c.load(program(ops),cfg).errors,[]);
  assert.equal(c.run().ok,true);
  return c;
}
test('1 / 5 / 10 / 30 / 60 倍扫描、计数器和定时器一致',()=>{
  const run = (speed) => {
    const c = start('LD SM0.0\nINCD VD0\nTON T32, +5000\nLD SM0.6\nLD I0.0\nCTU C0, +3000');
    let stamp = 0;
    const clock = new XD.SimulationClock(dt=>c.tick(dt),assert.fail,()=>stamp);
    while(stamp<6000/speed) {
      stamp=Math.min(6000/speed,stamp+100);
      clock.pump(true,speed,10);
      while(clock.pending>=10) clock.pump(true,speed,10);
    }
    return [c.scanCount,c.peek('VD0'),c.peek('T32').cur,c.peek('C0').cur,c.peek('T32').bit,c.t];
  };
  const expected=run(1);
  assert.deepEqual(expected.slice(0,3),[6001,6001,6000]);
  for(const speed of [5,10,30,60]) assert.deepEqual(run(speed),expected);
});
test('事件循环阻塞 840 ms 后分批补齐，不跳过扫描',()=>{
  const c = start('LD SM0.0\nINCD VD0');
  let t = 0;
  const clock = new XD.SimulationClock(dt=>c.tick(dt),assert.fail,()=>t);
  t=840; clock.pump(true,10,10);
  assert.ok(clock.pending>0);
  while(clock.pending) clock.pump(true,10,10);
  assert.equal(c.peek('VD0'),8401);
  t+=5000; clock.pump(false,1,10);
  t+=10; clock.pump(true,1,10);
  assert.equal(c.peek('VD0'),8411);
});
test('休眠间隔有诊断，恢复后不会突跳',()=>{
  let t=0, events=0, elapsed=0;
  const clock=new XD.SimulationClock(dt=>elapsed+=dt,()=>events++,()=>t);
  t=90000; clock.pump(true,60,10);
  assert.deepEqual([events,elapsed],[1,0]);
  t+=10; clock.pump(true,1,10);
  assert.equal(elapsed,10);
});
test('扫描周期整定、非法时间增量和周期保护',()=>{
  const c=start('LD SM0.0\nINCW VW0');
  c.scanMs=7; c.tick(0); c.tick(6); assert.equal(c.scanCount,1);
  c.tick(1); assert.equal(c.scanCount,2);
  assert.throws(()=>c.tick(NaN)); assert.throws(()=>c.tick(-1));
  c.scanMs=0; assert.throws(()=>c.tick(1));
});
test('STOP 期间不累加定时器，不补发停机期间中断',()=>{
  const c=start('LD SM0.0\nTON T32, +500\nTON T33, +50\nTON T37, +5');
  c.tick(200); const timers=()=>[32,33,37].map(t=>c.peek('T'+t).cur);
  const prior=timers();
  c.intDue[10]=230;
  c.stop(); c.tick(8000); c.run(); c.tick(0);
  assert.deepEqual(timers(),prior);
  assert.equal(c.intDue[10],8230);
  c.tick(300); assert.deepEqual([32,33,37].map(t=>c.peek('T'+t).bit),[1,1,1]);
});
test('单次与批量推进同一程序，首扫、模拟量和输出一致',()=>{
  function run(parts) {
    const c=new S.CPU(S.SAMPLE.hw);
    c.load(S.parseAWL(S.SAMPLE.awl)); c.setAI('AIW16',16589); c.run();
    for(const dt of parts) c.tick(dt);
    return [c.scanCount,c.peek('VD100','real'),...c.extQ];
  }
  assert.deepEqual(run([6000]),run(Array(6000).fill(1)));
});
test('清程序后旧 OB、数据块初值、强制和跟踪均失效',()=>{
  const c=start('LD SM0.0\n= Q0.0',{dataBlock:'VW6 123'});
  c.setTrace(c.main);c.force('Q0.1',1);c.tick(50);
  assert.equal(c.peek('VW6'),123);
  c.dataImage=Uint8Array.of(42);
  c.clearProgram();c.powerOn();
  assert.equal(c.run().ok,false);
  assert.deepEqual([c.main,c.traceBlk,c.peek('VW6'),c.peek('VB0'),c.forces.size,c.getOutput('Q0.0')],[null,null,0,0,0,0]);
});
test('监控仅显示最新扫描，重新上电时清除旧跟踪',()=>{
  const c=start('LD SM0.0\n= Q0.0');
  c.setTrace(c.main);c.statusWatch(1,2);c.tick(10);
  assert.equal(c.traceScan[1],10);
  assert.ok(c.statusRead()[5]);
  c.stWatched[0].st.scan--; assert.equal(c.statusRead()[5],0);
  c.stop();c.powerOn();c.run();
  assert.equal(c.traceScan[1],-1);assert.equal(c.statusRead()[5],0);
});
test('越界地址、无效写入拒绝，浮点尾零与指数正确',()=>{
  const c=start('LD SM0.0\n= M0.0');
  for(const addr of ['I32.0','T256','C256','VD99999','M32.2','AIW112']) assert.throws(()=>c.peek(addr));
  assert.throws(()=>c.poke('VW0',NaN)); assert.throws(()=>c.force('Q32.0',1));
  for(const v of [0,1000000,1e-10,1e10,0.3])assert.equal(Number(S.fmtReal(v)),v);
});

test('LAD 串并联、常闭、嵌套分支与 CPU 逐项一致',()=>{
  for (const op of ['ALD','OLD']) {
    const c=start('LD I0.0\nON I0.1\nLD I0.2\nAN I0.3\n'+op+'\n= Q0.0');
    c.setTrace(c.main);
    const plan=S.Ladder.plan(c,c.main,c.main.code.map((_,i)=>i));
    assert.equal(plan.rungs.length,1);
    const r=plan.rungs[0];
    for(let i=0;i<16;i++) {
      c.extI[0]=i;c.tick(2);
      const trace=S.Ladder.evaluate(r,c,c.scanCount-1);
      const a=!!(i&1)||!(i&2), b=!!(i&4)&&!(i&8);
      const expected=op==='ALD'?a&&b:a||b;
      assert.equal(trace.get(r.tree).output,expected);
      assert.equal(trace.get(r.output).output,expected);
      assert.equal(!!c.getOutput('Q0.0'),expected);
    }
  }
});
test('LAD 使用取值时的触点状态，后续赋值不改变已执行梯级',()=>{
  const c=start('LD SM0.0\nA M0.0\n= Q0.0\nLD SM0.0\n= M0.0');
  c.setTrace(c.main);c.tick(0);
  const r=S.Ladder.plan(c,c.main,[0,1,2,3,4]).rungs[0];
  const t=S.Ladder.evaluate(r,c,0);
  assert.equal(c.peek('M0.0'),1); assert.equal(t.get(r.tree).output,false);
  c.tick(1);assert.equal(S.Ladder.evaluate(r,c,1).get(r.tree).output,true);
});
test('LAD 比较、定时器、边沿，复杂运算保留 STL',()=>{
  const c=start('LDW> VW0, +2\nOR< VD4, 1.0\nEU\nS M0.0, 1\nLD M0.0\nTON T37, +10\nLD SM0.0\nINCW VW0');
  c.setTrace(c.main);
  const plan=S.Ladder.plan(c,c.main,[0,1,2,3,4,5]);
  assert.equal(plan.rungs.length,2);
  assert.equal(plan.rungs[0].edge.op,'EU');
  assert.equal(plan.rungs[1].output.kind,'timer');
  assert.ok(S.Ladder.plan(c,c.main,[6,7]).reason);
  c.poke('VD4',2,'real');c.tick(0);
  c.poke('VD4',0,'real');c.tick(1);
  const r=plan.rungs[0];assert.equal(S.Ladder.evaluate(r,c,1).get(r.output).output,true);
  c.tick(1);assert.equal(S.Ladder.evaluate(r,c,2).get(r.output).output,false);
  assert.equal(c.peek('M0.0'),1);
});

test('含 WDR 的无限循环能触发扫描保护并重新加载',()=>{
  const c=start('LBL 0\nLD SM0.0\nWDR\nJMP 0');
  c.tick(1);
  assert.equal(c.mode,'STOP');assert.match(c.fault,/扫描超时/);
  assert.equal(c.extQ.some(Boolean),false);
  assert.deepEqual(c.load(program('LD SM0.0\n= Q0.0')).errors,[]);
  assert.ok(c.run().ok);c.tick(1);assert.equal(c.getOutput('Q0.0'),1);
});
test('截断和错误的块结束符不能运行',()=>{
  for(const end of ['', 'END_INTERRUPT_BLOCK','SUBROUTINE_BLOCK SUB:SBR0\nBEGIN\nEND_SUBROUTINE_BLOCK']){
    const c=new S.CPU();
    const parsed=S.parseAWL('ORGANIZATION_BLOCK MAIN:OB1\nBEGIN\nLD SM0.0\n= Q0.0\n'+end,'未完成.awl');
    assert.ok(c.load(parsed).errors.length); assert.equal(c.run().ok,false);
    assert.equal(c.getOutput('Q0.0'),0);
  }
});
