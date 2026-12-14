const assert = require('node:assert/strict');
global.window = global;
for (const id of ['smart-hw','smart-stl','smart-cpu','plc-s7-adapter']) require('../src/plc/'+id+'.js');
const S = XD.SMART;
function test(name,run) { run(); console.log('PASS',name); }
function start(ops) {
  const c = new S.CPU();
  c.load(S.parseAWL('ORGANIZATION_BLOCK MAIN:OB1\nBEGIN\nNetwork 1\n'+ops+'\nEND_ORGANIZATION_BLOCK'));
  assert.equal(c.run().ok,true);
  return c;
}
test('模拟量监控使用一致的输入映像，避免新旧字节按位或',()=>{
  const c=start('LD SM0.0\nMOVW AIW16, VW0'), ad=S.s7Adapter(()=>c);
  c.setAI('AIW16',0x0102);c.tick(1);
  c.setAI('AIW16',0x0201);assert.deepEqual([...ad.read('AI',16,2)],[1,2]);
  c.tick(1);assert.deepEqual([...ad.read('AI',16,2)],[2,1]);
});
test('只读 SM 写入受保护，包括跨边界写入和单个位写入',()=>{
  const c=start('LD SM0.0\n= M0.0'),ad=S.s7Adapter(()=>c);c.tick(1);
  for(const addr of [0,29,480,515,1000,1699]) {
    assert.throws(()=>ad.writeBit('SM',addr,5,1),/只读/);
    assert.throws(()=>ad.write('SM',addr,Uint8Array.of(255)),/只读/);
  }
  assert.throws(()=>ad.write('SM',479,Uint8Array.of(123,234)),/只读/);
  assert.equal(c.mem.SM[479],0);
  ad.writeBit('SM',30,1,1);
  assert.equal(c.peek('SM30.1'),1);
});
test('连接输入在下次扫描统一采样，保留挂起的其他位',()=>{
  const c=start('LD I0.0\n= Q0.0'),ad=S.s7Adapter(()=>c);
  c.tick(1);
  c.setInput('I0.1',1);
  ad.writeBit('I',0,0,1);
  ad.write('AI',16,Uint8Array.of(0x23,0x45));
  assert.equal(ad.read('I',0,1)[0],0);assert.equal(c.peek('AIW16'),0);
  c.tick(1);
  assert.equal(ad.read('I',0,1)[0],3);assert.equal(c.getOutput('Q0.0'),1);
  assert.equal(c.peek('AIW16'),0x2345);c.tick(1);assert.equal(c.peek('AIW16'),0x2345);
});
test('计时器和计数器读写的字节顺序与边界',()=>{
  const c=start('LD I0.0\n= Q0.0'),ad=S.s7Adapter(()=>c);
  for(const area of ['T','C']){
    ad.write(area,508,Uint8Array.of(0x12,0x34,0xfe,0xdc));
    assert.deepEqual([...ad.read(area,509,3)],[0x34,0xfe,0xdc]);
    assert.equal(c.peek(area+'255').cur,-292);
    assert.throws(()=>ad.write(area,509,Uint8Array.of(0,0)));
    assert.throws(()=>ad.write(area,508,Uint8Array.of(0)));
  }
});
test('拒绝越界和非法长度，保留区域内容',()=>{
  const c=start('LD I0.0\n= Q0.0'),ad=S.s7Adapter(()=>c);
  for(const [area,n] of [['T',512],['C',512],['AI',112],['I',32],['V',c.mem.V.length],['SM',2048]]) {
    for(const off of [-1,1.5,NaN,n-1,n]) {
      assert.throws(()=>ad.read(area,off,2));
      assert.throws(()=>ad.write(area,off,Uint8Array.of(1,2)));
    }
    for(const len of [-1,0,2.5,Infinity]) assert.throws(()=>ad.read(area,0,len));
  }
  for(const bit of [-1,8,2.5]) assert.throws(()=>ad.writeBit('M',0,bit,1));
  assert.throws(()=>ad.read('constructor',0,1));
  assert.equal(c.peek('MB0'),0);
});
