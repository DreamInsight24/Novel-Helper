// 正文编辑器：Markdown 块解析 / 序列化 / 行内渲染 / 回车转换。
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
const parse = text => JSON.parse(run(`JSON.stringify(parseMdBlocks(${JSON.stringify(text)}))`));
const text = blocks => run(`mdBlocksToText(${JSON.stringify(blocks)})`);

// 1. 解析：标题 / 列表 / 引用 / 分隔线 / 段落
const blocks = parse('## 身份\n\n- 潜入者\n- 前朝密探\n\n> 影子一样\n\n---\n\n正文一段。');
assert.deepEqual(blocks.map(block => block.type), ['h2', 'li', 'li', 'quote', 'hr', 'p']);
assert.equal(blocks[0].text, '身份');
assert.equal(blocks[4].text, '');

// 2. 空文本也留一个可编辑块
assert.deepEqual(parse('').map(block => block.type), ['p']);

// 3. 序列化：相邻列表项挤在一起，其余块之间空一行
assert.equal(text([
  {type: 'h2', text: '身份'},
  {type: 'li', text: '一'},
  {type: 'li', text: '二'},
  {type: 'quote', text: '引用'},
  {type: 'hr', text: ''},
  {type: 'p', text: '正文'}
]), '## 身份\n\n- 一\n- 二\n\n> 引用\n\n---\n\n正文');

// 4. 来回转换不丢结构
const source = '# 标题\n\n- 一\n- 二\n\n> 引用\n\n正文';
assert.equal(text(parse(source)), source);

// 5. 行内渲染：加粗 / 斜体 / 代码，并转义 HTML
assert.equal(run('mdInline("**重点**")'), '<strong>重点</strong>');
assert.equal(run('mdInline("*斜*")'), '<em>斜</em>');
assert.equal(run('mdInline("`code`")'), '<code>code</code>');
assert.equal(run('mdInline("<b>坏</b>")'), '&lt;b&gt;坏&lt;/b&gt;');

// 6. 回车转换：整行识别与「加空格」即时转换
assert.deepEqual(JSON.parse(run('JSON.stringify(mdLineType("## 标题"))')), {type: 'h2', text: '标题'});
assert.deepEqual(JSON.parse(run('JSON.stringify(mdLineType("- 一条"))')), {type: 'li', text: '一条'});
assert.deepEqual(JSON.parse(run('JSON.stringify(mdLineType("> 引用"))')), {type: 'quote', text: '引用'});
assert.deepEqual(JSON.parse(run('JSON.stringify(mdLineType("---"))')), {type: 'hr', text: ''});
assert.equal(run('mdLineType("普通一行")'), null);
assert.equal(run('mdPrefixType("## ")'), 'h2');
assert.equal(run('mdPrefixType("- ")'), 'li');
assert.equal(run('mdPrefixType("> ")'), 'quote');
assert.equal(run('mdPrefixType("## 标题")'), '', '带内容时不提前转换，等回车再转');

// 7. 空行退格的计划：只删行、不改上一行的块类型（回归：列表项退格后变正文）
const plan = (types, index) => JSON.parse(run(`JSON.stringify(mdBackspacePlan(${JSON.stringify(types)}, ${index}))`));
assert.deepEqual(plan(['li', 'li'], 1), { remove: [1], focus: 0 }, '列表项后的空行只删空行，上一行仍是列表项');
assert.deepEqual(plan(['p', 'p'], 1), { remove: [1], focus: 0 }, '段落同理');
assert.deepEqual(plan(['h2', 'p'], 1), { remove: [1], focus: 0 }, '标题后同理，标题级别不动');
assert.deepEqual(plan(['p', 'hr', 'p'], 2), { remove: [1, 2], focus: 0 }, '分隔线下的空行连分隔线一起收，光标落回上一段');
assert.deepEqual(plan(['hr', 'p'], 1), { remove: [0, 1], focus: -1 }, '前面只剩分隔线时没有可落的文字');
assert.equal(plan(['p'], 0), null, '第一行没有可退的地方');
assert.equal(plan([], 0), null, '没有块时不处理');
assert.equal(plan(['p', 'p'], 5), null, '下标越界不处理');

// 8. 接线：退格走计划、不再把上一行改成正文
const records = fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/records.js'), 'utf8');
assert.doesNotMatch(records, /applyType\(previous, 'p'/, '空行退格不再把上一行转成正文');
assert.match(records, /mdBackspacePlan\(nodes\.map/, '空行退格按 mdBackspacePlan 的计划删行');
assert.match(records, /plan\.remove\.forEach\(index => nodes\[index\]\.remove\(\)\)/, '只删计划里的行');

// 9. 行内命令作用在哪一段：手上的选区优先，选区被右键菜单弄没了才用记下的那一段
const span = (live, marked, length) => JSON.parse(run(
  `JSON.stringify(mdInlineSpan(${JSON.stringify(live)}, ${JSON.stringify(marked)}, ${length}))`));
assert.deepEqual(span({ start: 1, end: 4 }, null, 6), { start: 1, end: 4 }, '有选中就用选中的那段');
assert.deepEqual(span({ start: 1, end: 4 }, { start: 0, end: 6 }, 6), { start: 1, end: 4 }, '活的选区优先于菜单记下的');
assert.deepEqual(span({ start: 3, end: 3 }, { start: 1, end: 4 }, 6), { start: 1, end: 4 },
  '选区被菜单弄成折叠时，回到菜单打开前记下的那一段');
assert.deepEqual(span(null, { start: 1, end: 4 }, 6), { start: 1, end: 4 }, '选区整个丢了也用记下的那一段');
assert.deepEqual(span({ start: 3, end: 3 }, null, 6), { start: 3, end: 3 }, '没有记录时按折叠的光标插入');
assert.deepEqual(span(null, null, 6), { start: 6, end: 6 }, '什么都不知道就落在末尾');
assert.deepEqual(span({ start: 3, end: 3 }, { start: 1, end: 9 }, 6), { start: 3, end: 3 }, '越界的记录不采用');
assert.deepEqual(span({ start: 4, end: 2 }, null, 6), { start: 6, end: 6 }, '起点在终点之后的选区不采用');

// 10. 接线：右键时先记选区，行内命令按 mdInlineSpan 决定位置
assert.match(records, /rememberSelection\(el\);\s*formatMenu\(el, event\)/, '右键菜单打开前记下选区');
assert.match(records, /mdInlineSpan\(live, marked, text\.length\)/, '行内命令用 mdInlineSpan 选段落');
assert.match(records, /el\.focus\(\);\s*const node = el\.firstChild \|\| el;/, 'caretAt 先聚焦再建 range');

console.log('PASS: Markdown 块解析、序列化、行内渲染、回车转换、空行退格与行内选区都符合预期');
