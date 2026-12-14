// electron tools/workbench-test.js [输出目录] [独立网页]。只用隐藏窗口，隔离存储和通信。
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path'), fs = require('node:fs'), assert = require('node:assert/strict');
const out=process.argv[2], entry=process.argv[3], standalone=process.env.SMART_WEB==='1';
const wait = ms => new Promise(r => setTimeout(r, ms));
const report = [];
const check = (name, ok, detail = '') => { assert.ok(ok, name + ': ' + detail); report.push('PASS ' + name + ' ' + detail); };
const pageFile=entry ? path.resolve(entry) : path.resolve(__dirname,'..','index.html');
const root=path.dirname(pageFile);
const quit = code => {
  console.log(report.join('\n'));
  if (out) {
    try { fs.writeFileSync(path.join(out, standalone ? 'public-ui.log' : 'desktop-ui.log'),report.join('\n')); }
    catch(e) { console.error('无法保存测试报告 '+e.message);code=1; }
  }
  app.exit(code);
};
app.commandLine.appendSwitch("force-device-scale-factor", process.env.SMART_SCALE || "1");
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  if(out) fs.mkdirSync(out,{recursive:true});
  if(!fs.existsSync(pageFile) || (!standalone && !fs.existsSync(path.join(root,'electron','preload.js')))) {
    throw new Error('工作台测试入口无效，请传入完整应用内的 index.html 或选择独立网页版。');
  }
  // 图解只使用文档示例地址，不开放本机 TCP 端口。
  const example='192.0.2.18';
  let copies=0, starts=0;
  ipcMain.handle('s7-ifaces',()=>[{name:'以太网 3',ip:example,recommended:true,description:'Siemens PLCSIM Virtual Ethernet Adapter'},{name:'本机回环',ip:'127.0.0.1'}]);
  ipcMain.handle('s7-status',()=>({state:'off',on:false}));
  ipcMain.handle('s7-start',(_e,ip)=>{starts++;return {state:'on',on:true,sessions:0,host:ip};});
  ipcMain.handle('s7-stop',()=>({state:'off',on:false,sessions:0}));
  ipcMain.handle('s7-clear',()=>{});
  ipcMain.handle('s7-copy',(_e,ip)=>{assert.equal(ip,example);copies++;});
  const w = new BrowserWindow({show:false, useContentSize:true, width:1440,height:900, webPreferences:{
    offscreen:true, backgroundThrottling:false, partition:'workbench-test', sandbox:true, contextIsolation:true,
    preload: standalone ? undefined : path.join(root,'electron','preload.js')
  }});
  const wc = w.webContents, errors = [];
  wc.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
  wc.on('console-message',(_e,level,message,line,source) => { if (level >= 3) errors.push(message+' '+line+' '+source); });
  const js = x => wc.executeJavaScript(x);
  const click = async s => js(`(() => {
    const el = document.querySelector(${JSON.stringify(s)});
    if (!el) throw new Error('缺少控件 '+${JSON.stringify(s)});
    if (typeof el.click === 'function') el.click();
    else el.dispatchEvent(new MouseEvent('click',{bubbles:true}));
  })()`);
  const page = async id => { await click('[data-page="plc:'+id+'"]'); await wait(130); };
  const shot = async name => {
    if (!out) return;
    await js('a.refresh();void 0');wc.invalidate();
    await wait(100);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(out,(standalone ? 'web-' : '')+name+'.png'),img.resize({width:w.getContentSize()[0]}).toPNG());
  };
  const crop = async (name, selector) => {
    if (!out) return;
    wc.invalidate();
    await wait(110);
    const rect = await js(`(()=>{const {x,y,width,height} = q(${JSON.stringify(selector)}).getBoundingClientRect();
      return {x:Math.floor(x),y:Math.floor(y),width:Math.ceil(width),height:Math.ceil(height)};})()`);
    const img = await wc.capturePage(rect);
    fs.writeFileSync(path.join(out,(standalone ? 'web-' : '')+name+'.png'),img.toPNG());
  };
  const load = async () => {
    await wc.loadFile(pageFile);
    await wait(300);
    await js(`window.u=XD.app.plcUI; window.a=XD.app; window.c=u.cpu;window.q=s=>document.querySelector(s);window.confirm=()=>true;void 0`);
  };
  try {
    await load();
    await page('status');
    check('直接进入独立工作台',await js("a.page==='plc:status' && !q('#modes') && !q('#btnHome') && document.querySelectorAll('button[data-page]').length===7"));
    check('各页在导航和标题旁说明用途',await js(`q('#pageHint').textContent.includes('扫描结果') && [...document.querySelectorAll('button[data-page]')].every(b=>b.title.length>5)`));
    await shot('home');
    await click('#btnGuide'); await wait(130);
    check('连接说明使用独立入口',await js("q('#connectionGuide').open && q('#connectionTitle').textContent==='MicroWIN 直连'"));
    await crop('guide-start','#connectionGuide');
    await crop('guide-off','#connLocal');
    if(standalone) {
      check('网页说明离线限制',await js("q('#connControls').hidden && q('#connMessage').textContent.includes('Windows') && !q('#linkMenu')"));
    } else {
      check('显示推荐网卡，未自动启动',starts===0 && await js("q('#connSelect').value==='192.0.2.18' && q('#connToggle').disabled===false"));
      await click('#connToggle'); await wait(150);
      check('等待状态和网卡锁定',starts===1 && await js("q('#connState').textContent==='等待连接' && q('#connSelect').disabled"));
      await crop('guide-ready','#connectionGuide');
      await crop('guide-local','#connLocal');
      await crop('guide-ip','.conn-address');
      await shot('guide-full');
      await click('#connCopy'); await wait(90);
      check('复制当前选中地址',copies===1);
      wc.send('s7-state',{state:'on',on:true,sessions:1,host:example});
      await wait(130);
      check('已连接与 CPU STOP 分开显示',await js("q('#connState').textContent==='已连接' && q('#connCpu').textContent.includes('STOP')"));
      await crop('guide-connected','#connectionGuide');
      await click('#connBack');await wait(80);
      check('关闭教程后保留通信状态',await js("q('#linkState').textContent==='已连接'"));
      await click('#linkMenu'); await click('#connToggle');await wait(120);
      check('断开后可以重新选择网卡',await js("!q('#connSelect').disabled && q('#connState').textContent==='未开启'"));
    }
    w.setContentSize(760,600);await wait(180);
    await shot('guide-narrow');
    check('小窗教程完整可滚动',await js("q('#connBack').getBoundingClientRect().bottom<innerHeight && q('.conn-body').scrollWidth<=q('.conn-body').clientWidth+1"));
    await click('#connBack');
    w.setContentSize(1440,900);await wait(240);
    check('说明未改变当前程序、输入和扫描状态',await js("u.cpu===c && !c.scanCount && (c.extI[0]&0x79)===0x61"));
    const step = () => click('[data-a=step]');
    const selectNet = num => js(`(() => {
      const sel=q('#monNet');
      sel.value=[...sel.options].find(o=>parseInt(o.textContent,10)===${num}).value;
      sel.dispatchEvent(new Event('change'));
    })()`);
    await selectNet(8);
    await step();
    check('工作台首扫 50%',await js("c.peek('VD100','real')===50 && c.scanCount===1 && !a.engine.running"));
    await click('[data-level="20"]');
    check('暂停时输入待扫描',await js("q('#samplePending').textContent==='待扫描' && c.peek('VD100','real')===50"));
    await step(); await wait(150);
    check('工作台低液位先开阀',await js("c.getOutput('Q0.1')===1 && c.getOutput('Q0.0')===0 && q('#samplePending').textContent===''"));
    await shot('practice-valve');
    await click('[data-valve="open"]'); await step(); await wait(170);
    check('工作台开到位后启泵',await js("c.getOutput('Q0.0')===1 && c.peek('I0.4')===1 && !c.peek('I0.5') && c.scanCount===3"));
    await shot('practice-pump');
    await crop('practice-controls','#sampleInputs');
    await crop('practice-rung','.network[data-net="7"]');
    await page('dev');
    await click('[data-input="I0.3"]'); await step();
    await page('status'); await wait(200);
    check('跨页单扫保留梯形图通路与段位置',await js(`c.scanCount===4 && !!c.peek('I0.3') && q('[data-lad-pin="Q0.0"]').dataset.flow.includes('o')
      && Math.abs(q('[data-net="7"]').getBoundingClientRect().top-q('.column-key').getBoundingClientRect().bottom)<4`));
    await click('[data-level="85"]'); await step();
    check('工作台达到高位后停泵关阀',await js("!c.getOutput('Q0.0') && !!c.getOutput('Q0.2')"));
    await click('[data-pump="0"]'); await click('[data-valve="closed"]'); await step();
    check('工作台六步补油完成',await js("!c.getOutput('Q0.2') && c.peek('I0.5')===1 && c.scanCount===6 && !c.peek('M2.0')"));
    await load();
    await page('dev');
    await click('[data-input="I0.0"]');
    check('输入开关切换',await js("(c.extI[0]&1)===0"));
    await click('[data-input="I0.0"]');
    check('输入开关复原',await js("(c.extI[0]&1)===1"));
    await shot('dev');
    await page('status');
    check('示例优先显示 LAD',await js("q('#monLad').getAttribute('aria-pressed')==='true'"));
    await click('#monStl');
    await click('[data-a=run]');
    await wait(800);
    check('运行与逻辑结果',await js("c.scanCount>200 && !!q('[data-rlo=\u00221\u0022]')"));
    await shot('monitor');
    if (!standalone) {
      await click('#btnGuide');
      await wait(120);
      await click('#connToggle');
      await wait(130);
      wc.send('s7-state',{state:'on',on:true,sessions:1,host:example});
      await wait(120);
      check('教程实时显示扫描与时钟位',await js("q('#connRun').hidden && /扫描中/.test(q('#connCpu').textContent) && /[01]$/.test(q('#connClock').textContent)"));
      await crop('guide-clock','.conn-result');
      await crop('guide-active','#connectionGuide');
      await click('#connToggle'); await wait(120); await click('#connBack');
    }
    const sizeTest = async (width,height) => {
      w.setContentSize(width,height);
      await wait(160);
      const d = await js(`['header','.plc-op','.monitor-tools','#status','#page'].map(s=>[s,q(s).scrollWidth-q(s).clientWidth]).filter(([,d])=>d>1)`);
      if (width===760) {
        if(!standalone) check('小窗保留直连状态和产品名称',await js("q('#linkState').offsetWidth>0 && q('.brand b').offsetWidth>0"));
        check('缩小窗口自动收起监视区',await js("q('#monWatch').getAttribute('aria-expanded')==='false'"));
        await click('#monWatch');
        check('监视区展开不遮挡工具栏',await js("q('#quickWatch').getBoundingClientRect().top >= q('.monitor-tools').getBoundingClientRect().bottom-1"));
        await click('#hideWatch');
      }
      await shot('layout-'+width);
      check('窗口 '+width, d.length===0,JSON.stringify(d));
    };
    for (const width of [1280,1024,900,821,760,740,1440]) await sizeTest(width, width>1100?840:width===740?540:680);
    await click('#btnRun');
    const scans = await js('c.scanCount');
    await wait(210);
    check('暂停无额外扫描',await js('c.scanCount')===scans);
    await click('[data-a=step]'); await click('[data-a=step]');
    check('单次扫描 × 2',await js('c.scanCount')===scans+2);
    await click('[data-a=run]');
    await js("q('#monNet').value='14';q('#monNet').dispatchEvent(new Event('change'))");
    await wait(240);
    await shot('jump');
    report.push('jump [top,bar,scroll] '+await js(`[q('[data-net="14"]').getBoundingClientRect().top,q('.column-key').getBoundingClientRect().bottom,u.body.scrollTop]`));
    check('跳转程序段',await js("Math.abs(q('[data-net=\"14\"]').getBoundingClientRect().top-q('.column-key').getBoundingClientRect().bottom)<4"));
    await js("q('#monFind').value='M3.0';q('#monFind').dispatchEvent(new Event('input'))");
    check('筛选',await js("document.querySelectorAll('.network:not([hidden])').length===2"));
    await click('.network:not([hidden]) [data-pin="M3.0"]');
    check('添加监视',await js("u.monitorPins[0].addr==='M3.0' && u.watch.some(w=>w.addr==='M3.0')"));
    await click('#monFold'); await click('#monFold');
    await js("q('#monFind').value='';q('#monFind').dispatchEvent(new Event('input'))");
    await click('#monLad');
    await js("q('#monNet').value='5';q('#monNet').dispatchEvent(new Event('change'))");
    await wait(200);
    check('LAD 与保留的 STL 段',await js("!!q('.network[data-net=\\\"5\\\"] .lad-rung') && !!q('.network[data-net=\\\"0\\\"] .lad-fallback')"));
    await shot('lad');
    await click('[data-lad-pin="Q0.1"]');
    check('LAD 点击监视',await js("u.monitorPins[0].addr==='Q0.1'"));
    await click('#monStl');
    await click('[data-a=stop]'); await wait(130);
    check('STOP 清输出',await js("c.mode==='STOP' && !c.extQ.some(Boolean)"));
    await click('[data-a=step]');
    check('静止状态启动单次扫描',await js("c.mode==='RUN'&&!a.engine.running"));
    await click('[data-a=run]');
    await page('sim'); await shot('sim');
    await js("q('#wAdd').value='I0.0';q('#wAdd').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))");
    await wait(180);
    await click('#simT tr[data-i]:nth-last-child(2) .wfrc');
    check('强制',await js("c.forces.has('I0.0')"));
    await click('#cpuMenu summary'); await click('[data-a=unforce]');
    check('取消强制',await js("!c.forces.size"));
    await click('#btnRun');
    const addWatch=addr=>js(`q('#wAdd').value=${JSON.stringify(addr)};q('#wAdd').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))`);
    await addWatch('SM0.5');
    check('只读时钟位禁止修改',await js(`document.querySelectorAll('#simT tr[data-i]')[u.watch.findIndex(w=>w.addr==='SM0.5')].querySelector('.wbit').disabled`));
    await addWatch('AIW999');
    check('无效模拟量无法进入监视表',await js("!u.watch.some(w=>w.addr==='AIW999') && q('#wAdd').title.length>0"));
    await js("u.names['I32.0']='越界'; u.names['AIW999']='越界模拟量'; void 0");
    await click('[data-a=wsyms]');
    check('批量导入自动跳过无效符号',await js("!u.watch.some(w=>w.addr==='I32.0' || w.addr==='AIW999')"));
    await addWatch('IB0');await wait(150);
    await js(`window.ibRow=document.querySelectorAll('#simT tr[data-i]')[u.watch.findIndex(w=>w.addr==='IB0')];ibRow.scrollIntoView({block:'center'});ibRow.querySelector('.wval').value='16#02';ibRow.querySelector('[data-a=wpoke]').click()`);
    await wait(140);
    check('写入暂停状态的输入字节仅改变外部输入',await js("c.extI[0]===2 && c.mem.I[0]!==2 && !!ibRow.querySelector('.pending-io')"));
    await step();
    check('单次扫描采样待更新输入',await js("c.mem.I[0]===2 && !ibRow.querySelector('.pending-io')"));
    for(const id of ['prog','diag','modbus','hw','dev','status']) await page(id);
    await click('#cpuMenu summary'); await shot('menu');
    await click('[data-a=clearprog]');
    check('清除后不能重启旧程序', await js("!u.cpu.main && !u.cpu.run().ok && !u.result && !u.cpu.blocks.length"));
    await page('prog'); await click('[data-a=sample]'); await click('[data-a=run]');
    await page('status');
    await js("q('#speed').value='60';q('#speed').dispatchEvent(new Event('change'));");
    const perf = await js(`(async()=>{ const t=performance.now(),n=u.cpu.scanCount;let last=t,peak=0;for(let i=0;i<120;i++){await new Promise(r=>setTimeout(r,10));const x=performance.now();peak=Math.max(peak,x-last);last=x;}return [Math.round((u.cpu.scanCount-n)/(last-t)),Math.round(peak)];})()`);
    report.push('INFO 60x measured x, max task interval ms '+perf);
    check('倍速下持续运行',await js("u.cpu.mode==='RUN' && u.cpu.scanCount>1000"));
    if (process.env.SMART_SOAK === '1') {
      const result = await js(`(async () => {
        const cpu = u.cpu;
        q('#speed').value='1'; q('#speed').dispatchEvent(new Event('change'));
        await new Promise(r=>setTimeout(r,500));
        const n=cpu.scanCount, t=performance.now();
        let prev=n, gap=0, last=t, stalls=0;
        for (let k=0; k<240; k++) {
          if (k%10===0) a.showPage(['plc:dev','plc:sim','plc:status','plc:diag'][k/10%4]);
          await new Promise(r=>setTimeout(r,250));
          if (cpu.scanCount<=prev) stalls++;
          const now=performance.now();
          gap=Math.max(gap,now-last); last=now; prev=cpu.scanCount;
        }
        return {scans:cpu.scanCount-n,elapsed:Math.round(performance.now()-t),stalls,maxInterval:Math.round(gap),mode:cpu.mode};
      })()`);
      check('持续运行与切页',result.mode==='RUN' && !result.stalls && Math.abs(result.scans-result.elapsed)<150,JSON.stringify(result));
    }
    await page('prog');
    const large = await js(`(async()=>{
      const cpu=u.cpu;
      const awl=['ORGANIZATION_BLOCK MAIN:OB1','BEGIN'];
      for(let i=1;i<=1500;i++) awl.push('Network '+i,'LD I0.0','AN M0.0','= M0.1');
      awl.push('END_ORGANIZATION_BLOCK');
      await u.importFiles([new File([awl.join('\\n')],'demo.awl')]);
      const t=performance.now();
      a.showPage('plc:status');
      q('#monNet').value='1499'; q('#monNet').dispatchEvent(new Event('change'));
      return [Math.round(performance.now()-t),document.querySelectorAll('[data-pc]').length,!!q('[data-net="1499"]'),cpu.errors.length];
    })()`);
    check('4500 条指令分页与末段定位',large[1]<=240 && large[2] && !large[3],JSON.stringify(large));
    await page('prog');
    await js(`u.importFiles([new File(['ORGANIZATION_BLOCK MAIN:OB1\\nBEGIN\\nNetwork 1\\nLD SM0.0\\n= Q0.0\\nEND_ORGANIZATION_BLOCK'],'demo.awl')])`);
    check('导入 AWL 替换示例',await js("u.cpu.main && u.cpu.blocks.length===1 && !u.cpu.errors.length && u.cpu.mode==='STOP'"));
    await click('[data-a=step]');
    check('导入程序单扫输出',await js("u.cpu.getOutput('Q0.0')===1 && !a.engine.running"));
    await click('[data-a=stop]');
    await js(`u.importFiles([new File(['ORGANIZATION_BLOCK MAIN:OB1\\nBEGIN\\nNetwork 1\\nBADOP VB50\\nEND_ORGANIZATION_BLOCK'],'demo.awl')])`);
    await click('[data-a=run]');
    check('编译失败不进入 RUN',await js("u.cpu.errors.length && u.cpu.mode==='STOP' && !u.cpu.getOutput('Q0.0')"));
    await click('[data-a=sample]');
    await click('[data-a=run]');
    await js(`u.importFiles([new File([${JSON.stringify(require('./modbus-test.js'))}],'demo.awl')])`);
    await page('modbus');
    check('虚拟从站显示停机状态',await js("q('#mbRtu').textContent.includes('STOP')"));
    await click('[data-a=run]');await wait(250);
    check('启动后虚拟从站状态自动更新',await js("q('#mbRtu').textContent.includes('9600')"));
    await js("q('#mbCount').value='65537'"); await click('[data-mb=read]');
    check('拦截无效虚拟主站读取数量',await js("q('#mbLog').textContent.includes('125') && !u.mbBusy"));
    await js("q('#mbCount').value='1';q('#mbVals').value='65536'"); await click('[data-mb=write]');
    check('拦截越界寄存器值',await js("q('#mbLog').textContent.includes('65535') && !u.mbBusy"));
    await js("q('#mbVals').value='1234'"); await click('[data-mb=write]'); await wait(180);
    await click('[data-mb=read]'); await wait(180);
    check('工作台虚拟主站回读',await js("q('#mbRes').textContent.includes('1234') && u.cpu.peek('VW0')===1234"));
    await click('[data-a=stop]');
    check('停止后从站状态清除',await js("q('#mbRtu').textContent.includes('STOP')"));
    check('渲染无异常',!errors.length, errors.join('\n'));
  } catch(e) { report.push(e.stack,...errors); return quit(1); }
  quit(0);
}).catch(e=>{report.push(e.stack);quit(1);});
