// 给 Windows 免安装目录中的仿真器添加应用图标和版本号，保持 Electron 原始安装目录不变。
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const R=require('resedit');
const {productName,version}=require('../package.json');
module.exports=async ({appOutDir,electronPlatformName})=>{
  if(electronPlatformName!=='win32') return;
  const file=path.join(appOutDir,productName+'.exe');
  const exe=R.NtExecutable.from(fs.readFileSync(file),{ignoreCert:true});
  const res=R.NtExecutableResource.from(exe);
  const ico=R.Data.IconFile.from(fs.readFileSync(path.join(__dirname,'../assets/smart.ico')));
  const icon=res.entries.find(e=>e.type===14);
  R.Resource.IconGroupEntry.replaceIconsForResource(res.entries,icon?.id || 1,icon?.lang || 1033,ico.icons.map(i=>i.data));
  const [major,minor,patch]=version.split('.').map(Number);
  for (const vi of R.Resource.VersionInfo.fromEntries(res.entries)) {
    for (const locale of vi.getAllLanguagesForStringValues()) {
      vi.setFileVersion(major,minor,patch,0,locale.lang);
      vi.setProductVersion(major,minor,patch,0,locale.lang);
      vi.setStringValues(locale,{ProductName:productName,FileDescription:productName+' · 独立桌面版',
        InternalName:'smart200-simulator',OriginalFilename:productName+'.exe',CompanyName:''});
    }
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(exe);
  fs.writeFileSync(file,Buffer.from(exe.generate()));
};
