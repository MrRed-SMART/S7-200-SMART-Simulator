// 本机通信。启动时不开放端口，不扫描网络。
'use strict';
const os = require('node:os');
const net = require('node:net');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const exec = promisify(execFile);
const options = {windowsHide:true,timeout:8500,maxBuffer:256*1024};
const service = 's7oiehsx64';
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));

function localAddresses() {
  const list=[];
  for (const [name, cards] of Object.entries(os.networkInterfaces())) {
    for (const card of cards || []) if (net.isIPv4(card.address) && card.address!=='0.0.0.0') {
      list.push({name,ip:card.address,loopback:!!card.internal});
    }
  }
  return list;
}
async function ps(script) {
  const cmd = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; $ErrorActionPreference="Stop"; ' + script;
  const {stdout} = await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],options);
  return JSON.parse(stdout.trim());
}
async function interfaces() {
  let cards = [];
  if (process.platform==='win32') {
    try {
      cards = await ps('ConvertTo-Json -Compress -InputObject @(Get-NetAdapter | Select-Object Name,InterfaceDescription)');
    } catch { /* 仍可按本机地址选择 */ }
  }
  return localAddresses().map(item => {
    const description = cards.find(c=>c.Name===item.name)?.InterfaceDescription || '';
    return {...item,description,recommended:/PLCSIM/i.test(description+' '+item.name)};
  }).sort((a,b) => Number(b.recommended)-Number(a.recommended) || Number(a.loopback)-Number(b.loopback));
}

// 只读检查。同机另一个仿真器、非西门子服务及已有工程连接均不做处理。
async function conflict() {
  if (process.platform!=='win32') return {reason:'TCP 102 已被占用，请检查本机其他仿真程序。'};
  try {
    const info = await ps(`
      $svc=Get-CimInstance Win32_Service -Filter "Name='s7oiehsx64'"
      $listeners=@(Get-NetTCPConnection -LocalPort 102 -State Listen -ErrorAction SilentlyContinue)
      $other=@($listeners | Where-Object { $_.OwningProcess -ne $svc.ProcessId })
      $active=@(Get-NetTCPConnection -State Established -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -eq 102 -or $_.RemotePort -eq 102 })
      $mw=@(Get-Process -Name MWSmart,MWSmartV3 -ErrorAction SilentlyContinue)
      $who=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
      [pscustomobject]@{siemens=($svc.State -eq "Running" -and $listeners.Count -gt 0 -and $other.Count -eq 0);busy=($active.Count -gt 0 -or $mw.Count -gt 0);admin=$who.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)} | ConvertTo-Json -Compress`);
    if (info.siemens) {
      if (info.busy) return {reason:'检测到正在运行的编程软件或 S7 会话。保存工作、结束其他连接并关闭 MicroWIN 后再试。'};
      if (!info.admin) return {reason:'S7DOS 正在使用 TCP 102。保存工作并关闭其他编程软件，右键以管理员身份运行本仿真器，再点「开启直连」。'};
      return {cooperate:true,reason:'S7DOS 正在使用 TCP 102。可点「协调端口」查看解决方式，确认后才会重启该服务。'};
    }
  } catch { /* 无法确认端口归属时保持原状 */ }
  return {reason:'TCP 102 未能打开。若其他仿真器正在使用此地址，请先断开其直连，再试一次。'};
}
async function waitForService(state) {
  for (let i=0; i<30; i++) {
    const {stdout}=await exec('sc.exe',['query',service],options);
    if (stdout.includes(state)) return;
    await delay(300);
  }
  throw new Error('等待 S7DOS 服务超时。');
}
// 仅在用户于本机桌面版再次确认后调用。无论端口绑定是否成功都恢复通信服务。
async function coordinate(bind) {
  if (!(await conflict()).cooperate) throw new Error('端口状态有变化，请重新检查直连。');
  try {
    await exec('sc.exe',['stop',service],options);
    await waitForService('STOPPED');
    await bind();
  } finally {
    let restored=false;
    for (let attempt=0;attempt<3 && !restored;attempt++) {
      try { await exec('sc.exe',['start',service],options); } catch { /* 可能已恢复 */ }
      try { await waitForService('RUNNING'); restored=true; } catch { /* 有限次数重试 */ }
    }
    if (!restored) throw new Error('未能确认 S7DOS 已恢复。请在 Windows 服务中检查 S7DOS Help Service 的运行状态。');
  }
}
module.exports={interfaces,localAddresses,conflict,coordinate};
