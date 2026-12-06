// Pure helpers behind the vertical library cards and generated covers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({ i18n: { t: key => key }, window: { addEventListener() {} } });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/novelhelper/web/core.js'), 'utf8'), context);
const run = code => vm.runInContext(code, context);

const rain = { id: 'nv_rain', title: '雨夜', author: '林默' };
const tide = { id: 'nv_tide', title: '潮声' };
const hue = item => run(`novelCoverHue(${JSON.stringify(item)})`);
const cover = item => run(`defaultNovelCover(${JSON.stringify(item)})`);

assert.equal(hue(rain), hue({ ...rain, author: '另一个人' }), 'Hue ignores editable author');
assert.equal(hue(rain), hue({ ...rain, title: '改名之后' }), 'Hue survives renaming');
assert.notEqual(hue(rain), hue(tide), 'Different works get different theme colors');
assert.ok(hue(rain) >= 0 && hue(rain) < 360, 'Hue is a valid angle');

const svg = cover(rain);
assert.ok(svg.startsWith('data:image/svg+xml;charset=utf-8,'), 'Default cover is an inline SVG');
const decoded = decodeURIComponent(svg.split(',')[1]);
assert.ok(decoded.includes('linearGradient') && decoded.includes('hsl(') && decoded.includes('<circle'), 'Cover has gradient and simple shapes');
assert.ok(!decoded.includes('雨夜'), 'User titles are not injected into the generated SVG');
assert.equal(cover(rain), cover({ ...rain }), 'Generated cover is deterministic');
assert.notEqual(cover(rain), cover(tide), 'Generated covers differ between works');

assert.equal(run(`novelCoverSource({id:'nv_1',cover:'cover-1234abcd.png'})`),
  '/api/novels/cover/nv_1/cover-1234abcd.png', 'Custom cover URL is built from id and file name');
assert.ok(run(`novelCoverSource({id:'nv_1',cover:''})`).startsWith('data:image/svg+xml'), 'No file falls back to the SVG');

const menuKeys = run(`novelMenuItems({id:'nv_1',ok:true}).map(item=>item.label)`);
assert.deepEqual(JSON.parse(JSON.stringify(menuKeys)), ['novels.rename', 'novels.delete']);
const brokenKeys = run(`novelMenuItems({id:'nv_1',ok:false}).map(item=>item.label)`);
assert.deepEqual(JSON.parse(JSON.stringify(brokenKeys)), ['novels.delete']);

console.log('PASS: deterministic generated covers, distinct themes, custom cover URLs and card context menus');
