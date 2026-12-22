// Thought-map behavior without a browser: named maps, detailed cards, links and its own page.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class SvgElement {
  constructor(tag) {
    this.tag = tag; this.children = []; this.attrs = { class: '' }; this.dataset = {}; this.events = {}; this.style = {};
    this.classList = {
      toggle: (key, on) => {
        const parts = new Set(String(this.attrs.class || '').split(' ').filter(Boolean));
        if (on === undefined ? !parts.has(key) : on) parts.add(key); else parts.delete(key);
        this.attrs.class = Array.from(parts).join(' ');
      },
      add: key => this.classList.toggle(key, true),
      remove: key => this.classList.toggle(key, false),
      contains: key => String(this.attrs.class || '').split(' ').includes(key)
    };
  }
  setAttribute(key, value) {
    this.attrs[key] = String(value);
    if (key.startsWith('data-')) this.dataset[key.slice(5)] = String(value);
  }
  getAttribute(key) { return this.attrs[key]; }
  addEventListener(key, fn) { (this.events[key] = this.events[key] || []).push(fn); }
  appendChild(node) { this.children.push(node); return node; }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
  remove() {}
  focus() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 1000, height: 620 }; }
  createSVGPoint() { return { x: 0, y: 0, matrixTransform(m) { return { x: this.x * m.a + m.e, y: this.y * m.d + m.f }; } }; }
  getScreenCTM() { return { inverse: () => ({ a: 1, d: 1, e: 0, f: 0 }) }; }
  hasPointerCapture() { return false; }
  setPointerCapture() {}
  releasePointerCapture() {}
  closest(selector) {
    const cls = selector.slice(1);
    return String(this.attrs.class || '').split(' ').includes(cls) ? this : null;
  }
  querySelectorAll(selector) {
    const wanted = selector.split('.').filter(Boolean);
    const found = [];
    const walk = node => {
      for (const child of node.children || []) {
        if (!child || typeof child !== 'object') continue;
        const classes = String(child.attrs?.class || child.props?.class || '').split(' ');
        if (wanted.every(cls => classes.includes(cls))) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
}

const context = vm.createContext({
  i18n: { t: (key, params) => key + (params ? JSON.stringify(params) : '') },
  window: { innerWidth: 1280, innerHeight: 800, addEventListener() {} },
  document: {
    body: new SvgElement('body'),
    createElementNS: (ns, tag) => new SvgElement(tag),
    createTextNode: text => ({ textContent: String(text), children: [] }),
    getElementById: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {}
  },
  setTimeout: () => 0,
  clearTimeout() {},
  requestAnimationFrame() {},
  Math, Date, JSON, Object, Array, Map, Set, Number, String, Boolean
});
for (const file of ['core', 'records', 'networks', 'thoughtmap']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/' + file + '.js'), 'utf8'), context);
}
const run = code => vm.runInContext(code, context);

run(`
  h = (tag, props, ...children) => ({
    tag, props: props || {}, value: props?.value || '', disabled: !!props?.disabled, isConnected: true,
    textContent: '', dataset: props?.dataset || {}, style: {},
    children: children.flat(Infinity).filter(c => c != null && c !== false),
    classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
    appendChild(child){ this.children.push(child); return child; },
    append(...nodes){ this.children.push(...nodes); }, remove(){}, focus(){}, select(){},
    addEventListener(){}, setAttribute(){}, getAttribute(){ return null; },
    getBoundingClientRect(){ return { left: 10, top: 10, width: 80, height: 28 }; },
    querySelectorAll(){ return []; }, querySelector(){ return null; }
  });
  clear = node => { node.children = []; };
  touch = coll => { (globalThis.touched = globalThis.touched || []).push(coll); };
  flushPendingSaves = async () => {};
  status = () => {}; saveNow = async () => {};
  toast = (text, kind) => { (globalThis.toasts = globalThis.toasts || []).push({ text, kind }); };
  contextMenu = (items) => { globalThis.lastMenu = items; };
  confirmDialog = (title, text, yes) => { globalThis.lastConfirm = { title, text }; yes(); };
  askDialog = (title, label, value, submit) => { globalThis.lastAsk = { title, label, value, submit }; };
  modal = (title, body, foot) => { globalThis.lastModal = { title, body, foot }; return { close(){}, dlg: { classList: { add(){} } } }; };
  renderMain = () => {};
  go = view => { globalThis.went = view; };
  state.activeNovelId = 'nv_a';
  state.db = {
    sections: { items: [], builtins: {} }, characters: { items: [] }, factions: { items: [] },
    items: { items: [] }, other: { items: [] }, worldmap: { regions: {} },
    networks: { version: 1, active: '', relations_migrated: true, graphs: [] },
    thoughtmap: { version: 1, active: '', graphs: [] }
  };
  state.ui = {};
  globalThis.all = (root, predicate = () => true) => [root, ...(root.children || [])
    .filter(child => child && typeof child === 'object')
    .flatMap(child => all(child, predicate))].filter(predicate);
  globalThis.byClass = (root, cls) => all(root, node =>
    String(node.props?.class ?? node.attrs?.class ?? '').split(/\\s+/).includes(cls));
  globalThis.textOf = node => {
    if (node == null) return '';
    if (typeof node === 'string') return node;
    let out = String(node.props?.text ?? '') + String(node.textContent ?? '');
    (node.children || []).forEach(child => { out += textOf(child); });
    return out;
  };
  globalThis.click = node => (node.events?.click || []).forEach(fn => fn({ stopPropagation(){}, preventDefault(){}, currentTarget: node }));
  globalThis.fire = (node, type, event) => (node.events?.[type] || []).forEach(fn => fn(event));
  globalThis.cards = root => all(root, n => n.tag === 'g' && String(n.attrs.class || '').split(' ').includes('thought-node'));
  globalThis.links = root => all(root, n => n.tag === 'g' && String(n.attrs.class || '').split(' ').includes('thought-edge'));
`);

// ── 1. 数据：多变图谱与详细节点 ────────────────────────────
run(`
  globalThis.g1 = thoughtCreateGraph({ name: '主线' });
  globalThis.g2 = thoughtCreateGraph({ name: '伏笔' });
  globalThis.n1 = thoughtAddNode(g1, { kind: 'constraint', title: '第三幕前失去药堂', detail: '详细说明一' });
  globalThis.n2 = thoughtAddNode(g1, { kind: 'hint', title: '药方少一味', detail: '详细说明二' });
  globalThis.n3 = thoughtAddNode(g2, { kind: 'note', title: '结尾呼应', detail: '' });
  thoughtSaveEdge(g1, { from: n1.id, to: n2.id, type: '提示' });
  state.db.thoughtmap.active = g1.id;
`);
assert.equal(run('thoughtStore().graphs.length'), 2, '一个作品可以有多张命名思维图谱');
assert.equal(run('g1.nodes.length'), 2);
assert.equal(run("g1.nodes.map(n => n.kind).join(',')"), 'constraint,hint');
assert.equal(run("g1.nodes[0].detail"), '详细说明一');
assert.equal(run("g1.edges.length"), 1);
assert.equal(run('thoughtStore().active'), run('g1.id'));
assert.equal(run("Object.keys(g1.nodes[0]).includes('collection') || Object.keys(g1.nodes[0]).includes('recordId')"), false,
  '思维图谱节点不引用设定条目');
assert.equal(run("thoughtStore().graphs.every(g => g.id !== state.db.networks.graphs.find(x => x.id === g.id))"), true,
  '与关系网使用不同的数据集合');
assert.notEqual(run('thoughtFindEdge(g1, n1.id, n2.id, "提示", true)'), null);
assert.equal(run('thoughtFindEdge(g2, n1.id, n2.id, "提示", true)'), null, '连线只在同一张图谱里判重');
run('globalThis.copied = thoughtDuplicateGraph(g1.id);');
assert.notEqual(run('copied.id'), run('g1.id'));
assert.equal(run('copied.nodes.length'), 2);
assert.equal(run('copied.edges.length'), 1);
assert.equal(run('copied.nodes.some(n => n.id === n1.id || n.id === n2.id)'), false, '复制出来的节点换新 id');
run('thoughtDeleteGraph(copied.id); thoughtStore().active = g1.id;');
run('globalThis.removed = thoughtRemoveNode(g1, n2.id);');
assert.equal(run('removed'), 1, '删除节点连带删掉它的连线');
assert.equal(run('g1.nodes.length'), 1);
assert.equal(run('g1.edges.length'), 0);
console.log('PASS: 多变思维图谱、约束/提示/补充节点、复制与删除');

// ── 2. 画布：详细卡片 / 选择 / 拖动 ────────────────────────
run(`
  g1 = thoughtGraph(g1.id);
  if (g1.nodes.length) thoughtRemoveNode(g1, g1.nodes[0].id);
  globalThis.c1 = thoughtAddNode(g1, { kind: 'constraint', title: '第三幕前失去药堂', detail: '这是一条很长的详细说明，\\n包含换行与更多背景。' });
  globalThis.c2 = thoughtAddNode(g1, { kind: 'hint', title: '药方少一味', detail: '提示内容' });
  thoughtSaveEdge(g1, { from: c1.id, to: c2.id, type: '制约' });
  globalThis.changes = 0;
  globalThis.canvas = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
`);
assert.equal(run('cards(canvas).length'), 2, '两张卡片都画出来了');
assert.equal(run('links(canvas).length'), 1, '连线画出来了');
assert.equal(run("cards(canvas).some(n => String(n.attrs.class).includes('kind-constraint'))"), true);
assert.equal(run("cards(canvas).some(n => String(n.attrs.class).includes('kind-hint'))"), true);
assert.equal(run("all(cards(canvas)[0], n => n.tag === 'rect').length"), 1, '卡片有矩形底');
assert.equal(run("textOf(cards(canvas)[0]).includes('第三幕前失去药堂')"), true);
assert.equal(run("textOf(cards(canvas)[0]).includes('详细说明')"), true, '卡片上带详细内容摘要');
// 点卡片看详情（完整详细内容 + 类型徽标）
run(`
  globalThis.cardA = cards(canvas).find(n => n.dataset.node === c1.id);
  click(cardA);
  globalThis.info = byClass(canvas, 'thought-info')[0];
`);
assert.equal(run("String(cardA.attrs.class).split(' ').includes('selected')"), true);
assert.equal(run("textOf(info).includes('第三幕前失去药堂')"), true);
assert.equal(run("textOf(info).includes('这是一条很长的详细说明')"), true, '详情里显示完整详细内容');
assert.equal(run("textOf(info).includes(i18n.t('thought.kind_constraint'))"), true, '详情里显示类型徽标');
// 拖动：坐标改变、连线实时更新、松手保存
run(`
  globalThis.oldX = c1.x, globalThis.oldY = c1.y;
  globalThis.oldPath = all(links(canvas)[0], n => n.tag === 'path')[0].attrs.d;
  fire(cardA, 'pointerdown', { pointerId: 1, button: 0, clientX: 100, clientY: 100, stopPropagation(){}, target: cardA });
  fire(cardA, 'pointermove', { pointerId: 1, clientX: 180, clientY: 150, stopPropagation(){}, target: cardA });
`);
assert.equal(run('Math.round(c1.x - oldX)'), 80);
assert.equal(run('Math.round(c1.y - oldY)'), 50);
assert.notEqual(run("all(links(canvas)[0], n => n.tag === 'path')[0].attrs.d"), run('oldPath'), '拖动时连线实时更新');
assert.equal(run('changes'), 0, '松手前不保存');
run("fire(cardA, 'pointerup', { pointerId: 1, clientX: 180, clientY: 150, target: cardA });");
assert.equal(run('changes'), 1);
assert.equal(run('touched.includes("thoughtmap")'), true, '保存到 thoughtmap 集合');
console.log('PASS: 详细卡片画布、选择详情、拖动与实时连线');

// ── 3. 节点编辑 / 新增 / 连线模式 ──────────────────────────
run(`
  clear(canvas);
  globalThis.fresh = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
  byClass(fresh, 'thought-tools')[0];
  globalThis.addBtn = all(fresh, n => n.tag === 'button' && n.props.text === i18n.t('thought.add_node'))[0];
  addBtn.props.onclick();
  globalThis.fields = all(lastModal.body, n => n.tag === 'input' || n.tag === 'select' || n.tag === 'textarea');
  fields.find(n => n.tag === 'input').value = '药堂的旧账本';
  fields.find(n => n.tag === 'select').value = 'note';
  fields.find(n => n.tag === 'textarea').value = '一条写在账本里的线索。';
  globalThis.nodesBefore = g1.nodes.length;
  lastModal.foot.find(n => String(n.props.class || '').includes('primary')).props.onclick();
`);
assert.equal(run('g1.nodes.length'), run('nodesBefore') + 1, '添加节点写回图谱');
assert.equal(run("g1.nodes[g1.nodes.length - 1].title"), '药堂的旧账本');
assert.equal(run("g1.nodes[g1.nodes.length - 1].kind"), 'note');
assert.equal(run("g1.nodes[g1.nodes.length - 1].detail"), '一条写在账本里的线索。');

// 连线：点起点再点终点 → 弹窗 → 保存
run(`
  clear(canvas);
  globalThis.fresh2 = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
  byClass(fresh2, 'thought-link-btn')[0].props.onclick({});
  click(cards(fresh2).find(n => n.dataset.node === c1.id));
  click(cards(fresh2).find(n => n.dataset.node === c2.id));
`);
assert.equal(run('lastModal && lastModal.title'), run("i18n.t('thought.edge_create')"), '点第二个节点弹出连线对话框');
run(`
  globalThis.edgeFields = all(lastModal.body, n => n.tag === 'input' || n.tag === 'select' || n.tag === 'textarea');
  globalThis.edgesBefore = g1.edges.length;
  edgeFields.find(n => n.tag === 'input').value = '呼应';
  edgeFields.find(n => n.tag === 'select').value = 'both';
  lastModal.foot.find(n => String(n.props.class || '').includes('primary')).props.onclick();
`);
assert.equal(run('g1.edges.length'), run('edgesBefore') + 1, '保存连线');
assert.equal(run("g1.edges.find(e => e.type === '呼应').directed"), false);
assert.equal(run("Object.values(state.ui.thoughtViews).some(v => v.linking)"), false, '连完自动退出连线模式');

// 重复连线被拒绝
run(`
  clear(canvas);
  globalThis.fresh3 = thoughtCanvas(g1, { onChange: () => {} });
  byClass(fresh3, 'thought-link-btn')[0].props.onclick({});
  click(cards(fresh3).find(n => n.dataset.node === c1.id));
  click(cards(fresh3).find(n => n.dataset.node === c2.id));
  globalThis.dupFields = all(lastModal.body, n => n.tag === 'input' || n.tag === 'select' || n.tag === 'textarea');
  globalThis.dupCount = g1.edges.length;
  dupFields.find(n => n.tag === 'input').value = '呼应';
  dupFields.find(n => n.tag === 'select').value = 'both';
  lastModal.foot.find(n => String(n.props.class || '').includes('primary')).props.onclick();
`);
assert.equal(run('g1.edges.length'), run('dupCount'), '同样的连接不会重复加入');
assert.equal(run('toasts[toasts.length - 1].text'), run("i18n.t('thought.edge_duplicate')"));

// 节点右键：编辑 / 连线 / 删除
run(`
  clear(canvas);
  globalThis.fresh4 = thoughtCanvas(g1, { onChange: () => {} });
  globalThis.menuCard = cards(fresh4).find(n => n.dataset.node === c2.id);
  fire(menuCard, 'contextmenu', { preventDefault(){}, stopPropagation(){}, clientX: 10, clientY: 10 });
`);
assert.deepEqual(run('lastMenu.map(i => i.label)'),
  run("[i18n.t('thought.node_edit'), i18n.t('thought.from_here_link'), i18n.t('thought.delete_node')]"));
run(`
  globalThis.edgesBeforeDelete = g1.edges.length;
  lastMenu.find(i => i.label === i18n.t('thought.delete_node')).run();
`);
assert.equal(run('g1.nodes.some(n => n.id === c2.id)'), false, '节点被删掉');
assert.equal(run('g1.edges.length < edgesBeforeDelete'), true, '删节点连带删连线');
assert.equal(run('toasts[toasts.length - 1].text'), run("i18n.t('thought.node_deleted')"));
console.log('PASS: 新增 / 编辑节点、连线模式、重复连线拒绝、右键删除');

// ── 4. 页面：图谱列表、新建与切换 ─────────────────────────
run(`
  globalThis.main = h('main');
  viewThoughtmap(main);
  globalThis.page = byClass(main, 'thought-page')[0];
`);
assert.notEqual(run('page'), undefined, '渲染出思维图谱页面');
assert.equal(run("byClass(page, 'thought-graph-item').length"), run('thoughtStore().graphs.length'), '列表里是全部图谱');
assert.equal(run("byClass(page, 'thought-graph-item').filter(n => String(n.props.class).includes(' on')).length"), 1);
assert.equal(run("all(main, n => n.tag === 'button' && n.props.text === i18n.t('thought.new_graph')).length >= 1"), true, '有新建入口');
assert.equal(run("state.ui.leave && state.ui.leave.view === 'thoughtmap'"), true, '离开页面把防抖修改落盘');
run(`
  all(main, n => n.tag === 'button' && n.props.text === i18n.t('thought.new_graph'))[0].props.onclick();
  lastAsk.submit('人物弧光');
`);
assert.equal(run("thoughtStore().graphs.some(g => g.name === '人物弧光')"), true, '新建图谱写回');
assert.equal(run("byClass(page, 'thought-graph-item').length"), run('thoughtStore().graphs.length'), '列表跟着刷新');
// 切换图谱
run(`
  globalThis.other = thoughtStore().graphs.find(g => g.id !== state.db.thoughtmap.active);
  byClass(page, 'thought-graph-item').find(n => n.props['data-graph'] === other.id).props.onclick();
`);
assert.equal(run('state.db.thoughtmap.active'), run('other.id'), '点列表项切换当前图谱');
assert.equal(run("byClass(page, 'thought-graph-item').filter(n => String(n.props.class).includes(' on')).length"), 1);
console.log('PASS: 思维图谱页面的图谱列表、新建与切换');
