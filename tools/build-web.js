// 生成双击可打开的单文件离线工作台。网页不带 Electron 服务和下载协议。
'use strict';
const path=require('node:path');
const fs=require('node:fs');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const destination=path.resolve(process.argv[2] || path.join(root,'dist','S7-200-SMART-Offline.html'));
const read=name=>fs.readFileSync(path.join(root,name),'utf8').replace(/\r\n?/g,'\n');
if (destination===path.join(root,'index.html') || !/\.html?$/i.test(destination)) throw new Error('请选择单独的 HTML 输出文件');
const hashes=[];
const notice=['LICENSE','CREDITS.txt'].map(name=>read(name).trim()).join('\n\n').replaceAll('--','- -');
const page=read('index.html')
  .replace('<!doctype html>',()=>`<!doctype html>\n<!--\n${notice}\n-->`)
  .replace(/<link rel="stylesheet" href="([^"]+)">/g,(_,name)=>'<style>'+read(name)+'</style>')
  .replace(/<script src="([^"]+)"><\/script>/g,(_,name)=>{
    if(/\/(?:plc-s7-adapter|smart-sdb)\.js$/.test(name)) return '';
    const src=read(name).replace(/<\/script/gi,'<\\/script');
    hashes.push("'sha256-"+crypto.createHash('sha256').update(src).digest('base64')+"'");
    return '<script>'+src+'</script>';
  })
  .replace("script-src 'self';",()=> 'script-src '+hashes.join(' ')+';')
  .replace("style-src 'self' 'unsafe-inline';","style-src 'unsafe-inline';");
if(!hashes.length || /<script src=|<link rel="stylesheet"/.test(page)) throw new Error('单文件未生成完整，请检查 index.html');
fs.mkdirSync(path.dirname(destination),{recursive:true});
fs.writeFileSync(destination,page);
console.log('已生成离线工作台',destination);
