// 设定选项卡 / 设定目录 / 标题备注与 Markdown 跨块选择的接线回归。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({
  i18n: { t: key => key, apply() {} },
  window: { addEventListener() {} },
  document: { querySelector: () => null, getElementById: () => null }
});
for (const file of ['core', 'records']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/' + file + '.js'), 'utf8'), context);
}
const run = code => vm.runInContext(code, context);

// 1. 标题只取名称，身份备注不再拼接进标题；完整名称仍可用于选择器和无障碍名称。
run(`globalThis.taggedRec = {id:'ch_x', name:'张三', tag:'主角'};`);
assert.equal(run('recordBaseName(taggedRec)'), '张三');
assert.equal(run('recordTagText(taggedRec)'), '主角');
assert.equal(run('recordName(taggedRec)'), '张三（主角）');

// 2. 删除条目时关闭页签：当前页签落到相邻页签，全部关闭后为空。
run(`state.ui = {characters: {openTabs:['a','b','c'], sel:'b'}};`);
assert.equal(run("closeRecordTab('characters', 'b')"), true);
assert.equal(run("state.ui.characters.openTabs.join(',')"), 'a,c');
assert.equal(run("state.ui.characters.sel"), 'c');
assert.equal(run("closeRecordTab('characters', 'c')"), true);
assert.equal(run("state.ui.characters.sel"), 'a');
assert.equal(run("closeRecordTab('characters', 'not-there')"), false);
assert.equal(run("closeRecordTab('characters', 'a')"), true);
assert.equal(run("state.ui.characters.openTabs.length"), 0);
assert.equal(run("state.ui.characters.sel"), null);

// 非当前页签被删除时不改变当前页签。
run(`state.ui = {items: {openTabs:['x','y'], sel:'y'}};`);
assert.equal(run("closeRecordTab('items', 'x')"), true);
assert.equal(run("state.ui.items.openTabs.join(',')"), 'y');
assert.equal(run("state.ui.items.sel"), 'y');
assert.equal(run("closeRecordTab('items', 'gone')"), false);

// 3. 接线检查：选项卡 / 目录窗口、Markdown 多行选择、整屏图谱都还在。
const records = fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/records.js'), 'utf8');
const networks = fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/networks.js'), 'utf8');
const thoughtmap = fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/thoughtmap.js'), 'utf8');
const core = fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/core.js'), 'utf8');
assert.match(records, /openTabs/);
assert.match(records, /record-directory-button/);
assert.match(records, /records\.directory_title/);
assert.match(records, /record-tabbar/);
assert.match(records, /setBlockSelection/);
assert.match(records, /deleteSelectedBlocks/);
assert.match(records, /md-block-selected/);
assert.match(records, /root\.addEventListener\('copy'/);
assert.match(networks, /name: recordBaseName\(rec\)/);
assert.match(thoughtmap, /name: recordBaseName\(rec\)/);
assert.match(core, /state\.view === 'networks' \|\| state\.view === 'thoughtmap'/);

console.log('PASS: 设定页签关闭与标题备注、目录 / 多行选择接线、关系网与思维图谱使用基础名称');
