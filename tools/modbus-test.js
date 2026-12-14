// 只使用内存中的虚拟通道。所有请求由测试主动推进扫描，无需串口和 TCP 监听。
'use strict';
const assert=require('node:assert/strict');
const program=`ORGANIZATION_BLOCK MAIN:OB1
BEGIN
Network 1
LD SM0.1
CALL MBUS_INIT, 1, 1, 9600, 2, 0, 0, 128, 32, 1000, &VB0, M0.1, MB1
Network 2
LD SM0.0
CALL MBUS_SLAVE, M0.2, MB2
Network 3
LD SM0.0
CALL MBUS_SERVER, M10.0, 502, 256, 56, 100, &VB2000, M0.3, MB3
Network 4
LD SM0.0
MOVW VW10, VW12
END_ORGANIZATION_BLOCK`;
module.exports=program;
async function main(){
  global.window=global;
  for(const name of ['smart-hw','smart-stl','smart-cpu','smart-modbus']) require('../src/plc/'+name+'.js');
  const S=XD.SMART,M=S.Modbus;
  const fresh=src=>{
    const cpu=new S.CPU({cpu:'ST20'});
    assert.deepEqual(cpu.load(S.parseAWL(src)).errors,[]);
    cpu.setInput('I0.2',1);cpu.setAI('AIW0',13824);
    assert.ok(cpu.run().ok);cpu.tick(0);
    return cpu;
  };
  const cpu=fresh(program);
  const pdu=(addr,values,count=1)=>{
    const a=M.parseAddress(addr);
    return M.buildPdu(a.table,!!values,a.index,values?.length || count,values);
  };
  const invoke=async (bytes,chan='rtu',unit=1)=>{
    const promise=M.request(cpu,chan,unit,bytes,40);
    cpu.tick(1);
    const res=await promise;
    return res ? Array.from(res) : null;
  };
  const pass=title=>console.log('PASS',title);
  assert.equal(cpu.peek('M0.1'),1);assert.equal(cpu.peek('MB1'),0);assert.equal(M.state(cpu).rtu.addr,1);
  pass('RTU 首扫初始化和完成位');
  await invoke(pdu(40001,[1234,-1]));
  assert.equal(cpu.peek('M0.2'),1);cpu.tick(1);assert.equal(cpu.peek('M0.2'),0);
  assert.equal(cpu.peek('VW0'),1234);assert.equal(cpu.peek('VW2'),-1);
  assert.deepEqual(await invoke(pdu(40001,null,2)),[3,4,4,210,255,255]);
  pass('保持寄存器多字往返，完成位仅持续一个扫描');
  await invoke(pdu(40006,[77]));assert.deepEqual(await invoke(pdu(40007)),[3,2,0,77]);
  pass('从站写入与用户程序数据传递');
  await invoke(pdu(1,[1]));await invoke(pdu(9,[1,0,1,1]));
  assert.deepEqual(await invoke(pdu(1,null,16)),[1,2,1,13]);
  assert.equal(cpu.getOutput('Q1.3'),1);
  pass('单线圈与多线圈读写');
  assert.deepEqual(await invoke(pdu(10001,null,8)),[2,1,4]);
  assert.deepEqual(await invoke(pdu(30001)),[4,2,54,0]);
  assert.equal(pdu(10001,[1]),null);assert.equal(pdu(30001,[1]),null);
  pass('只读触点和输入寄存器');
  assert.deepEqual(await invoke(pdu(41001)),[0x83,2]);
  assert.deepEqual(await invoke([8,0,0,0,0]),[0x88,1]);
  assert.deepEqual(await invoke([16,0,0,0,2,1,2]),[0x90,3]);
  assert.equal(cpu.peek('VW0'),1234);
  pass('错误地址、功能、长度均返回异常码且不改数据');
  assert.equal(await invoke(pdu(40001,[91]),'rtu',2),null);assert.equal(cpu.peek('VW0'),1234);
  assert.equal(await invoke(pdu(40001,[92]),'rtu',0),null);assert.equal(cpu.peek('VW0'),92);
  pass('错误站号无写入，广播写入无应答');
  assert.equal(M.state(cpu).tcp.on,false);
  cpu.poke('M10.0',1);cpu.tick(1);assert.ok(M.state(cpu).tcp.on);
  await invoke(pdu(40001,[333,555]),'tcp');
  assert.equal(cpu.peek('VW2000'),333);assert.equal(cpu.peek('VW2002'),555);assert.equal(cpu.peek('VW0'),92);
  assert.deepEqual(await invoke(pdu(40101),'tcp'),[0x83,2]);
  cpu.poke('M10.0',0);cpu.tick(1);assert.equal(M.state(cpu).tcp.on,false);
  pass('虚拟 TCP 通道与 RTU 分区独立');
  const pending=M.request(cpu,'rtu',1,pdu(40001,[888]),3000);
  cpu.stop();assert.equal(await pending,null);
  cpu.run();cpu.tick(2);assert.equal(cpu.peek('VW0'),92);
  assert.equal((await M.request(cpu,'tcp',1,pdu(40001,[123]),20)),null);
  assert.equal(M.state(cpu).q.tcp.length,0);
  pass('停止与超时清理待处理请求，重启不执行过期写入');
  assert.equal(fresh(program.replace('9600','9500')).peek('MB1'),2);
  assert.equal(fresh(program.replace('&VB0','&VB8190')).peek('MB1'),1);
  pass('非法波特率和超出 V 区的从站配置');
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
