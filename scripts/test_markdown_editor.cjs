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

console.log('PASS: Markdown 块解析、序列化、行内渲染与回车转换都符合预期');
