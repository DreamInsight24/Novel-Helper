// Thought-map behavior without a browser: two-dimensional puzzle blocks,
// four-side snapping, long-press detaching, custom types and its own page.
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
    if (key.startsWith('data-')) {
      const name = key.slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase());
      this.dataset[name] = String(value);
    }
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
    const classes = selector.split(',').map(item => item.trim().replace(/^\./, ''));
    const own = String(this.attrs.class || '').split(' ');
    return classes.some(cls => own.includes(cls)) ? this : null;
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

const timers = [];
let timerSeq = 0;
const context = vm.createContext({
  timers,
  console,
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
  setTimeout: (fn, ms) => { const id = ++timerSeq; timers.push({ id, fn, ms }); return id; },
  clearTimeout: id => {
    const index = timers.findIndex(timer => timer.id === id);
    if (index >= 0) timers.splice(index, 1);
  },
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
    textContent: props?.text || '', dataset: props?.dataset || {}, style: {}, events: {},
    children: children.flat(Infinity).filter(c => c != null && c !== false),
    classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
    appendChild(child){ this.children.push(child); return child; },
    append(...nodes){ this.children.push(...nodes); }, remove(){}, focus(){}, select(){},
    addEventListener(k, fn){ (this.events[k] = this.events[k] || []).push(fn); },
    setAttribute(){}, getAttribute(){ return null; },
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
    sections: { items: [], builtins: {} },
    characters: { items: [
      { id: 'ch_liu', name: '柳如烟', tag: '主角', category: '主角', content: '## 身份\\n药堂学徒' },
      { id: 'ch_shen', name: '沈砚', category: '配角', content: '同门' }
    ] },
    factions: { items: [{ id: 'fa_1', name: '药堂', category: '门派', content: '' }] },
    items: { items: [] }, other: { items: [] }, worldmap: { regions: { rg_1: { name: '药堂后山' } } },
    networks: { version: 1, active: '', relations_migrated: true, graphs: [] },
    thoughtmap: { version: 3, active: '', graphs: [] }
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
  globalThis.blocks = root => all(root, n => n.tag === 'g' && String(n.attrs.class || '').split(' ').includes('thought-block'));
  globalThis.chains = root => all(root, n => n.tag === 'g' && String(n.attrs.class || '').split(' ').includes('thought-chain'));
  globalThis.handles = root => all(root, n => n.tag === 'g' && String(n.attrs.class || '').split(' ').includes('thought-chain-handle'));
  globalThis.links = root => all(root, n => n.tag === 'g' && String(n.attrs.class || '').split(' ').includes('thought-edge'));
  globalThis.childrenOf = root => all(root, n => n.tag === 'g' && String(n.attrs.class || '').split(' ').includes('thought-child'));
  globalThis.buttons = (root, text) => all(root, n => n.tag === 'button' && (text == null || n.props.text === text));
  globalThis.field = (root, name) => all(root, n => ['input', 'select', 'textarea'].includes(n.tag) && n.props.name === name)[0];
  globalThis.saveModal = () => lastModal.foot.find(n => String(n.props.class || '').includes('primary')).props.onclick();
  globalThis.runTimers = () => {
    const pending = timers.splice(0);
    pending.forEach(timer => timer.fn());
  };
`);

// ── 1. 数据：二维积木、任意积木内设定、关联与复制 ──────────
run(`
  globalThis.g1 = thoughtCreateGraph({ name: '主线' });
  globalThis.scene = thoughtAddBlock(g1, { type: 'scene', title: '雨夜药堂', text: '场景说明' });
  globalThis.chain1 = thoughtChainOf(g1, scene.id);
  globalThis.record = thoughtAddBlock(g1, { type: 'record', collection: 'characters', recordId: 'ch_liu', text: '伪装学徒' }, { parentId: scene.id });
  globalThis.event = thoughtAddBlock(g1, { type: 'event', title: '夺药', text: '抢下药方' }, { chainId: chain1.id });
  globalThis.constraint = thoughtAddBlock(g1, { type: 'constraint', title: '药方伏笔', text: '少一味' });
  globalThis.chain2 = thoughtChainOf(g1, constraint.id);
  thoughtSaveEdge(g1, { fromType: 'block', from: event.id, toType: 'block', to: constraint.id, type: '因果', directed: true });
  thoughtSaveEdge(g1, { fromType: 'chain', from: chain2.id, toType: 'block', to: event.id, type: '影响', directed: true });
`);
assert.equal(run('thoughtStore().version'), 3);
assert.equal(run('g1.blocks.length'), 4);
assert.equal(run('g1.chains.length'), 2);
assert.equal(run('g1.edges.length'), 2);
assert.deepEqual(run('chain1.blocks'), run('[scene.id, event.id]'), '事件接在场景后面');
assert.equal(run('scene.x'), 48);
assert.equal(run('scene.y'), 64);
assert.equal(run('event.x'), 288, '同一组的积木左对齐拼接');
assert.equal(run('event.y'), 64, '左右拼装按上边对齐');
assert.equal(run('constraint.x'), 48);
assert.equal(run('constraint.y'), 316, '新积木组排在已有积木下方');
assert.equal(run('thoughtBlockHeight(g1, scene)'), 156, '插入一条设定后积木变高');
assert.equal(run('record.parent'), run('scene.id'), '设定条目插入场景');
assert.equal(run('record.title'), '', '设定积木没有自己的标题');
assert.equal(run('thoughtBlockMeta(record).title'), '柳如烟', '思维图谱的设定块标题不使用身份备注括号');
assert.equal(run('thoughtBlockMeta(record).category'), '主角');
assert.equal(run('thoughtBlockBadge(record).includes(i18n.t("thought.type_record")) && thoughtBlockBadge(record).includes("主角")'), true);
assert.equal(run('thoughtChildren(g1, scene.id).length'), 1);
assert.equal(run('thoughtBlockMeta(scene).title'), '雨夜药堂');
assert.equal(run('state.db.networks.graphs.length'), 0, '思维图谱插入设定不会写进关系网');
assert.notEqual(run('thoughtFindEdge(g1, "block", event.id, "block", constraint.id, "因果", true)'), null);
assert.equal(run('thoughtFindEdge(g1, "block", constraint.id, "block", event.id, "因果", true)'), null, '有向关联不按反向匹配');

// 反向（无向）关联与按端点查找
run(`
  globalThis.g2 = thoughtCreateGraph({ name: '副图谱' });
  globalThis.n1 = thoughtAddBlock(g2, { type: 'note', title: '甲', text: '' });
  globalThis.n2 = thoughtAddBlock(g2, { type: 'note', title: '乙', text: '' });
  globalThis.undirected = thoughtSaveEdge(g2, { fromType: 'block', from: n1.id, toType: 'block', to: n2.id, type: '呼应', directed: false });
  thoughtStore().active = g1.id;
`);
assert.equal(run('thoughtFindEdge(g2, "block", n2.id, "block", n1.id, "呼应", false).id'), run('undirected.id'), '无向关联两端顺序不影响查找');
assert.equal(run('g2.chains.length'), 2, '两块各自成组');

// 任意顶层积木都能插入设定；类型是自由文本。
run(`
  globalThis.custom = thoughtAddBlock(g2, { type: '伏笔', title: '暗河', text: '不写类型也能看出' });
  globalThis.customChild = thoughtAddBlock(g2, { type: 'record', collection: 'characters', recordId: 'ch_shen', text: '在事件里' }, { parentId: custom.id });
`);
assert.equal(run('custom.type'), '伏笔');
assert.equal(run('thoughtTypeLabel(custom.type)'), '伏笔');
assert.equal(run('customChild.parent'), run('custom.id'), '非场景积木也能插入设定');
assert.equal(run('thoughtBlockMeta(custom).typeLabel'), '伏笔');
run('thoughtRemoveBlock(g2, custom.id);');

// 复制图谱：新 id、父子关系重映射、设定引用保留、关联端点重映射
run(`
  globalThis.copied = thoughtDuplicateGraph(g1.id);
`);
assert.notEqual(run('copied.id'), run('g1.id'));
assert.equal(run('copied.blocks.length'), 4);
assert.equal(run('copied.chains.length'), 2);
assert.equal(run('copied.edges.length'), 2);
assert.equal(run('copied.blocks.some(b => b.id === record.id)'), false, '复制出的积木换新 id');
assert.equal(run('copied.blocks.some(b => b.title === "雨夜药堂")'), true, '文字内容保留');
const copiedRecord = run('copied.blocks.find(b => b.type === "record")');
assert.equal(copiedRecord.collection, 'characters');
assert.equal(copiedRecord.recordId, 'ch_liu', '设定引用随复制保留');
assert.notEqual(copiedRecord.parent, run('scene.id'), '父子关系写入复制图谱的新 id');
assert.equal(run('copied.blocks.some(b => b.id === ' + JSON.stringify(copiedRecord.parent) + ')'), true);
assert.equal(run('copied.edges.every(e => e.fromType === "chain" ? copied.chains.some(c => c.id === e.from) : copied.blocks.some(b => b.id === e.from))'), true);
run('thoughtDeleteGraph(copied.id); thoughtStore().active = g1.id;');

// 删除场景连带删除其中设定；删除积木组连带组内积木（单独用一张图验证）
run(`
  globalThis.g3 = thoughtCreateGraph({ name: '删除演练' });
  globalThis.s3 = thoughtAddBlock(g3, { type: 'scene', title: '场景', text: '' });
  globalThis.r3 = thoughtAddBlock(g3, { type: 'record', collection: 'characters', recordId: 'ch_shen', text: '' }, { parentId: s3.id });
  globalThis.e3 = thoughtAddBlock(g3, { type: 'event', title: '事件', text: '' }, { chainId: thoughtChainOf(g3, s3.id).id });
  thoughtSaveEdge(g3, { fromType: 'block', from: r3.id, toType: 'block', to: e3.id, type: '关联', directed: true });
  globalThis.removedScene = thoughtRemoveBlock(g3, s3.id);
`);
assert.equal(run('removedScene.blocks'), 2, '删场景带走其中的设定积木');
assert.equal(run('g3.blocks.length'), 1, '同一积木组里的事件积木保留');
assert.equal(run('g3.chains.length'), 1);
assert.equal(run('g3.chains[0].blocks.length'), 1);
assert.equal(run('g3.edges.length'), 0);
run('thoughtDeleteGraph(g3.id); thoughtStore().active = g1.id;');
console.log('PASS: 二维积木、任意积木内设定、自定义类型、块/组关联、复制与删除');

// ── 2. 画布：四边拼图、设定、关联与拖动 ────────────────────
run(`
  g1 = thoughtGraph(g1.id);
  scene = thoughtFindBlock(g1, scene.id);
  record = thoughtFindBlock(g1, record.id);
  event = thoughtFindBlock(g1, event.id);
  constraint = thoughtFindBlock(g1, constraint.id);
  chain1 = thoughtChainOf(g1, scene.id);
  chain2 = thoughtChainOf(g1, constraint.id);
  globalThis.changes = 0;
  globalThis.canvas = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
`);
assert.equal(run('blocks(canvas).length'), 4, '三块顶层积木 + 一块插入场景的设定积木');
assert.equal(run('chains(canvas).length'), 2);
assert.equal(run('handles(canvas).length'), 2);
assert.equal(run('childrenOf(canvas).length'), 1);
assert.equal(run('links(canvas).length'), 2);
assert.equal(run("blocks(canvas).some(n => String(n.attrs.class).includes('kind-scene'))"), true);
assert.equal(run("blocks(canvas).some(n => String(n.attrs.class).includes('kind-event'))"), true);
assert.equal(run("blocks(canvas).some(n => String(n.attrs.class).includes('kind-constraint'))"), true);
assert.equal(run("childrenOf(canvas).some(n => String(n.attrs.class).includes('kind-record'))"), true);
assert.equal(run("thoughtBlockPath(240, 104).startsWith('M ') && thoughtBlockPath(240, 104).includes('C')"), true,
  '积木轮廓带凸榫与凹口');
assert.equal(run("['left','right','top','bottom'].every(side => thoughtEdgePath(240, 104, side).startsWith('M '))"), true,
  '四边都能高亮');
const sceneText = run('textOf(blocks(canvas).find(n => n.dataset.block === scene.id))');
assert.equal(sceneText.includes('雨夜药堂') && sceneText.includes('场景说明'), true);
const childText = run('textOf(childrenOf(canvas).find(n => n.dataset.block === record.id))');
assert.equal(childText.includes('柳如烟') && childText.includes('主角') && childText.includes('伪装学徒'), true,
  '设定积木主题固定为名称、类别与补充');
assert.equal(run('all(canvas, n => n.tag === "g" && String(n.attrs?.class || "").split(" ").includes("thought-child-add")).length'), 0, '默认不显示插入行');
assert.equal(run('all(canvas, n => n.tag === "g" && String(n.attrs?.class || "").split(" ").includes("thought-block") && String(n.attrs.class).split(" ").includes("kind-record")).length'), 1);

// 点设定积木看完整信息与固定主题
run(`
  globalThis.childNode = childrenOf(canvas).find(n => n.dataset.block === record.id);
  fire(childNode, 'click', { stopPropagation(){} });
  globalThis.info = byClass(canvas, 'thought-info')[0];
`);
assert.equal(run("String(childNode.attrs.class).split(' ').includes('selected')"), true);
assert.equal(run("textOf(info).includes('柳如烟') && textOf(info).includes('伪装学徒')"), true);
assert.equal(run("textOf(info).includes(i18n.t('thought.record_nested_hint'))"), true);
assert.equal(run("buttons(info, i18n.t('thought.remove_from_scene')).length"), 1, '可以移出场景');

// 点积木组把手：查看整组信息
run(`
  fire(handles(canvas).find(n => n.dataset.chain === chain2.id), 'click', { stopPropagation(){} });
  globalThis.groupInfo = byClass(canvas, 'thought-info')[0];
`);
assert.equal(run("textOf(groupInfo).includes(i18n.t('thought.group_name', { n: 2 }))"), true);
assert.equal(run("buttons(groupInfo, i18n.t('thought.add_block')).length"), 1);

// 长按单块取下；拖动积木 = 移动整组；关联线实时更新；松手才保存。
run(`
  globalThis.eventNode = blocks(canvas).find(n => n.dataset.block === event.id);
  globalThis.dragChain = thoughtChainOf(g1, scene.id);
  globalThis.oldX = event.x, globalThis.oldY = event.y;
  globalThis.edgeToConstraint = links(canvas).find(n => n.dataset.from === event.id && n.dataset.to === constraint.id);
  globalThis.oldPath = all(edgeToConstraint, n => n.tag === 'path')[0].attrs.d;
  fire(eventNode, 'pointerdown', { pointerId: 1, button: 0, clientX: 100, clientY: 100, stopPropagation(){} });
  runTimers();
  globalThis.detachedChain = thoughtChainOf(g1, event.id);
  fire(eventNode, 'pointermove', { pointerId: 1, clientX: 180, clientY: 150, stopPropagation(){} });
`);
assert.equal(run('Math.round(event.x - oldX)'), 80, '长按后只拖动被取下的单块');
assert.equal(run('Math.round(event.y - oldY)'), 50);
assert.equal(run('detachedChain.blocks.length'), 1, '长按取下后另成一组');
assert.equal(run('dragChain.blocks.length'), 1, '原积木组保留其余积木');
assert.notEqual(run('all(edgeToConstraint, n => n.tag === "path")[0].attrs.d'), run('oldPath'), '拖动时关联线实时更新');
assert.equal(run('changes'), 0, '松手前不保存');
run("fire(eventNode, 'pointerup', { pointerId: 1, clientX: 180, clientY: 150 });");
assert.equal(run('changes'), 1);
assert.equal(run('touched.includes("thoughtmap")'), true);
console.log('PASS: 拼图积木画布、长按取下、组把手与拖动');

// ── 3. 添加积木：新建、追加到组、任意积木插入设定 ───────────
run(`
  clear(canvas);
  globalThis.canvas2 = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
  globalThis.toolbar = byClass(canvas2, 'thought-tools')[0];
  buttons(toolbar, i18n.t('thought.add_block'))[0].props.onclick();
`);
assert.equal(run('lastModal.title'), run("i18n.t('thought.new_block')"));
run(`
  globalThis.typeSel = field(lastModal.body, 'thought-type');
  typeSel.value = 'scene'; fire(typeSel, 'change');
  field(lastModal.body, 'thought-title').value = '新场景';
  field(lastModal.body, 'thought-text').value = '一条新的场景说明';
  field(lastModal.body, 'thought-chain').value = '';
  globalThis.beforeBlocks = g1.blocks.length, globalThis.beforeChains = g1.chains.length;
  saveModal();
`);
assert.equal(run('g1.blocks.length'), run('beforeBlocks') + 1);
assert.equal(run('g1.chains.length'), run('beforeChains') + 1, '默认新建一个积木组');
assert.equal(run('g1.blocks[g1.blocks.length - 1].type'), 'scene');
assert.equal(run('g1.blocks[g1.blocks.length - 1].title'), '新场景');
assert.equal(run("byClass(canvas2, 'thought-info')[0] && textOf(byClass(canvas2, 'thought-info')[0]).includes('新场景')"), true);

// 选中场景 → 插入设定条目（选择器里只有设定条目相关字段）
run(`
  globalThis.sceneInfo = byClass(canvas2, 'thought-info')[0];
  buttons(sceneInfo, i18n.t('thought.insert_record'))[0].props.onclick();
`);
assert.equal(run('lastModal.title'), run("i18n.t('thought.insert_record')"));
assert.equal(run('field(lastModal.body, "thought-type")'), run('undefined'), '插入场景时类型固定为设定');
run(`
  globalThis.colSel = field(lastModal.body, 'thought-collection');
  globalThis.recSel = field(lastModal.body, 'thought-record');
  recSel.value = 'ch_liu';
  field(lastModal.body, 'thought-text').value = '场景里的补充';
  globalThis.newScene = g1.blocks.find(b => b.title === '新场景');
  globalThis.childCountBefore = thoughtChildren(g1, newScene.id).length;
  saveModal();
`);
assert.equal(run('thoughtChildren(g1, newScene.id).length'), run('childCountBefore') + 1, '插入了设定积木');
assert.equal(run('thoughtChildren(g1, newScene.id)[0].collection'), 'characters');
assert.equal(run('thoughtChildren(g1, newScene.id)[0].recordId'), 'ch_liu');
assert.equal(run('thoughtChildren(g1, newScene.id)[0].text'), '场景里的补充');
assert.equal(run("childrenOf(canvas2).filter(n => String(n.attrs.class).includes('kind-record')).length"), 2);

// 积木组末尾的「＋」：把新积木接到该组后面
run(`
  globalThis.addBtn = all(canvas2, n => n.tag === 'g' && String(n.attrs.class || '').split(' ').includes('thought-chain-add')
    && n.dataset.chain === chain1.id)[0];
  fire(addBtn, 'click', { stopPropagation(){} });
`);
assert.equal(run('lastModal.title'), run("i18n.t('thought.new_block')"));
assert.equal(run('field(lastModal.body, "thought-chain").value'), run('chain1.id'));
run(`
  globalThis.typeSel2 = field(lastModal.body, 'thought-type');
  typeSel2.value = 'event'; fire(typeSel2, 'change');
  field(lastModal.body, 'thought-title').value = '接续事件';
  field(lastModal.body, 'thought-text').value = '继续推进';
  globalThis.chainBlocksBefore = chain1.blocks.length;
  saveModal();
`);
assert.equal(run('chain1.blocks.length'), run('chainBlocksBefore') + 1);
assert.equal(run('thoughtFindBlock(g1, chain1.blocks[chain1.blocks.length - 1]).title'), '接续事件');

// 单独的设定积木（不放进场景）
run(`
  buttons(byClass(canvas2, 'thought-tools')[0], i18n.t('thought.add_block'))[0].props.onclick();
  globalThis.typeSel3 = field(lastModal.body, 'thought-type');
  typeSel3.value = 'record'; fire(typeSel3, 'change');
  field(lastModal.body, 'thought-record').value = 'ch_shen';
  field(lastModal.body, 'thought-text').value = '独立设定积木';
  globalThis.blocksBefore = g1.blocks.length;
  saveModal();
`);
assert.equal(run('g1.blocks.length'), run('blocksBefore') + 1);
const standalone = run('g1.blocks[g1.blocks.length - 1]');
assert.equal(standalone.type, 'record');
assert.equal(standalone.parent, '');
assert.equal(run('thoughtBlockMeta(thoughtFindBlock(g1, g1.blocks[g1.blocks.length - 1].id)).title'), '沈砚');
assert.equal(run("blocks(canvas2).some(n => n.dataset.block === '" + standalone.id + "')"), true,
  '单独设定积木也画在积木组里');
console.log('PASS: 新建积木、追加到积木组、插入设定与单独设定积木');

// 自定义类型，并在自定义类型积木里插入设定。
run(`
  buttons(byClass(canvas2, 'thought-tools')[0], i18n.t('thought.add_block'))[0].props.onclick();
  globalThis.customTypeSel = field(lastModal.body, 'thought-type');
  customTypeSel.value = '__custom'; fire(customTypeSel, 'change');
  field(lastModal.body, 'thought-type-custom').value = '伏笔';
  field(lastModal.body, 'thought-title').value = '暗河';
  field(lastModal.body, 'thought-chain').value = '';
  saveModal();
`);
assert.equal(run('g1.blocks[g1.blocks.length - 1].type'), '伏笔');
assert.equal(run('g1.blocks[g1.blocks.length - 1].title'), '暗河');
assert.equal(run("textOf(blocks(canvas2).find(n => n.dataset.block === g1.blocks[g1.blocks.length - 1].id)).includes('伏笔')"), true);
run(`
  globalThis.customBlock = g1.blocks[g1.blocks.length - 1];
  globalThis.customNode = blocks(canvas2).find(n => n.dataset.block === customBlock.id);
  fire(customNode, 'dblclick', { stopPropagation(){} });
`);
assert.equal(run('lastModal.title'), run("i18n.t('thought.edit_block')"));
run(`
  globalThis.editTypeSel = field(lastModal.body, 'thought-type');
  editTypeSel.value = '__custom'; fire(editTypeSel, 'change');
  field(lastModal.body, 'thought-type-custom').value = '暗线';
  saveModal();
`);
assert.equal(run('customBlock.type'), '暗线', '编辑时也能自由填写类型');
run(`
  globalThis.customInfo = byClass(canvas2, 'thought-info')[0];
  buttons(customInfo, i18n.t('thought.insert_record'))[0].props.onclick();
`);
assert.equal(run('field(lastModal.body, "thought-type")'), run('undefined'), '插入时固定为设定条目');
run(`
  field(lastModal.body, 'thought-record').value = 'ch_shen';
  saveModal();
`);
assert.equal(run('thoughtChildren(g1, customBlock.id).length'), 1, '自定义类型积木也能插入设定');
assert.equal(run('thoughtBlockMeta(customBlock).typeLabel'), '暗线');
run('thoughtRemoveBlock(g1, customBlock.id);');

// ── 4. 关联模式：积木↔积木、积木组↔积木组、重复拒绝、编辑与取消 ──
run(`
  clear(canvas);
  globalThis.canvas3 = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
  byClass(canvas3, 'thought-link-btn')[0].props.onclick({});
  fire(blocks(canvas3).find(n => n.dataset.block === event.id), 'click', { stopPropagation(){} });
  fire(blocks(canvas3).find(n => n.dataset.block === constraint.id), 'click', { stopPropagation(){} });
`);
assert.equal(run('lastModal.title'), run("i18n.t('thought.edge_create')"));
run(`
  globalThis.edgeType = field(lastModal.body, 'thought-edge-type');
  globalThis.edgeDir = field(lastModal.body, 'thought-edge-direction');
  edgeType.value = '呼应'; edgeDir.value = 'both';
  globalThis.edgesBefore = g1.edges.length;
  saveModal();
`);
assert.equal(run('g1.edges.length'), run('edgesBefore') + 1);
assert.equal(run("g1.edges.some(e => e.type === '呼应' && e.directed === false && ((e.from === event.id && e.to === constraint.id) || (e.from === constraint.id && e.to === event.id)))"), true);
assert.equal(run("Object.values(state.ui.thoughtViews).some(v => v.linking)"), false, '关联后退出关联模式');

// 同样的无向关联（端点顺序反过来）被拒绝
run(`
  clear(canvas);
  canvas3 = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
  byClass(canvas3, 'thought-link-btn')[0].props.onclick({});
  fire(blocks(canvas3).find(n => n.dataset.block === constraint.id), 'click', { stopPropagation(){} });
  fire(blocks(canvas3).find(n => n.dataset.block === event.id), 'click', { stopPropagation(){} });
  edgeType = field(lastModal.body, 'thought-edge-type');
  edgeDir = field(lastModal.body, 'thought-edge-direction');
  edgeType.value = '呼应'; edgeDir.value = 'both';
  globalThis.dupCount = g1.edges.length;
  saveModal();
`);
assert.equal(run('g1.edges.length'), run('dupCount'), '重复关联不加入');
assert.equal(run('toasts[toasts.length - 1].text'), run("i18n.t('thought.edge_duplicate')"));

// 积木组之间的关联：点两个组的把手
run(`
  clear(canvas);
  canvas3 = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
  byClass(canvas3, 'thought-link-btn')[0].props.onclick({});
  fire(handles(canvas3).find(n => n.dataset.chain === chain2.id), 'click', { stopPropagation(){} });
  fire(handles(canvas3).find(n => n.dataset.chain === chain1.id), 'click', { stopPropagation(){} });
  edgeType = field(lastModal.body, 'thought-edge-type');
  edgeDir = field(lastModal.body, 'thought-edge-direction');
  edgeType.value = '组关联'; edgeDir.value = 'out';
  saveModal();
`);
assert.equal(run("g1.edges.some(e => e.fromType === 'chain' && e.from === chain2.id && e.toType === 'chain' && e.to === chain1.id && e.type === '组关联')"), true, '积木组之间也能创建关联');

// 右键关联 → 取消关联
run(`
  clear(canvas);
  canvas3 = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
  globalThis.chainEdge = links(canvas3).find(n => n.dataset.fromType === 'chain' && n.dataset.from === chain2.id && n.dataset.to === chain1.id);
  fire(chainEdge, 'contextmenu', { preventDefault(){}, stopPropagation(){}, clientX: 10, clientY: 10 });
`);
assert.deepEqual(run('lastMenu.map(i => i.label)'), run("[i18n.t('thought.edge_edit'), i18n.t('thought.unlink')]"));
run(`
  globalThis.edgeCountBeforeUnlink = g1.edges.length;
  lastMenu.find(i => i.label === i18n.t('thought.unlink')).run();
`);
assert.equal(run('g1.edges.length'), run('edgeCountBeforeUnlink') - 1);
assert.equal(run('g1.edges.some(e => e.type === "组关联")'), false);
console.log('PASS: 积木/积木组关联、重复拒绝、编辑入口与取消关联');

// ── 5. 右键删除积木 / 删除积木组 ───────────────────────────
run(`
  clear(canvas);
  canvas3 = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
  globalThis.menuBlock = blocks(canvas3).find(n => n.dataset.block === event.id);
  fire(menuBlock, 'contextmenu', { preventDefault(){}, stopPropagation(){}, clientX: 10, clientY: 10 });
`);
assert.equal(run("lastMenu.map(i => i.label).includes(i18n.t('thought.delete_block'))"), true);
assert.equal(run("lastMenu.map(i => i.label).includes(i18n.t('thought.insert_record'))"), true, '任何顶层积木都能插入设定');
run(`
  globalThis.edgesBeforeDelete = g1.edges.length;
  lastMenu.find(i => i.label === i18n.t('thought.delete_block')).run();
`);
assert.equal(run('g1.blocks.some(b => b.id === event.id)'), false, '积木被删掉');
assert.equal(run('g1.edges.length < edgesBeforeDelete'), true, '删积木连带删关联');
assert.equal(run('toasts[toasts.length - 1].text'), run("i18n.t('thought.block_deleted')"));

// 场景删除确认：复述场景内的设定数量；删除后子设定一起消失
run(`
  clear(canvas);
  canvas3 = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
  globalThis.firstScene = g1.blocks.find(b => b.type === 'scene');
  globalThis.firstSceneChildren = thoughtChildren(g1, firstScene.id).length;
  fire(blocks(canvas3).find(n => n.dataset.block === firstScene.id), 'contextmenu', { preventDefault(){}, stopPropagation(){}, clientX: 10, clientY: 10 });
  lastMenu.find(i => i.label === i18n.t('thought.delete_block')).run();
`);
assert.equal(run('lastConfirm.text.includes(String(firstSceneChildren))'), true, '确认框复述场景内条目数');
assert.equal(run('g1.blocks.some(b => b.id === firstScene.id)'), false);
assert.equal(run('g1.blocks.some(b => b.parent === firstScene.id)'), false, '场景内的设定积木一起移除');

// 删除积木组：组里的积木与关联一起移除
run(`
  clear(canvas);
  canvas3 = thoughtCanvas(g1, { onChange: () => { changes += 1; } });
  globalThis.menuHandle = handles(canvas3).find(n => n.dataset.chain === chain2.id);
  fire(menuHandle, 'contextmenu', { preventDefault(){}, stopPropagation(){}, clientX: 10, clientY: 10 });
  lastMenu.find(i => i.label === i18n.t('thought.delete_group')).run();
`);
assert.equal(run('g1.chains.some(c => c.id === chain2.id)'), false);
assert.equal(run('g1.blocks.some(b => b.id === constraint.id)'), false, '组里的积木一起移除');
assert.equal(run("toasts[toasts.length - 1].text"), run("i18n.t('thought.group_deleted')"));
console.log('PASS: 积木与积木组右键删除');

// ── 6. 吸附：对齐高亮、松手拼合、四个方向 ─────────────────
run(`
  globalThis.gsnap = thoughtCreateGraph({ name: '拼装演练' });
  globalThis.snapA = thoughtAddBlock(gsnap, { type: 'event', title: '甲', text: '' });
  globalThis.snapB = thoughtAddBlock(gsnap, { type: 'event', title: '乙', text: '' });
  globalThis.snapCanvas = thoughtCanvas(gsnap, { onChange: () => { changes += 1; } });
`);
assert.equal(run('snapA.x'), 48);
assert.equal(run('snapB.x'), 48);
assert.equal(run('snapB.y'), run('snapA.y + 104 + 96'), '新积木组排在下方');
run(`
  globalThis.snapBNode = blocks(snapCanvas).filter(n => n.dataset.block === snapB.id)[0];
  fire(snapBNode, 'pointerdown', { pointerId: 2, button: 0, clientX: 100, clientY: 100, stopPropagation(){} });
  fire(snapBNode, 'pointermove', { pointerId: 2, clientX: 100, clientY: 24, stopPropagation(){} });
`);
assert.equal(run('Math.round(snapB.y)'), run('snapA.y + 104 + 20'), '松手前停在候选位置');
assert.equal(run("String(snapBNode.attrs.class).split(' ').includes('dock-top')"), true, '下方积木的顶边高亮');
assert.equal(run("String(blocks(snapCanvas).filter(n => n.dataset.block === snapA.id)[0].attrs.class).split(' ').includes('dock-bottom')"), true, '目标积木底边高亮');
run("fire(snapBNode, 'pointerup', { pointerId: 2, clientX: 100, clientY: 24 });");
assert.equal(run('gsnap.chains.length'), 1, '松手自动拼合');
assert.equal(run('snapB.y'), run('snapA.y + 104'), '下边与上边贴合');
assert.equal(run('thoughtChainOf(gsnap, snapA.id).blocks.includes(snapB.id)'), true);
run(`
  globalThis.snapC = thoughtAddBlock(gsnap, { type: 'event', title: '丙', text: '' });
  clear(snapCanvas);
  globalThis.snapCanvas = thoughtCanvas(gsnap, { onChange: () => { changes += 1; } });
  globalThis.snapCNode = blocks(snapCanvas).filter(n => n.dataset.block === snapC.id)[0];
  fire(snapCNode, 'pointerdown', { pointerId: 3, button: 0, clientX: 100, clientY: 400, stopPropagation(){} });
  fire(snapCNode, 'pointermove', { pointerId: 3, clientX: 340, clientY: 96, stopPropagation(){} });
`);
assert.equal(run("String(snapCNode.attrs.class).split(' ').includes('dock-left')"), true, '右边相拼时积木左边高亮');
assert.equal(run("String(blocks(snapCanvas).filter(n => n.dataset.block === snapA.id)[0].attrs.class).split(' ').includes('dock-right')"), true, '目标积木右边高亮');
run("fire(snapCNode, 'pointerup', { pointerId: 3, clientX: 340, clientY: 96 });");
assert.equal(run('gsnap.chains.length'), 1);
assert.equal(run('snapC.x'), run('snapA.x + 240'), '左边与右边贴合');
assert.equal(run('snapC.y'), run('snapA.y'));

// 四个方向都能识别；用改坐标的方式逐个验证，避免依赖鼠标像素。
run(`
  globalThis.gsdir = thoughtCreateGraph({ name: '方向演练' });
  globalThis.dirA = thoughtAddBlock(gsdir, { type: 'event', title: '甲', text: '' });
  globalThis.dirB = thoughtAddBlock(gsdir, { type: 'event', title: '乙', text: '' });
  globalThis.dirChain = thoughtChainOf(gsdir, dirB.id).id;
  globalThis.dir = (x, y) => {
    dirB.x = x; dirB.y = y;
    return thoughtFindSnap(gsdir, dirChain);
  };
`);
const dirChecks = [
  ['右边接左边', 48 + 240 + 10, 64 + 5, 'left', 'right'],
  ['左边接右边', 48 - 240 - 10, 64 + 5, 'right', 'left'],
  ['下边接上边', 48 + 5, 64 + 104 + 10, 'top', 'bottom'],
  ['上边接下边', 48 + 5, 64 - 104 - 10, 'bottom', 'top']
];
for (const [label, x, y, side, targetSide] of dirChecks) {
  run('globalThis.dirSnap = dir(' + x + ', ' + y + ')');
  assert.equal(run('dirSnap && dirSnap.side'), side, label);
  assert.equal(run('dirSnap && dirSnap.targetSide'), targetSide, label);
  assert.equal(run('dirSnap && dirSnap.targetBlockId'), run('dirA.id'), label);
}
run('thoughtDeleteGraph(gsnap.id); thoughtDeleteGraph(gsdir.id); thoughtStore().active = g1.id;');
console.log('PASS: 四边对齐高亮、松手吸附与四个方向');

// ── 7. 页面：图谱列表、新建与切换 ─────────────────────────
run(`
  globalThis.main = h('main');
  viewThoughtmap(main);
  globalThis.page = byClass(main, 'thought-page')[0];
`);
assert.notEqual(run('page'), undefined, '渲染出思维图谱页面');
assert.equal(run("byClass(page, 'thought-graph-item').length"), run('thoughtStore().graphs.length'), '列表里是全部图谱');
assert.equal(run("byClass(page, 'thought-graph-item').filter(n => String(n.props.class).includes(' on')).length"), 1);
assert.equal(run("all(main, n => n.tag === 'button' && (n.props['aria-label'] === i18n.t('thought.new_graph') || n.props.title === i18n.t('thought.new_graph'))).length >= 1"), true, '有新建入口');
assert.equal(run("state.ui.leave && state.ui.leave.view === 'thoughtmap'"), true, '离开页面把防抖修改落盘');
run(`
  all(main, n => n.tag === 'button' && n.props['aria-label'] === i18n.t('thought.new_graph'))[0].props.onclick();
  lastAsk.submit('人物弧光');
`);
assert.equal(run("thoughtStore().graphs.some(g => g.name === '人物弧光')"), true, '新建图谱写回');
assert.equal(run("byClass(page, 'thought-graph-item').length"), run('thoughtStore().graphs.length'), '列表跟着刷新');
run(`
  globalThis.other = thoughtStore().graphs.find(g => g.id !== state.db.thoughtmap.active);
  byClass(page, 'thought-graph-item').find(n => n.props['data-graph'] === other.id).props.onclick();
`);
assert.equal(run('state.db.thoughtmap.active'), run('other.id'), '点列表项切换当前图谱');
assert.equal(run("byClass(page, 'thought-graph-item').filter(n => String(n.props.class).includes(' on')).length"), 1);
console.log('PASS: 思维图谱页面的图谱列表、新建与切换');
