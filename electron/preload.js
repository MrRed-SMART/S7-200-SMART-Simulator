'use strict';
const {contextBridge, ipcRenderer} = require('electron');
const listen=(name,callback)=>ipcRenderer.on(name,(_event,data)=>callback(data));
contextBridge.exposeInMainWorld('smartSim',{s7:{
  ifaces:()=>ipcRenderer.invoke('s7-ifaces'),
  status:()=>ipcRenderer.invoke('s7-status'),
  start:host=>ipcRenderer.invoke('s7-start',host),
  coordinate:host=>ipcRenderer.invoke('s7-coordinate',host),
  stop:()=>ipcRenderer.invoke('s7-stop'),
  clear:()=>ipcRenderer.invoke('s7-clear'),
  copyIP:ip=>ipcRenderer.invoke('s7-copy',ip),
  onState:cb=>listen('s7-state',cb),
  onLog:cb=>listen('s7-log',cb),
  onCall:handler=>listen('s7-call',async m=>{
    try {
      const val=await handler(m.method,m.args);
      ipcRenderer.send('s7-reply',{id:m.id,ok:true,val});
    } catch(err) {
      ipcRenderer.send('s7-reply',{id:m.id,ok:false,err:String(err.message || err)});
    }
  })
}});
