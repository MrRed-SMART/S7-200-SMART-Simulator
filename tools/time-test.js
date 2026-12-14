// 两种进度分批方式运行同一段 1 小时仿真。该测试无需等待一小时的实际时间。
'use strict';
const assert=require('node:assert/strict');
global.window=global;
for(const moduleName of ['smart-hw','smart-stl','smart-cpu','smart-status'])require('../src/plc/'+moduleName+'.js');
const S=XD.SMART;
const src=`ORGANIZATION_BLOCK MAIN:OB1
BEGIN
Network 1
LD SM0.0
INCD VD0
Network 2
LD SM0.5
EU
INCD VD4
Network 3
LD SM0.4
EU
INCD VD8
Network 4
LD I0.0
= Q0.0
LD SM0.0
TON T37, +100
END_ORGANIZATION_BLOCK`;
function simulate(chunks,monitor) {
  const cpu=new S.CPU(),r=cpu.load(S.parseAWL(src));
  assert.deepEqual(r.errors,[]);
  if(monitor)cpu.setTrace(cpu.main);
  assert.ok(cpu.run().ok);
  let n=0;
  for (let second=1;second<=3600;second++) {
    cpu.setInput('I0.0',second%2);
    while (cpu.t<second*1000) cpu.tick(Math.min(second*1000-cpu.t,chunks[n++%chunks.length]));
    assert.equal(cpu.mode,'RUN');
    assert.equal(cpu.scanCount,second*1000+1);
    assert.equal(cpu.peek('VD0'),cpu.scanCount);
    assert.equal(cpu.peek('VD4'),second);
    assert.equal(cpu.peek('VD8'),Math.floor((second+30)/60));
    assert.equal(cpu.getOutput('Q0.0'),second%2);
    assert.equal(cpu.peek('T37').bit,Number(second>=10));
    if(second%10===0) cpu.log('测试记录 '+second);
  }
  assert.equal(cpu.diag.length,200);
  return {t:cpu.t,scans:cpu.scanCount,rising1s:cpu.peek('VD4'),rising60s:cpu.peek('VD8'),
    timer:cpu.peek('T37'),output:cpu.getOutput('Q0.0'),fault:cpu.fault};
}
const first=simulate([10],false);
const second=simulate([1,173,33,7,600,29,2,4,50,117],true);
assert.deepEqual(first,second);
console.log('PASS 1 小时仿真两轮一致，含不等步推进和指令监视',JSON.stringify(second));
