// 程序块块头兼容：fe 9c 后的 5 字节随 MicroWIN 版本 / 工程变化，不能写死。node tools/mc-head-test.js
const assert = require('node:assert/strict');
const path = require('node:path');
global.window = global;
require(path.join(__dirname, '..', 'src', 'plc', 'smart-mc.js'));
const MC = XD.SMART.MC;
const hex = (s) => Uint8Array.from(s.match(/../g).map((x) => parseInt(x, 16)));
// 类型 08 程序块：36 字节块头（70 70 … 08 …，0x20 处代码长度）+ 代码段
function block(code) {
  const u = new Uint8Array(0x24 + code.length);
  u[0] = 0x70; u[1] = 0x70; u[5] = 0x08;
  new DataView(u.buffer).setUint32(0x20, code.length);
  u.set(code, 0x24);
  return u;
}
function test(name, run) { run(); console.log('PASS', name); }
const stl = (r) => r.blocks[0].ins.map((i) => i.op + ' ' + i.args.join(', ')).join(' / ');

test('已知块头 fe 9c 01 4a 82 98 13', () => {
  const r = MC.decodeBlock(block(hex('fe9c014a82981300006200ed')));
  assert.equal(stl(r), 'LD I0.0 / = Q0.0');
  assert.equal(r.head, 'fe 9c 01 4a 82 98 13');
});
test('用户反馈的块头 …98 76（激活块 _0B00001P 失败）现在能解析', () => {
  const r = MC.decodeBlock(block(hex('fe9c014a829876000030406200ed')));
  assert.equal(stl(r), 'LD I0.0 / AN I0.1 / = Q0.0');
  assert.equal(r.head, 'fe 9c 01 4a 82 98 76');
});
test('不是 fe 9c 开头：不拒收，整块记为未解析', () => {
  const r = MC.decodeBlock(block(hex('00006200ed000000')));
  assert.equal(r.blocks[0].ins.length, 0);
  assert.equal(r.skipped.length, 1);
  assert.match(r.skipped[0].msg, /fe 9c/);
});
test('不认识的指令且没有程序段长度表：前面的照常解析，后面记为未解析，不拒收', () => {
  const r = MC.decodeBlock(block(hex('fe9c014a829813000030406200feff11223344ed')));
  assert.equal(r.blocks[0].ins.filter((i) => !i.unknown).map((i) => i.op + ' ' + i.args.join(', ')).join(' / '), 'LD I0.0 / AN I0.1 / = Q0.0');
  assert.equal(r.skipped.length, 1);
  assert.match(r.awl, /LD\s+I0\.0/);
});
test('截断的块（长度不对）仍明确拒收，保护原程序', () => {
  const b = block(hex('fe9c014a82981300006200ed'));
  assert.throws(() => MC.decodeBlock(b.subarray(0, b.length - 4)), /长度/);
});
