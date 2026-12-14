// 只在 IPv4 本机回环上分配系统临时端口，不操作系统服务。
'use strict';
const assert=require('node:assert/strict');
const {once}=require('node:events');
const net=require('node:net');
const {createLink}=require('../electron/link');
const {S7Server}=require('../electron/s7server');
const {localAddresses}=require('../electron/network');
const localhost='127.0.0.1';
const states=[];
const wc={isDestroyed:()=>false,send:(channel,state)=>{if(channel==='s7-state') states.push(state);}};
const pass=msg=>console.log('PASS',msg);
async function main() {
  const l=createLink(wc,{port:0});
  let other;
  try {
    assert.equal(l.status().state,'off');
    assert.ok(localAddresses().some(a=>a.ip===localhost && a.loopback));
    await assert.rejects(l.start('0.0.0.0'),/不可用/);
    await assert.rejects(l.start(''),/不可用/);
    assert.equal(states.length,0);
    pass('默认关闭，拒绝空地址和全网卡地址');
    const result=await Promise.all([l.start(localhost),l.start(localhost),l.start(localhost)]);
    assert.ok(result[0].port>0 && result.every(v=>v.on && v.port===result[0].port && !v.sessions));
    assert.equal(states.filter(s=>s.state==='busy').length,1);
    pass('连续开启仅创建一个本机监听');
    other=createLink(wc,{port:result[0].port});
    const denied=await other.start(localhost);
    assert.equal(denied.state,'error'); assert.ok(!denied.on && !denied.cooperate);
    assert.equal(l.status().on,true);
    pass('端口冲突保留原会话并提示错误');
    const sock=net.connect(result[0].port,localhost);
    await once(sock,'connect');
    assert.equal(l.status().sessions,0);
    const closed=once(sock,'close');
    await l.stop();
    await closed;
    assert.equal(l.status().state,'off');
    pass('普通 TCP 连接不显示已连接，关闭时释放套接字');
    const last=await other.start(localhost);
    assert.equal(last.on,true); await other.stop();
    pass('释放的端口可立即再用');
    for(let n=0;n<25;n++){
      const [r,s]=await Promise.all([l.start(localhost),l.stop()]);
      assert.equal(r.on,true); assert.equal(s.state,'off');
    }
    assert.equal(l.status().sessions,0);
    pass('25 轮交替开关直连后无残留会话');
    const server=new S7Server({info:()=>({cpu:'ST30'})});
    const id=(await server.identity()).toString('latin1');
    assert.ok(id.includes('SIM'));
    pass('使用仿真专用设备标识');
  } finally {
    other?.dispose();l.dispose();
  }
  await assert.rejects(l.start(localhost));
  pass('关闭工作台后不能再次开启');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
