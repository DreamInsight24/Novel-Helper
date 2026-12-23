// 新建人物：基础信息 → 一条 Markdown 设定；字段树（elements）不再参与新建。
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

run(`
  state.db = {schema: {characters: {elements: []}}, characters: {items: [], categories: []}};
  state.ui = {};
  touch = () => {};
  globalThis.def = {coll: 'characters', idPrefix: 'ch', singular: 'character'};
`);

// 1. 新记录不再带字段树，正文从空开始
run('globalThis.rec = newRecord(def);');
assert.equal(run('Array.isArray(rec.elements)'), false, '新记录不再生成字段树');
assert.equal(run('rec.content'), '', '正文初始为空，等基础信息填进来');
assert.equal(run('Array.isArray(rec.images) && rec.images.length === 0'), true, '新记录自带空的设定图图库');

// 2. 角色卡读成基础信息
run(`globalThis.card = {name: '林序', gender: '女', role: '潜入者', age: '22',
  birthday: '雨月廿一', personality: '谨慎', summary: '影子一样的人物',
  image: 'portrait.jpg', scene: 'scene.jpg'};`);
assert.equal(run('characterProfile(card).role'), '潜入者');
assert.equal(run('characterProfile(null).name'), '', '空卡片给出空基础信息');

// 3. 基础信息拼成 Markdown：基本信息列表 + 性格 + 简介，空的段落不出现
const markdown = run('characterMarkdown(characterProfile(card))');
assert.ok(markdown.includes('## records.profile_basic'), markdown);
assert.ok(markdown.includes('- records.profile_gender：女'), markdown);
assert.ok(markdown.includes('- records.profile_birthday：雨月廿一'), markdown);
assert.ok(markdown.includes('## records.profile_personality\n谨慎'), markdown);
assert.ok(markdown.includes('## records.profile_summary\n影子一样的人物'), markdown);
assert.equal(run('characterMarkdown(characterProfile({}))'), '', '什么都没填时不留空标题');

// 4. 基础信息 → 一条人物档案记录
run('globalThis.record = recordFromProfile(characterProfile(card), def);');
assert.equal(run('record.name'), '林序');
assert.equal(run('record.content.includes("## records.profile_basic")'), true);
assert.equal(run('record.elements'), undefined, '不再写结构化字段');
assert.equal(run('record.avatar'), undefined, '头像不再单独挂在记录上');
assert.equal(run("record.images.map(i => i.name + ':' + i.file).join('|')"),
  'records.profile_avatar:portrait.jpg|records.profile_scene:scene.jpg',
  '头像与设定图一起进入带名称的图库');
assert.equal(run('record.scene'), undefined, '不再写旧的单张 scene 字段');

// 5. 角色卡导入走的也是同一条路径（旧调用点仍可用）
run('globalThis.imported = recordFromCard(card, def);');
assert.equal(run('imported.name'), '林序');
assert.equal(run('imported.content'), run('record.content'));
assert.equal(run("imported.images.map(i => i.name + ':' + i.file).join('|')"),
  'records.profile_avatar:portrait.jpg|records.profile_scene:scene.jpg');

// 6. 旧记录的头像 / 单张 scene 迁入带名称的图库；重复读取保持幂等。
run('globalThis.legacy = {id: "x", avatar: "old-avatar.jpg", scene: "old-scene.jpg"};');
assert.equal(run("recordImageList(legacy).map(i => i.name + ':' + i.file).join('|')"),
  'records.profile_avatar:old-avatar.jpg|records.profile_scene:old-scene.jpg');
assert.equal(run('legacy.avatar'), undefined);
assert.equal(run('legacy.scene'), undefined);
assert.equal(run("recordImageList(legacy).length"), 2, '迁移只做一次');
run('legacy.images.push("old-scene.jpg"); legacy.images.push({name: "重复", file: "old-scene.jpg"});');
assert.equal(run("recordImageList(legacy).map(i => i.file).join('|')"), 'old-avatar.jpg|old-scene.jpg',
  '图库按文件去重，旧字符串项也能读取');

console.log('PASS: 新建人物只做基础信息初始化，正文由 Markdown 生成，头像与设定图进入带名称的图库');
