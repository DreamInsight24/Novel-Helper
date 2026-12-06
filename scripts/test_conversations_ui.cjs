// AI 工作站内的对话列表：跟工作站同屏，选中一条后还能继续选别的。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({
  i18n: { t: (key, params) => key + (params ? ' ' + JSON.stringify(params) : ''), apply() {} },
  window: { addEventListener() {} },
  document: { querySelector: () => null, createElement: () => ({}) },
  setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame() {},
  console
});
for (const file of ['core', 'workstation']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/' + file + '.js'), 'utf8'), context);
}
const run = code => vm.runInContext(code, context);

run(`
  h = (tag, props, ...children) => ({
    tag, props: props || {},
    children: children.flat(Infinity).filter(child => child != null && child !== false),
    appendChild(node) { this.children.push(node); return node; }
  });
  touch = () => {};
  toast = text => { (globalThis.toasts = globalThis.toasts || []).push(text); };
  flushPendingSaves = async () => {};
  renderMain = () => {};
  globalThis.goCalls = [];
  go = view => { goCalls.push({ view, switching: state.ui.wsSwitching }); };
  api = async (pathname, opts) => {
    if (pathname === '/api/history/current') {
      return { session: { id: opts.body.id, title: 'T2', turns: [{ output: 'out2' }] } };
    }
    throw new Error('unexpected request: ' + pathname);
  };
  state.activeNovelId = 'novel-a';
  state.ui = { currentSession: { id: 'hs_a', title: 'T1', turns: [] }, wsError: '', wsScroll: null };
  state.db = { state: { workstation: { current_session: 'hs_a', drafts: {}, prompt: '' } } };
  wsState();
  state.ui.wsHistory = { novel: 'novel-a', items: [
    { id: 'hs_a', title: 'T1', turns: 1, current: true },
    { id: 'hs_b', title: 'T2', turns: 2 }
  ] };
  globalThis.walk = node => [node, ...(node.children || []).flatMap(child =>
    child && typeof child === 'object' && child.tag ? walk(child) : [])];
  globalThis.find = (node, predicate) => walk(node).find(predicate);
  globalThis.rail = () => agentConversations(false);
`);

// 1. 对话列表不再挂在全局侧栏里：它是工作站页面的一部分。
assert.equal(run("NOVEL_NAV.some(entry => entry.history)"), false, 'Sidebar has no conversation group');
assert.equal(run("typeof renderWorkstationHistory"), 'undefined', 'Sidebar conversation list is removed');
assert.equal(run("renderNav.toString().includes('renderWorkstationHistory')"), false);

// 2. The rail renders the saved conversations and marks the current one.
run(`
  globalThis.railNode = rail();
  globalThis.rows = walk(railNode).filter(node => String(node.props.class || '').includes('agent-conversation-row'));
`);
assert.equal(run("railNode.tag"), 'aside');
assert.equal(run("railNode.props.id"), 'agent-conversations');
assert.equal(run("rows.length"), 2);
assert.equal(run("rows[0].props.class.includes('active')"), true);
assert.equal(run("rows[1].props.class.includes('active')"), false);
assert.equal(run("rows[0].children[0].props['aria-current']"), 'true');
assert.equal(run("rows[1].children[0].props['aria-current']"), null);
console.log('PASS: the conversation list lives inside the workstation and marks the current session');

(async () => {
  // 3. Switching works and the list is not left disabled: the guard is cleared before redraw.
  await run("switchWorkstationSession('hs_b')");
  assert.deepEqual(JSON.parse(run("JSON.stringify(goCalls)")), [{ view: 'writer', switching: false }],
    'The redraw happens after the switching flag is cleared');
  assert.equal(run('state.ui.wsSwitching'), false);
  assert.equal(run("wsState().current_session"), 'hs_b');
  assert.equal(run("state.ui.currentSession.id"), 'hs_b');
  assert.equal(run("wsState().output"), 'out2');

  // 4. A second switch still works (the reported bug: one selection locked the list).
  await run("switchWorkstationSession('hs_a')");
  assert.equal(run("wsState().current_session"), 'hs_a');
  assert.equal(run("state.ui.currentSession.id"), 'hs_a');
  assert.equal(run('goCalls.length'), 2);

  // 5. The new current row is the active one; no row is disabled.
  run(`
    globalThis.railNode = rail();
    globalThis.rows = walk(railNode).filter(node => String(node.props.class || '').includes('agent-conversation-row'));
  `);
  assert.equal(run("rows[0].props.class.includes('active')"), true);
  assert.equal(run("rows[1].props.class.includes('active')"), false);
  assert.equal(run("rows.every(row => !row.children[0].props.disabled)"), true);
  assert.equal(run("rows.every(row => !row.children[1].props.disabled)"), true);
  console.log('PASS: selecting one conversation no longer locks the others');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
