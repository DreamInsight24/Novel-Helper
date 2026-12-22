// Mind map behavior without a browser: multi-graph storage, canvas nodes/edges and record links.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const timers = [];
class SvgElement {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attrs = { class: '' };
    this.dataset = {};
    this.events = {};
    this.style = {};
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
  createSVGPoint() {
    return { x: 0, y: 0, matrixTransform(m) { return { x: this.x * m.a + m.e, y: this.y * m.d + m.f }; } };
  }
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
  setTimeout: (fn) => { timers.push(fn); return 0; },
  clearTimeout() {},
  requestAnimationFrame() {},
  Math, Date, JSON, Object, Array, Map, Set, Number, String, Boolean
});
for (const file of ['core', 'records', 'relations', 'mindmap']) {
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
  api = async () => ({});
  renderMain = () => {};
  go = view => { globalThis.went = view; };
  state.activeNovelId = 'nv_a';
  state.db = {
    sections: { items: [], builtins: {} },
    characters: { items: [
      { id: 'ch_a', name: '柳如烟' },
      { id: 'ch_b', name: '朋友A' },
      { id: 'ch_c', name: '同事B' }
    ] },
    factions: { items: [] }, items: { items: [] }, other: { items: [] }, worldmap: { regions: {} },
    mindmap: { version: 1, active: '', graphs: [] }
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
  globalThis.canvasNodes = root => all(root, n => n.tag === 'g' && String(n.attrs.class || '').split(' ').includes('mind-node'));
  globalThis.canvasEdges = root => all(root, n => n.tag === 'g' && String(n.attrs.class || '').split(' ').includes('mind-edge'));
`);

// ── 1. 数据：多张关系网、节点、连线 ─────────────────────────
run(`
  globalThis.g1 = mindCreateGraph({ name: '柳如烟的朋友圈' });
  globalThis.g2 = mindCreateGraph({ name: '柳如烟的同事们' });
  globalThis.a1 = mindAddRecordNode(g1, { collection: 'characters', id: 'ch_a' });
  globalThis.b1 = mindAddNoteNode(g1, '朋友 A', '没有独立设定的朋友');
  globalThis.a2 = mindAddRecordNode(g2, { collection: 'characters', id: 'ch_a' });
  globalThis.c2 = mindAddRecordNode(g2, { collection: 'characters', id: 'ch_c' });
  globalThis.dup = mindAddRecordNode(g1, { collection: 'characters', id: 'ch_a' });
  mindSaveEdge(g1, { from: a1.id, to: b1.id, type: '朋友' });
  mindSaveEdge(g2, { from: a2.id, to: c2.id, type: '同事', directed: false });
  state.db.mindmap.active = g1.id;
`);
assert.equal(run('dup'), null, '同一条设定在同一张关系网里只添加一次');
assert.equal(run('mindStore().graphs.length'), 2, '一个作品可以有多张关系网');
assert.equal(run('mindStore().active'), run('g1.id'));
assert.equal(run('g1.nodes.length'), 2);
assert.equal(run('mindActiveGraph() === g1'), true);
assert.equal(run('mindNodeMeta(b1, relationCatalog()).title'), '朋友 A');
assert.equal(run('mindNodeMeta(b1, relationCatalog()).label'), run("i18n.t('mind.note_label')"));
assert.equal(run('mindNodeMeta(a1, relationCatalog()).title'), '柳如烟');
assert.deepEqual(
  JSON.parse(run("JSON.stringify(mindGraphsOfRecord({collection:'characters', id:'ch_a'}).map(g=>g.id))")),
  [run('g1.id'), run('g2.id')], '同一条设定可以同时出现在两张关系网里');
assert.deepEqual(
  JSON.parse(run("JSON.stringify(mindGraphsOfRecord({collection:'characters', id:'ch_b'}).map(g=>g.id))")),
  [], '没出现在关系网里的设定返回空列表');
// 同一个节点 id 的数据规范化：悬空连线丢掉，重复 id 丢掉
run(`state.db.mindmap.graphs.push({id:'bad', name:'坏的', nodes:[{id:'n1',kind:'text',title:'A'},{id:'n1',kind:'text'}],
  edges:[{id:'e1',from:'n1',to:'missing',type:'x'},{id:'e2',from:'n1',to:'n1',type:'x'}]}); mindStore();`);
assert.equal(run("mindStore().graphs.find(g => g.id === 'bad').nodes.length"), 1);
assert.equal(run("mindStore().graphs.find(g => g.id === 'bad').edges.length"), 0);
run("mindDeleteGraph('bad'); mindStore().active = g1.id;");

// 删除节点连带删掉它的连线，别的节点不受影响
run('globalThis.removedEdges = mindRemoveNode(g1, b1.id);');
assert.equal(run('removedEdges'), 1);
assert.equal(run('g1.nodes.length'), 1);
assert.equal(run('g1.edges.length'), 0);
console.log('PASS: 多关系网、同一条设定跨图复用、文字补充、删节点连带删连线');

// 复制关系网得到全新 id，内容不变
run('globalThis.copy = mindDuplicateGraph(g2.id);');
assert.notEqual(run('copy.id'), run('g2.id'));
assert.equal(run('copy.nodes.length'), run('g2.nodes.length'));
assert.equal(run('copy.edges.length'), run('g2.edges.length'));
assert.equal(run('copy.nodes.some(n => n.id === a2.id)'), false);
assert.equal(run('copy.edges.every(e => copy.nodes.some(n => n.id === e.from) && copy.nodes.some(n => n.id === e.to))'), true);
assert.equal(run('mindStore().graphs.length'), 3);
run('mindDeleteGraph(copy.id); mindStore().active = g1.id;');

// 重复连线检测：有向按方向匹配，无向按无序端点匹配
assert.notEqual(run("mindFindEdge(g2, a2.id, c2.id, '同事', false)"), null);
assert.notEqual(run("mindFindEdge(g2, c2.id, a2.id, '同事', false)"), null, '无向连线两个方向都算同一条');
assert.equal(run("mindFindEdge(g2, a2.id, c2.id, '同事', true)"), null, '方向不同就是另一条');
assert.equal(run("mindFindEdge(g2, a2.id, c2.id, '朋友', false)"), null, '名称不同就是另一条');
console.log('PASS: 复制关系网、重复连线检测');

// ── 2. 画布：节点 / 连线 / 选择 / 拖动 ─────────────────────
run(`
  g1 = mindGraph(g1.id);
  a1 = mindRecordNode(g1, { collection: 'characters', id: 'ch_a' });
  b1 = mindAddRecordNode(g1, { collection: 'characters', id: 'ch_b' });
  globalThis.note1 = mindAddNoteNode(g1, '朋友 A 的补充', '在别的城市');
  mindSaveEdge(g1, { from: a1.id, to: b1.id, type: '朋友' });
  mindSaveEdge(g1, { from: b1.id, to: note1.id, type: '认识' });
  mindSaveEdge(g1, { from: a1.id, to: note1.id, type: '听说' });
  globalThis.changes = 0;
  globalThis.canvas = mindCanvas(g1, { onChange: () => { changes += 1; } });
`);
assert.equal(run('canvasNodes(canvas).length'), 3, '3 个节点都画出来了');
assert.equal(run('canvasEdges(canvas).length'), 3, '3 条连线都画出来了');
assert.equal(run("canvasNodes(canvas).some(n => String(n.attrs.class).includes('is-note'))"), true, '文字补充节点有独立样式');
assert.equal(run("canvasNodes(canvas).some(n => String(n.attrs.class).includes('coll-characters'))"), true);
assert.equal(run("canvasEdges(canvas).every(e => all(e, n => n.tag === 'path').length >= 2)"), true, '每条连线都有可见路径和命中路径');
assert.equal(run("canvasEdges(canvas).map(e => all(e, n => n.tag === 'text')[0].children[0].textContent).sort().join(',')"),
  '听说,朋友,认识', '连线标签就是关系名称');

// 点节点 → 选中并显示详情
run(`
  globalThis.nodeA = canvasNodes(canvas).find(n => n.dataset.node === a1.id);
  click(nodeA);
  globalThis.info = byClass(canvas, 'mind-info')[0];
`);
assert.equal(run("String(nodeA.attrs.class).split(' ').includes('selected')"), true, '点节点会高亮');
assert.equal(run("textOf(info).includes('柳如烟')"), true, '详情里显示条目名');
assert.equal(run("textOf(info).includes(i18n.t('mind.from_here_graph'))"), true, '详情里可以以此为中心新建关系网');
assert.equal(run("textOf(info).includes(i18n.t('mind.delete_node'))"), true, '详情里可以删除节点');

// 拖动节点：位置改变、连线跟着动、松手保存并回调
run(`
  globalThis.oldX = a1.x, globalThis.oldY = a1.y;
  globalThis.oldEdgePath = all(canvasEdges(canvas)[0], n => n.tag === 'path')[0].attrs.d;
  fire(nodeA, 'pointerdown', { pointerId: 1, button: 0, clientX: 100, clientY: 100, stopPropagation(){}, target: nodeA });
  fire(nodeA, 'pointermove', { pointerId: 1, clientX: 180, clientY: 140, stopPropagation(){}, target: nodeA });
`);
assert.equal(run('Math.round(a1.x - oldX)'), 80, '拖动按屏幕坐标换算到画布坐标');
assert.equal(run('Math.round(a1.y - oldY)'), 40);
assert.notEqual(run("all(canvasEdges(canvas)[0], n => n.tag === 'path')[0].attrs.d"), run('oldEdgePath'),
  '拖动时连线实时更新');
assert.equal(run('changes'), 0, '还没松手不保存');
run("fire(nodeA, 'pointerup', { pointerId: 1, clientX: 180, clientY: 140, target: nodeA });");
assert.equal(run('changes'), 1, '松手后通知外层并保存');
assert.equal(run('touched.includes("mindmap")'), true, '保存的是 mindmap 集合');
console.log('PASS: 画布节点 / 连线 / 选中详情 / 拖动实时更新与保存');

// ── 3. 连线模式：点两个节点创建连接 ───────────────────────
run(`
  clear(canvas);
  globalThis.fresh = mindCanvas(g1, { onChange: () => { changes += 1; } });
  globalThis.linkBtn = byClass(fresh, 'mind-link-btn')[0];
  linkBtn.props.onclick({});
`);
assert.equal(run("Object.values(state.ui.mindViews).some(v => v.linking)"), true, '点「连线」进入连线模式');
run(`
  click(canvasNodes(fresh).find(n => n.dataset.node === a1.id));
  click(canvasNodes(fresh).find(n => n.dataset.node === note1.id));
`);
assert.equal(run('lastModal && lastModal.title'), run("i18n.t('mind.edge_create')"), '点第二个节点弹出连接对话框');
run(`
  globalThis.edgeFields = all(lastModal.body, n => n.tag === 'input' || n.tag === 'select' || n.tag === 'textarea');
  globalThis.kindInput = edgeFields.find(n => n.tag === 'input');
  globalThis.dirSelect = edgeFields.find(n => n.tag === 'select');
  globalThis.noteInput = edgeFields.find(n => n.tag === 'textarea');
  globalThis.edgesBefore = g1.edges.length;
  kindInput.value = '旧识';
  dirSelect.value = 'out';
  noteInput.value = '一起长大';
  lastModal.foot.find(n => String(n.props.class || '').includes('primary')).props.onclick();
`);
assert.equal(run('g1.edges.length'), run('edgesBefore') + 1, '保存后新增连线');
assert.equal(run("g1.edges.find(e => e.type === '旧识').note"), '一起长大');
assert.equal(run("g1.edges.find(e => e.type === '旧识').from === a1.id && g1.edges.find(e => e.type === '旧识').to === note1.id"), true);
assert.equal(run("Object.values(state.ui.mindViews).some(v => v.linking)"), false, '连完自动退出连线模式');
console.log('PASS: 连线模式在两个节点之间创建带名称与备注的连接');

// 同一对节点、同样方向、同样名称 → 拒绝重复
run(`
  clear(canvas);
  globalThis.fresh2 = mindCanvas(g1, { onChange: () => {} });
  byClass(fresh2, 'mind-link-btn')[0].props.onclick({});
  click(canvasNodes(fresh2).find(n => n.dataset.node === a1.id));
  click(canvasNodes(fresh2).find(n => n.dataset.node === note1.id));
  globalThis.dupFields = all(lastModal.body, n => n.tag === 'input' || n.tag === 'select' || n.tag === 'textarea');
  globalThis.dupCount = g1.edges.length;
  dupFields.find(n => n.tag === 'input').value = '旧识';
  dupFields.find(n => n.tag === 'select').value = 'out';
  lastModal.foot.find(n => String(n.props.class || '').includes('primary')).props.onclick();
`);
assert.equal(run('g1.edges.length'), run('dupCount'), '同样的连线不会被重复加进去');
assert.equal(run('toasts[toasts.length - 1].text'), run("i18n.t('mind.edge_duplicate')"));
console.log('PASS: 重复连线被拒绝');

// ── 4. 节点右键菜单与删除 ─────────────────────────────────
run(`
  clear(canvas);
  globalThis.fresh3 = mindCanvas(g1, { onChange: () => {} });
  globalThis.menuNode = canvasNodes(fresh3).find(n => n.dataset.node === b1.id);
  fire(menuNode, 'contextmenu', { preventDefault(){}, stopPropagation(){}, clientX: 100, clientY: 100 });
`);
assert.deepEqual(run('lastMenu.map(i => i.label)'),
  run("[i18n.t('mind.open_setting'), i18n.t('mind.from_here_link'), i18n.t('mind.from_here_graph'), i18n.t('mind.delete_node')]"));
run(`
  globalThis.edgeBeforeDelete = g1.edges.length;
  lastMenu.find(i => i.label === i18n.t('mind.delete_node')).run();
`);
assert.equal(run('g1.nodes.some(n => n.id === b1.id)'), false, '节点被删掉');
assert.equal(run('g1.edges.length < edgeBeforeDelete'), true, '删节点连带删掉连线');
assert.equal(run('toasts[toasts.length - 1].text'), run("i18n.t('mind.node_deleted')"));
console.log('PASS: 节点右键菜单与删除（连带连线）');

// ── 5. 条目的「关联」页：按关系网切换 + 以条目为中心新建 ────
run(`
  globalThis.recordBox = mindRecordSection({ collection: 'characters', id: 'ch_a' }, () => {});
`);
assert.equal(run("all(recordBox, n => n.tag === 'select').length"), 1, '条目关联页有切换关系网的 select');
assert.equal(run("textOf(recordBox).includes(i18n.t('mind.record_heading', { count: 2 }))"), true, '标题显示所在关系网数量');
assert.equal(run('canvasNodes(recordBox).length >= 1'), true, '嵌入的小画布显示了当前条目');
// 切到另一张关系网
run(`
  globalThis.pick = all(recordBox, n => n.tag === 'select')[0];
  pick.value = g2.id;
  pick.props.onchange({ target: pick });
`);
assert.equal(run("textOf(recordBox).includes(i18n.t('mind.record_direct', { graph: '柳如烟的同事们', count: 1 }))"), true,
  '切换后显示另一张关系网里的关系');
assert.equal(run("textOf(recordBox).includes('同事B')"), true, '小画布换成第二张关系网的邻居');

run(`
  globalThis.graphCount = mindStore().graphs.length;
  all(recordBox, n => String(n.props?.text || '') === i18n.t('mind.record_create'))[0].props.onclick();
`);
assert.equal(run('lastAsk !== undefined'), true, '创建前询问关系网名称');
assert.equal(run("lastAsk.value === i18n.t('mind.centered_default', { name: '柳如烟' })"), true, '默认名以条目名开头');
run("lastAsk.submit('柳如烟的同事们');");
assert.equal(run('mindStore().graphs.length'), run('graphCount') + 1);
run("globalThis.centered = mindStore().graphs[mindStore().graphs.length - 1];");
assert.equal(run('centered.name'), '柳如烟的同事们');
assert.equal(run('centered.nodes.length'), 1, '新关系网只有这一个条目节点');
assert.equal(run('centered.nodes[0].collection'), 'characters');
assert.equal(run('centered.nodes[0].recordId'), 'ch_a');
assert.equal(run('centered.nodes[0].x'), 500, '创建时把节点放在画布中心');
assert.equal(run('centered.nodes[0].y'), 310);
assert.equal(run("Object.keys(centered).includes('center') || Object.keys(centered).includes('basedOn')"), false,
  '关系网只是创建时以此为中心，不绑定这个条目');
assert.equal(run('went'), 'mindmap', '创建后跳到思维图谱');
assert.equal(run('state.ui.mindmap.legacy'), false);
console.log('PASS: 条目关联页的关系网切换与「以此条目为中心新建关系网」');

// ── 6. 页面：关系网列表 + 切换 ─────────────────────────────
run(`
  globalThis.main = h('main');
  viewMindmap(main);
  globalThis.page = byClass(main, 'mind-page')[0];
`);
assert.notEqual(run('page'), undefined, '渲染出思维图谱页面');
assert.equal(run("byClass(page, 'mind-graph-item').length"), run('mindStore().graphs.length') + 1, '列表里是内置「全部关联」+ 全部关系网');
assert.equal(run("byClass(page, 'mind-graph-item').filter(n => String(n.props.class).includes(' on')).length"), 1);
assert.equal(run("all(main, n => n.tag === 'button' && n.props.text === i18n.t('mind.new_graph')).length >= 1"), true, '有新建入口');
assert.equal(run("state.ui.leave && state.ui.leave.view === 'mindmap'"), true, '离开页面会把防抖修改落盘');
assert.equal(run("byClass(page, 'mind-graph-item').some(n => String(n.props.class).includes('is-legacy'))"), true, '列表里有内置的全部关联');

// 切到内置「全部关联」：右侧换成老的全员关系网
run(`
  globalThis.legacyItem = byClass(page, 'mind-graph-item').find(n => String(n.props.class).includes('is-legacy'));
  legacyItem.props.onclick();
`);
assert.equal(run("state.ui.mindmap.legacy"), true);
assert.equal(run("byClass(page, 'mind-legacy').length"), 1, '舞台换成全部关联');
assert.equal(run("byClass(page, 'mind-legacy').length && all(page, n => n.tag === 'button' && n.props.text === i18n.t('mind.legacy_open')).length === 1"), true);
console.log('PASS: 思维图谱页面的关系网列表、选中状态与内置全部关联');

// 关系网列表：右键重命名 / 复制 / 删除
run(`
  globalThis.activeItem = byClass(page, 'mind-graph-item').find(n => n.props['data-graph'] === state.db.mindmap.active);
  activeItem.props.onclick();
  globalThis.activeItem = byClass(page, 'mind-graph-item').find(n => n.props['data-graph'] === state.db.mindmap.active);
  globalThis.menuEvent = { preventDefault(){}, stopPropagation(){}, clientX: 20, clientY: 30 };
  globalThis.activeItem2 = activeItem;
  activeItem2.props.oncontextmenu(menuEvent);
`);
assert.deepEqual(run('lastMenu.map(i => i.label)'),
  run("[i18n.t('mind.rename_graph'), i18n.t('mind.duplicate_graph'), i18n.t('mind.delete_graph')]"));
run(`
  lastMenu.find(i => i.label === i18n.t('mind.rename_graph')).run();
  lastAsk.submit('改过名的关系网');
`);
assert.equal(run("mindStore().graphs.some(g => g.name === '改过名的关系网')"), true, '重命名写回关系网');
run(`
  globalThis.graphsBeforeCopy = mindStore().graphs.length;
  globalThis.railCopy = byClass(page, 'mind-graph-item').find(n => n.props['data-graph'] === state.db.mindmap.active);
  railCopy.props.oncontextmenu(menuEvent);
  lastMenu.find(i => i.label === i18n.t('mind.duplicate_graph')).run();
`);
assert.equal(run('mindStore().graphs.length'), run('graphsBeforeCopy') + 1, '复制出一张新关系网');
run(`
  globalThis.copyId = state.db.mindmap.active;
  globalThis.railCopy2 = byClass(page, 'mind-graph-item').find(n => n.props['data-graph'] === copyId);
  railCopy2.props.oncontextmenu(menuEvent);
  lastMenu.find(i => i.label === i18n.t('mind.delete_graph')).run();
`);
assert.equal(run('mindStore().graphs.some(g => g.id === copyId)'), false, '删除关系网');
assert.notEqual(run('state.db.mindmap.active'), run('copyId'), '删除当前关系网后自动落到另一张');
console.log('PASS: 关系网列表的重命名 / 复制 / 删除');
