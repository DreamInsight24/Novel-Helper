// AI 工作站的写作模式顺序：完整 → 框架 → 逻辑 → 灵感。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({ i18n: { t: key => key }, window: { addEventListener() {} } });
for (const file of ['core', 'workstation']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/' + file + '.js'), 'utf8'), context);
}
const run = code => vm.runInContext(code, context);

const order = modes => JSON.parse(run(
  `state.db = {modes:{items:${JSON.stringify(modes)}}}; JSON.stringify(workModes().map(mode => mode.id))`));

assert.deepEqual(order([
  { id: 'logic', kind: 'write' },
  { id: 'outline', kind: 'write' },
  { id: 'draft', kind: 'write' },
  { id: 'polish', kind: 'process' },
  { id: 'brainstorm', kind: 'write' }
]), ['draft', 'outline', 'logic', 'brainstorm'], 'Built-in writing modes follow draft → outline → logic → brainstorm');

assert.deepEqual(order([
  { id: 'brainstorm', kind: 'write' },
  { id: 'custom', kind: 'write', label: '自定义' },
  { id: 'draft', kind: 'write' },
  { id: 'logic', kind: 'write' },
  { id: 'outline', kind: 'write' }
]), ['draft', 'outline', 'logic', 'brainstorm', 'custom'], 'Custom modes follow the built-ins');

assert.deepEqual(order([]), ['draft', 'outline', 'logic', 'brainstorm'], 'Fallback list uses the same order');

// Sorting is display-only: the stored collection keeps its own order.
run(`state.db = {modes:{items:[{id:'logic',kind:'write'},{id:'draft',kind:'write'}]}}; workModes();`);
assert.deepEqual(JSON.parse(run(`JSON.stringify(state.db.modes.items.map(mode => mode.id))`)),
  ['logic', 'draft'], 'workModes must not reorder the saved modes');

console.log('PASS: writing modes render as draft → outline → logic → brainstorm, custom modes stay after built-ins');
