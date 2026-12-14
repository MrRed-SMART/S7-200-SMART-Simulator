'use strict';
const vm = require('node:vm');
const path = require('node:path');
const fs = require('node:fs');
const zlib = require('node:zlib');
const {S7Server} = require('./s7server.js');
const network = require('./network.js');
const ctx = { TextDecoder };
ctx.window = ctx;
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','src','plc','smart-mc.js'),'utf8'),ctx,{filename:'smart-mc.js'});
const MC = ctx.XD.SMART.MC;

// 一个窗口对应一个本机服务。只有主进程可以设置端口，页面只能选择本机 IPv4。
function createLink(wc,{port=102,confirm=async()=>false}={}) {
  const pending = new Map();
  let server=null, nextId=0, disposed=false, queue=Promise.resolve();
  let status={state:'off',on:false,sessions:0,host:'',port,msg:''};
  const send=(name,data)=>{ if(!disposed && !wc.isDestroyed()) wc.send(name,data); };
  const state=next=>{
    status={...status,cooperate:false,...next};
    send('s7-state',status);
    return status;
  };
  const log=(msg,level)=>send('s7-log',{msg,level});
  function call(method,...args) {
    if(disposed || wc.isDestroyed()) return Promise.reject(new Error('工作台已关闭'));
    return new Promise((resolve,reject)=>{
      const id=++nextId;
      const timeout=setTimeout(()=>{
        pending.delete(id);
        reject(new Error('仿真 CPU 未能及时响应'));
      },8000);
      pending.set(id,{resolve,reject,timeout});
      send('s7-call',{id,method,args});
    });
  }
  function reply(m) {
    const item=pending.get(m.id);
    if (!item) return;
    clearTimeout(item.timeout); pending.delete(m.id);
    if (m.ok) item.resolve(m.val); else item.reject(new Error(String(m.err)));
  }
  const adapter = {
    info:()=>call('info'),
    mode:()=>call('mode'),
    run:()=>call('run'),
    stop:reason=>call('stop',reason),
    read:async (...args)=>Buffer.from(await call('read',...args)),
    write:(area,offset,bytes)=>call('write',area,offset,Uint8Array.from(bytes)),
    writeBit:(...args)=>call('writeBit',...args),
    unforceAll:()=>call('unforceAll'),
    statusWatch:(...args)=>call('statusWatch',...args),
    statusRead:async()=>Buffer.from(await call('statusRead')),
    async loadBlock(type,num,bytes) {
      if (type!==8) return call('loadBlock',type,num,Uint8Array.from(bytes));
      const result = MC.decodeBlock(new Uint8Array(bytes), data=>new Uint8Array(zlib.inflateSync(data,{maxOutputLength:2*1024*1024})));
      if (result.head && result.head!=='fe 9c 01 4a 82 98 13') log('程序块头 '+result.head+'（与已知样本不同，已按标准格式解析）','info');
      return call('loadProgram',result.awl,result.blocks.length,result.skipped.length);
    },
    log:msg=>log(msg,/失败|异常|拒绝/.test(msg)?'err':'info')
  };
  function shutdown() {
    const old=server;
    server=null;
    old?.close();
    for(const item of pending.values()) {
      clearTimeout(item.timeout); item.reject(new Error('直连已断开'));
    }
    pending.clear();
  }
  function serial(task) {
    queue=queue.then(task,task);
    return queue;
  }
  async function start(host,cooperate=false) {
    const local=network.localAddresses();
    if(disposed || !local.some(a=>a.ip===host)) throw new Error('此 IP 已不可用，请刷新网卡后重新选择。');
    if(server?.tcp?.listening && status.host===host) return status;
    if(server) throw new Error('请先断开直连再切换网卡。');
    if(cooperate) {
      if(!status.cooperate || host!==status.host || port!==102 || !await confirm()) return status;
    }
    state({state:'busy',on:false,host,sessions:0,msg:cooperate?'正在协调端口…':'正在开启直连…'});
    const s = new S7Server(adapter,{accept:ip=>network.localAddresses().some(item=>item.ip===ip)});
    const publish=()=>{
      if (s!==server) return;
      const sessions=[...s.sessions].filter(item=>item.connected).length;
      if (!!sessions !== !!status.sessions) log(sessions?'本机 S7 会话已建立':'S7 会话已结束，仍在等待连接');
      state({state:'on',on:true,sessions,port:s.tcp.address()?.port || port,msg:sessions?'已建立 S7 通信':'等待 MicroWIN 连接'});
    };
    s.onConnection=s.onDisconnect=publish;
    try {
      const bind=()=>s.listen(host,port);
      if(cooperate) await network.coordinate(bind);
      else await bind();
      if (disposed) {s.close();return status;}
      server=s;
      s.tcp.once('close',()=>{
        if(server!==s) return;
        shutdown();
        state({state:'error',on:false,sessions:0,msg:'本机直连已停止，请检查网卡后重新开启。'});
      });
      publish();
      log('直连已开启，等待本机 MicroWIN 连接。');
    } catch(e) {
      s.close();
      const conflict=!cooperate && port===102 && ['EADDRINUSE','EACCES'].includes(e.code);
      const why=conflict ? await network.conflict() : {};
      const msg=why.reason || ('直连未开启。'+e.message);
      log(msg,'err');
      state({state:'error',on:false,msg,cooperate:!!why.cooperate});
    }
    return status;
  }
  function stop() {
    shutdown();
    return state({state:'off',on:false,sessions:0,msg:'直连已关闭'});
  }
  return {
    reply,
    status:()=>status,
    start:(host,cooperate=false)=>serial(()=>start(host,cooperate)),
    stop:()=>serial(stop),
    clear:()=>server?.clearBlocks(),
    dispose(){disposed=true;shutdown();},
    settled:()=>queue.catch(()=>{})
  };
}

function attach(win,options={}) {
  const {ipcMain,dialog}=require('electron');
  const wc=win.webContents;
  const link=createLink(wc,{...options,async confirm() {
    const result=await dialog.showMessageBox(win,{
      type:'warning',title:'协调本机通信端口',buttons:['取消','临时重启服务'],defaultId:0,cancelId:0,
      message:'临时重启西门子 S7DOS Help Service，供仿真器使用 TCP 102？',
      detail:'这会短暂中断本机的西门子通信。请先保存工程并关闭其他编程软件。操作只影响当前连接，不改变服务启动类型。'
    });
    return result.response===1;
  }});
  const handlers={
    's7-status':link.status,'s7-ifaces':network.interfaces,
    's7-start':host=>link.start(host),
    's7-coordinate':host=>link.start(host,true),
    's7-stop':link.stop,'s7-clear':link.clear,
    's7-copy':ip=>{
      if(!network.localAddresses().some(a=>a.ip===ip)) throw new Error('请重新选择本机 IP');
      require('electron').clipboard.writeText(ip);
    }
  };
  for(const [name,fn] of Object.entries(handlers)) ipcMain.handle(name,(e,...args)=>{
    if (e.sender!==wc || e.senderFrame!==wc.mainFrame) throw new Error('无效窗口');
    return fn(...args);
  });
  const onReply=(e,m)=>{if (e.sender===wc && e.senderFrame===wc.mainFrame) link.reply(m);};
  ipcMain.on('s7-reply',onReply);
  wc.on('render-process-gone',()=>link.dispose());
  wc.on('did-start-navigation',(_e,_url,inPage,main)=>{if (main && !inPage) link.stop();});
  wc.once('destroyed',()=>{
    link.dispose();
    ipcMain.removeListener('s7-reply',onReply);
    for(const name of Object.keys(handlers)) ipcMain.removeHandler(name);
  });
  return link;
}
module.exports={createLink,attach};
