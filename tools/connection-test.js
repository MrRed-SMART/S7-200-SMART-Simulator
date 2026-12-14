// electron tools/connection-test.js [结果目录] [可选 app.asar 路径]
// 在隔离工作台上验证本机直连。协议样本全部在内存中生成，只连接本测试刚创建的回环临时端口。
'use strict';
const {app,BrowserWindow}=require('electron');
const path=require('node:path'),fs=require('node:fs');
const net=require('node:net'),assert=require('node:assert/strict');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const out=process.argv[2],root=path.resolve(process.argv[3] || path.resolve(__dirname,'..'));
const reports=[];
function check(msg,condition,why='') {
  assert.ok(condition,msg+' '+why);
  reports.push('PASS '+msg);
}
async function until(fn,ms=5500) {
  const stop=Date.now()+ms;
  do {if (await fn()) return;await delay(25);} while(Date.now()<stop);
  throw new Error('等待超时 '+fn.toString());
}
const hex=s=>Buffer.from(s,'hex');
async function client(link) {
  const {host,port,on}=link.status();
  assert.ok(on && host==='127.0.0.1' && port>1024);
  const s=net.connect(port,'127.0.0.1');
  await once(s,'connect');
  s.on('timeout',()=>s.destroy(new Error('测试回环无应答')));
  const parts=s[Symbol.asyncIterator]();
  let buf=Buffer.alloc(0),ref=0;
  async function tx(payload) {
    const h=Buffer.from([3,0,0,0]);
    h.writeUInt16BE(payload.length+4,2);
    s.write(Buffer.concat([h,payload]));
    s.setTimeout(4000);
    while (buf.length<4 || buf.length<buf.readUInt16BE(2)) {
      const {done,value}=await parts.next();
      assert.equal(done,false);
      buf=Buffer.concat([buf,value]);
    }
    s.setTimeout(0);
    const size=buf.readUInt16BE(2);
    const reply=buf.subarray(0,size);
    buf=buf.subarray(size);
    return reply;
  }
  async function s7(par,dat=Buffer.alloc(0)) {
    const header=hex('32010000000000000000');
    header.writeUInt16BE(++ref,4);header.writeUInt16BE(par.length,6);header.writeUInt16BE(dat.length,8);
    const p=(await tx(Buffer.concat([hex('02f080'),header,par,dat]))).subarray(7);
    assert.equal(p.readUInt16BE(4),ref);
    const hl=p[1]===3 || p[1]===2 ? 12 : 10,pl=p.readUInt16BE(6);
    return {err:hl===12?p.readUInt16BE(10):0,par:p.subarray(hl,hl+pl),dat:p.subarray(hl+pl)};
  }
  async function hello() {
    const confirm=await tx(hex('11e00000000100c1020101c2020101c0010a'));
    assert.equal(confirm[5],0xd0);assert.equal(link.status().sessions,0);
    const session=await s7(hex('f0000001000103c0'));
    assert.equal(session.par.toString('hex'),'f0010001000100f0');
    await until(()=>link.status().sessions===1);
  }
  function item(area,offset,n) {
    const param=Buffer.from([4,1,0x12,10,16,2,0,n,0,area===0x84?1:0,area,0,0,0]);
    param.writeUIntBE(offset*8,11,3);return param;
  }
  async function read(area,offset,n) {
    const reply=await s7(item(area,offset,n));
    assert.equal(reply.dat[0],0xff);return reply.dat.subarray(4);
  }
  async function writeWord(addr,value) {
    const par=item(0x84,addr,2);par[0]=5;
    const bytes=hex('000400100000');bytes.writeUInt16BE(value,4);
    return (await s7(par,bytes)).dat[0];
  }
  async function load(name,body) {
    const nm=Buffer.from(name,'latin1');
    const metadata=Buffer.from('\r1'+String(body.length).padStart(6,'0')+'000000','latin1');
    assert.equal((await s7(Buffer.concat([hex('fa0001000000000009'),nm,metadata]))).err,0);
    for (let o=0;o<body.length;o+=200) {
      const part=body.subarray(o,o+200),head=hex('000000fb');
      head.writeUInt16BE(part.length,0);
      const ack=await s7(Buffer.from([0xfb,o+200<body.length?1:0]),Buffer.concat([head,part]));
      assert.equal(ack.err,0);
    }
    assert.equal((await s7(Buffer.concat([hex('fc0001000000000009'),nm]))).err,0);
    return s7(Buffer.concat([hex('28000000000000fd000a0100'),nm.subarray(1),hex('055f494e5345')]));
  }
  return {hello,load,read,writeWord,close:()=>s.destroy(),
    run:()=>s7(hex('28000000000000fd000009505f50524f4752414d')),
    stop:()=>s7(hex('29000000000009505f50524f4752414d'))};
}
function block(type,code) {
  const b=Buffer.alloc(36+code.length);b[0]=b[1]=0x70;b[5]=type;b.writeUInt32BE(code.length,32);
  code.copy(b,36);return b;
}
async function main() {
  // 先在受控的异步入口检查目录。参数有误只在测试日志中报告，不触发主进程错误窗口。
  const required=['index.html','electron/link.js','electron/preload.js'];
  if(!required.every(name=>fs.existsSync(path.join(root,name)))) {
    throw new Error('连接测试入口无效，请传入完整的应用目录或 app.asar 文件。');
  }
  const {attach}=require(path.join(root,'electron','link.js'));
  const win=new BrowserWindow({show:false,webPreferences:{partition:'smart-link-test',sandbox:true,
    contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(root,'electron','preload.js')}});
  const wc=win.webContents, errors=[],link=attach(win,{port:0});
  wc.on('console-message',(_e,level,msg)=>{if(level>=3) errors.push(msg);});
  const js=s=>wc.executeJavaScript(s);
  const click=id=>js('q('+JSON.stringify('#'+id)+').click()');
  let c;
  try {
    await win.loadFile(path.join(root,'index.html'));
    await js("window.q=s=>document.querySelector(s);window.u=XD.app.plcUI;void 0");
    check('启动时没有监听，示例处于 STOP',!link.status().on && await js("u.sampleOn && u.cpu.mode==='STOP'"));
    await click('btnGuide');
    await until(()=>js("!q('#connSelect').disabled && [...q('#connSelect').options].some(o=>o.value==='127.0.0.1')"),14500);
    await js("q('#connSelect').value='127.0.0.1';q('#connSelect').dispatchEvent(new Event('change'))");
    await click('connToggle');
    await until(()=>link.status().on && js("q('#connState').textContent==='等待连接'"));
    check('从教程按钮开启回环临时端口',link.status().host==='127.0.0.1' && link.status().port>1024);
    c=await client(link);await c.hello();
    await until(()=>js("q('#connState').textContent==='已连接'"));
    check('会话建立，CPU 仍为 STOP',await js("q('#connCpu').textContent.includes('STOP')"));
    const info=await c.read(3,0,16);
    check('联机读取当前仿真 CPU 型号',info.toString('latin1').trim()==='CPU ST30');
    await click('connRun');
    await until(()=>js("u.cpu.mode==='RUN' && u.cpu.scanCount>20"));
    const values=new Set(),shown=new Set();
    for(let i=0;i<24 && (values.size<2 || shown.size<2);i++) {
      const b=await c.read(5,0,1);
      assert.equal(b[0]&1,1); values.add((b[0]>>5)&1);
      shown.add(await js("q('#connClock').dataset.bit"));
      shown.delete('—'); await delay(75);
    }
    check('不下载程序即可在两端读到交替变化的 SM0.5',values.size===2 && shown.has('0') && shown.has('1'));
    check('STOP 从会话传递到界面',(await c.stop()).err===0 && await js("u.cpu.mode==='STOP'"));
    const program=block(8,hex('fe9c014a82981300006200ed')); // LD I0.0 / = Q0.0
    const loaded=await c.load('_0800001P',program);
    check('合成程序块替换内置示例',loaded.err===0 && await js("!u.sampleOn && u.sources[0].fromPlc && !u.cpu.errors.length"),loaded.err);
    const code=await js("u.sources[0].text");
    check('下载后教程不覆盖自定义程序',await js("q('#connRun').hidden") && /Q0\.0/i.test(code),code);
    const bad=await c.load('_0800001P',program.subarray(0,program.length-1));
    check('截断下载明确失败并保留原程序',bad.err!==0 && code===await js("u.sources[0].text"));
    const db=block(10,hex('000004d2'));
    check('数据块初值写入 VW2',(await c.load('_0A00001P',db)).err===0 && await js("u.cpu.peek('VW2')===1234"));
    const config=Buffer.alloc(24);config[0]=24;config[1]=0xa0;config.set([0x80,0,2,0],20);
    const hw=await c.load('_0B00000P',block(11,config));
    check('切换为 ST20 后程序和数据块保留',!hw.err && await js("u.cpu.cfg.cpu==='ST20' && u.cpu.peek('VW2')===1234 && u.sources[0].fromPlc"));
    await js("u.cpu.setInput('I0.0',1); XD.app.setRunning(false)");
    check('直连 RUN 恢复暂停时钟',(await c.run()).err===0 && await js("u.cpu.mode==='RUN' && XD.app.engine.running"));
    await until(()=>js("u.cpu.scanCount>25"));
    check('下载程序执行，输入能驱动仿真输出',((await c.read(0x82,0,1))[0]&1)===1);
    await js("u.cpu.setInput('I0.0',0)");
    await until(async()=>((await c.read(0x82,0,1))[0]&1)===0);
    check('状态表写入与读取一致',await c.writeWord(100,0x1234)===0xff && (await c.read(0x84,100,2)).readUInt16BE(0)===0x1234 && await js("u.cpu.peek('VW100')===4660"));
    c.close();await until(()=>link.status().sessions===0 && js("q('#connState').textContent==='等待连接'"));
    check('会话结束后保留监听，CPU 继续扫描',link.status().on && await js("u.cpu.mode==='RUN'"));
    for (let n=0;n<5;n++) {
      c=await client(link);await c.hello();assert.equal((await c.read(3,483,1))[0],1);
      if (n!==4) {c.close();await until(()=>link.status().sessions===0);}
    }
    check('五次重连保持 CPU 模式与数据',(await c.read(0x84,100,2)).readUInt16BE(0)===0x1234);
    await click('connToggle');await until(()=>link.status().state==='off' && js("q('#connState').textContent==='未开启'"));
    check('退出直连后独立仿真仍在运行',!link.status().sessions && await js("u.cpu.mode==='RUN'"));
    check('工作台无脚本异常',errors.length===0,errors.join(' '));
  } finally {
    c?.close();await link.stop();link.dispose();win.destroy();
  }
}
function finish(code) {
  clearTimeout(timeout);
  if(out) {
    try { fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'connection-test.log'),reports.join('\n')); }
    catch(e) { reports.push('无法保存测试报告 '+e.message);code=1; }
  }
  console.log(reports.join('\n'));app.exit(code);
}
const timeout=setTimeout(()=>{reports.push('FAIL 回环联调超时');finish(2);},45000);
app.disableHardwareAcceleration();
app.whenReady().then(main).then(()=>finish(0)).catch(err=>{reports.push('FAIL '+err.message);finish(1);});
