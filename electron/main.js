'use strict';
const {app,BrowserWindow,Menu,screen,dialog}=require('electron');
const path=require('node:path');
const {attach}=require('./link.js');
const root=path.resolve(__dirname,'..');
const selfCheck=app.commandLine.hasSwitch('self-check');
// 与其他 Electron 工具分开保存本机窗口状态和单实例锁。
const profile=path.join(app.getPath('appData'),selfCheck?'Smart200-Check':'Smart200-Standalone');
require('node:fs').mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);
let main;
function create() {
  Menu.setApplicationMenu(null);
  const area=screen.getPrimaryDisplay().workAreaSize;
  const win=main=new BrowserWindow({
    width:Math.min(1460,area.width),height:Math.min(930,area.height),
    minWidth:740,minHeight:540,show:false,backgroundColor:'#101c2c',
    icon:path.join(root,'assets','smart.ico'),
    webPreferences:{
      preload:path.join(__dirname,'preload.js'),sandbox:true,contextIsolation:true,
      nodeIntegration:false,backgroundThrottling:false,devTools:!app.isPackaged
    }
  });
  const wc=win.webContents;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',e=>e.preventDefault());
  wc.on('will-attach-webview',e=>e.preventDefault());
  wc.session.setPermissionRequestHandler((_wc,_perm,cb)=>cb(false));
  wc.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_d,cb)=>cb({cancel:true}));
  const link=attach(win);
  let closing=false;
  win.on('close',async e=>{
    if (closing) return;
    const status=link.status();
    if (!status.on && status.state!=='busy') return;
    e.preventDefault();
    if(status.state==='busy') {
      await dialog.showMessageBox(win,{type:'info',message:'正在配置本机直连，请等操作结束后再关闭。'});
      return;
    }
    const r=await dialog.showMessageBox(win,{type:'question',buttons:['取消','断开并退出'],cancelId:0,defaultId:0,
      title:'关闭仿真器',message:'直连仍在开启。退出会断开 MicroWIN 并结束本次仿真。'});
    if (r.response!==1 || win.isDestroyed()) return;
    closing=true;
    await link.stop();
    win.close();
  });
  if (!selfCheck) win.once('ready-to-show',()=>win.show());
  win.loadFile(path.join(root,'index.html')).then(async()=>{
    if(!selfCheck) return;
    // 仅验证启动、首扫、连接教程和默认关闭状态。无需网卡或外部编程软件。
    const ready=await wc.executeJavaScript(`(() => {
      const a=window.XD.app,u=a.plcUI;
      if(!u.link.api || u.cpu.mode!=='STOP' || a.page!=='plc:status' || !u.sampleOn) return false;
      a.singleScan();
      return u.cpu.scanCount===1 && !a.engine.running && !!document.querySelector('#btnGuide')
        && !!document.querySelector('#linkMenu') && !u.cpu.errors.length;
    })()`);
    app.exit(ready && !link.status().on ? 0 : 1);
  }).catch(error=>{
    if(selfCheck) {console.error(error);app.exit(2);return;}
    dialog.showErrorBox('启动失败','工作台未能载入。请完整解压 Windows 版后重试。');
    app.quit();
  });
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setAppUserModelId('local.smart200.simulator.desktop');
  app.on('second-instance',()=>{if(main && !main.isDestroyed()){if(main.isMinimized()) main.restore();main.show();main.focus();}});
  if(selfCheck) setTimeout(()=>app.exit(3),20000);
  app.whenReady().then(create);
  app.on('window-all-closed',()=>app.quit());
}
