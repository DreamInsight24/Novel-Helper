// Record media without a browser: setting images in a gallery tab between
// Content and Networks, names, avatar/scene migration and image removal.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Element {
  constructor(tag) {
    this.tag = tag; this.children = []; this.attrs = { class: '' }; this.dataset = {}; this.events = {};
  }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key]; }
  addEventListener(key, fn) { (this.events[key] = this.events[key] || []).push(fn); }
  appendChild(node) { this.children.push(node); return node; }
  append(...nodes) { this.children.push(...nodes); }
  remove() {}
  focus() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
  closest() { return null; }
  querySelectorAll() { return []; }
}

const context = vm.createContext({
  i18n: { t: (key, params) => key + (params ? JSON.stringify(params) : ''), apply() {} },
  window: { innerWidth: 1280, innerHeight: 800, addEventListener() {} },
  document: {
    body: new Element('body'), createElement: tag => new Element(tag),
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {}
  },
  setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame() {},
  Math, Date, JSON, Object, Array, Map, Set, Number, String, Boolean
});
for (const file of ['core', 'records']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/' + file + '.js'), 'utf8'), context);
}
const run = code => vm.runInContext(code, context);

run(`
  h = (tag, props, ...children) => {
    const node = {
      tag, props: props || {}, value: props?.value || '', hidden: !!props?.hidden,
      disabled: !!props?.disabled, textContent: props?.text || '', dataset: props?.dataset || {},
      style: {}, events: {}, isConnected: true,
      children: children.flat(Infinity).filter(c => c != null && c !== false),
      classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
      appendChild(child){ this.children.push(child); return child; },
      append(...nodes){ this.children.push(...nodes); }, remove(){}, focus(){}, select(){},
      addEventListener(key, fn){ (this.events[key] = this.events[key] || []).push(fn); },
      setAttribute(){}, getAttribute(){ return null; },
      getBoundingClientRect(){ return { left: 0, top: 0, width: 80, height: 28 }; },
      querySelectorAll(){ return []; }, querySelector(){ return null; }
    };
    return node;
  };
  clear = node => { node.children = []; };
  touch = coll => { (globalThis.touched = globalThis.touched || []).push(coll); };
  toast = (text, kind, options) => { (globalThis.toasts = globalThis.toasts || []).push({ text, kind, options }); };
  api = async () => ({ name: 'uploaded.jpg' });
  state.db = { characters: { items: [] }, items: { items: [] } };
  state.ui = {};
  globalThis.all = (root, predicate = () => true) => [root, ...(root.children || [])
    .filter(child => child && typeof child === 'object')
    .flatMap(child => all(child, predicate))].filter(predicate);
  globalThis.byClass = (root, cls) => all(root, node =>
    String(node.props?.class ?? node.attrs?.class ?? '').split(/\\s+/).includes(cls));
`);
run(`
  globalThis.charDef = { coll: 'characters', idPrefix: 'ch', singular: 'character', hasCategory: true };
  globalThis.rec = { id: 'ch_1', name: '柳如烟', avatar: 'portrait.jpg', scene: 'scene.jpg',
    content: '', images: [] };
  state.ui.recordTabs = { 'characters:ch_1': 'gallery' };
  globalThis.card = recordEditor(charDef, rec, () => {}, () => {});
`);

// Tab order: 内容 → 设定图 → 关系网 → 更多.
const tabs = run(`all(card, n => n.tag === 'button' && n.props.role === 'tab').map(n => n.props.text).join('|')`);
assert.equal(tabs, 'records.tab_content|records.tab_gallery|records.tab_relations|records.tab_more');

// Avatar and legacy scene images are both in the gallery, not the header.
assert.equal(run("byClass(card, 'record-detail-head')[0].children.some(n => n.tag === 'img')"), false);
assert.equal(run("byClass(card, 'record-avatar').length"), 0);
assert.equal(run("byClass(card, 'record-gallery-head').length"), 1);
assert.equal(run("byClass(card, 'record-gallery')[0] !== undefined"), true);

// Legacy avatar / scene become named gallery entries; the files are displayed.
assert.equal(run('rec.scene'), undefined);
assert.equal(run('rec.avatar'), undefined);
assert.equal(run("rec.images.map(i => i.name + ':' + i.file).join('|')"),
  'records.profile_avatar:portrait.jpg|records.profile_scene:scene.jpg');
assert.equal(run("byClass(card, 'record-gallery-item').length"), 2);
assert.equal(run("all(card, n => n.tag === 'img').some(n => n.props.src === '/api/media/portrait.jpg')"), true);
assert.equal(run("all(card, n => n.tag === 'img').some(n => n.props.src === '/api/media/scene.jpg')"), true);
assert.equal(run("byClass(card, 'record-gallery-name').map(n => n.props.value).join('|')"),
  'records.profile_avatar|records.profile_scene');

// Names are editable and survive the next redraw.
run("byClass(card, 'record-gallery-name')[0].props.oninput({ target: { value: '头像' } })");
assert.equal(run('rec.images[0].name'), '头像');
assert.equal(run("rec.images[0].file"), 'portrait.jpg');
run("byClass(card, 'record-gallery-name')[1].props.oninput({ target: { value: '场景参考' } })");
assert.equal(run('rec.images[1].name'), '场景参考');

// Removing the avatar image updates the record and redraws the gallery.
run("byClass(card, 'record-gallery-remove')[0].props.onclick()");
assert.equal(run("rec.images.length"), 1);
assert.equal(run("rec.images[0].file"), 'scene.jpg');
assert.equal(run("byClass(card, 'record-gallery-item').length"), 1);
assert.equal(run("rec.images[0].name"), '场景参考');
assert.equal(run("touched.includes('characters')"), true);
assert.equal(run("toasts[toasts.length - 1].text"), 'records.gallery_removed');

// Removing the last image redraws the empty state.
run("byClass(card, 'record-gallery-remove')[0].props.onclick()");
assert.equal(run("rec.images.length"), 0);
assert.equal(run("byClass(card, 'record-gallery-empty').length"), 1);

// Non-character settings get the same gallery but no character avatar.
run(`
  globalThis.itemDef = { coll: 'items', idPrefix: 'it', singular: 'item', hasCategory: true };
  globalThis.itemRec = { id: 'it_1', name: '短剑', content: '', images: [{ name: '剑身', file: 'blade.jpg' }] };
  state.ui.recordTabs = { 'items:it_1': 'gallery' };
  globalThis.itemCard = recordEditor(itemDef, itemRec, () => {}, () => {});
`);
assert.equal(run("byClass(itemCard, 'record-avatar').length"), 0);
assert.equal(run("byClass(itemCard, 'record-gallery-item').length"), 1);
assert.equal(run("all(itemCard, n => n.tag === 'img' && n.props.src === '/api/media/blade.jpg').length"), 1);
assert.equal(run("byClass(itemCard, 'record-gallery-name')[0].props.value"), '剑身');

// The gallery helper normalises old strings, drops empty items and de-duplicates files.
run(`globalThis.dup = { images: ['a.jpg', {name: 'A', file: 'a.jpg'}, {name: '', file: 'b.jpg'}, {name: 'bad'}, '', 3] };`);
assert.equal(run("recordImageList(dup).map(i => i.name + ':' + i.file).join('|')"), ':a.jpg|:b.jpg');

// 标题不显示完整括号备注；完整名称只留在无障碍标签里。
run(`globalThis.tagged = recordStripButton({id:'ch_tag', name:'张三', tag:'主角'}, false, () => {}, {});`);
assert.equal(run("tagged.children[0].props.text"), '张三', '条目标题不显示身份括号');
assert.equal(run("tagged.props['aria-label']"), '张三（主角）', '无障碍标签保留完整名称');

console.log('PASS: 头像进入设定图图库并可命名，旧 avatar / scene 自动迁移，移除可保存，标题不展示身份括号');
