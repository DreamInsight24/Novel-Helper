// 进入 / 返回作品的缩放动效：几何换算、来源记录、降级开关与样式挂点。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const web = path.join(__dirname, '../app/novelhelper/web');
const reduced = { value: false };
const context = vm.createContext({
  i18n: { t: key => key },
  window: { addEventListener() {}, matchMedia: () => ({ matches: reduced.value }) }
});
vm.runInContext(fs.readFileSync(path.join(web, 'core.js'), 'utf8'), context);
const run = code => vm.runInContext(code, context);
const plain = value => JSON.parse(JSON.stringify(value));

// ── 几何：比例按封面宽度比，位移让缩放后的窗口中心正好压在封面上 ──
// 主区 1200×800、左上角 (226,0)；封面 150×200、中心 (325,220) → 本地中心 (99,220)。
const geo = plain(run(`zoomGeometry({left:250,top:120,width:150,height:200},{left:226,top:0,width:1200,height:800})`));
assert.deepEqual(geo, { scale: 0.125, tx: 99 - 600, ty: 220 - 400 },
  'the window scales to the cover width and lands centred on the cover');

// 窗口中心 = 主区中心 + 位移；缩到 scale 后应与封面中心重合。
const centre = host => ({ x: host.width / 2 + geo.tx, y: host.height / 2 + geo.ty });
assert.deepEqual(centre({ width: 1200, height: 800 }), { x: 99, y: 220 }, 'translated centre equals the cover centre');

assert.equal(run(`zoomGeometry({left:0,top:0,width:20,height:27},{left:0,top:0,width:1200,height:800}).scale`), 0.1,
  'a tiny card still starts at the minimum scale');
assert.equal(run(`zoomGeometry({left:0,top:0,width:2400,height:3200},{left:0,top:0,width:1200,height:800}).scale`), 1,
  'scale never exceeds 1');
assert.deepEqual(plain(run(`zoomGeometry({left:-400,top:-400,width:150,height:200},{left:0,top:0,width:1200,height:800})`)),
  { scale: 0.125, tx: -600, ty: -400 }, 'a card scrolled out of view anchors on the nearest edge, not off the page');

assert.equal(run(`zoomGeometry({left:0,top:0,width:0,height:0},{left:0,top:0,width:1200,height:800})`), null,
  'an unmeasured card yields no animation');
assert.equal(run(`zoomGeometry({left:0,top:0,width:150,height:200},null)`), null, 'a missing main area yields no animation');
assert.equal(run(`zoomGeometry(null,{left:0,top:0,width:1200,height:800})`), null, 'a missing card yields no animation');

// ── 进入方向记的是封面矩形（手机图标），不是整张卡片 ──
const stored = run(`(() => {
  const cover = { getBoundingClientRect: () => ({ left: 10, top: 20, width: 30, height: 40 }) };
  const card = {
    querySelector: sel => (sel === '.novel-cover' ? cover : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 99, height: 99 })
  };
  return rememberZoomSource(card);
})()`);
assert.deepEqual(plain(stored), { left: 10, top: 20, width: 30, height: 40 }, 'the cover rect wins over the whole card');
assert.deepEqual(plain(run('state.ui.zoomSource')), { left: 10, top: 20, width: 30, height: 40 },
  'the rect is remembered for the next switch');

const empty = run(`rememberZoomSource({ getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }) })`);
assert.equal(empty, null, 'a zero-sized card clears the source instead of animating from (0,0)');
assert.equal(run('state.ui.zoomSource'), null, 'and the stale rect does not survive');

assert.equal(run('rememberZoomSource(null)'), null, 'no node means no source');

// ── 降级：系统要求减少动效时整段跳过 ──
assert.equal(run('zoomMotionAllowed()'), true, 'motion plays by default');
reduced.value = true;
assert.equal(run('zoomMotionAllowed()'), false, 'prefers-reduced-motion turns the whole transition off');
reduced.value = false;

// ── 样式挂点：主区的样式必须挂在类上，返回时旧主区改名也不掉样式 ──
const css = fs.readFileSync(path.join(web, 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
assert.match(html, /<main id="main" class="app-main">/, 'the main area carries the app-main class');
assert.match(css, /\.app-main\.zoom-enter\s*\{[^}]*animation:\s*nh-zoom-in/s, 'entering plays the expand animation');
assert.match(css, /\.app-main\.zoom-enter\s*\{[^}]*z-index:\s*2/s, 'the growing window sits above the held shelf');
assert.match(css, /\.zoom-hold\s*\{[^}]*position:\s*fixed[^}]*pointer-events:\s*none/s,
  'the held page is a fixed, click-through layer');
assert.match(css, /\.zoom-hold\.zoom-under\s*\{[^}]*z-index:\s*1/s, 'the held shelf stays behind the new window');
assert.match(css, /\.zoom-hold\.zoom-exit\s*\{[^}]*z-index:\s*45[^}]*animation:\s*nh-zoom-out/s,
  'the leaving page sits on top and plays the shrink animation');
assert.match(css, /@keyframes nh-zoom-in\s*\{[\s\S]*?translate\(var\(--zoom-tx[^)]*\)[\s\S]*?scale\(var\(--zoom-scale/,
  'the expand animation starts translated onto the card');
assert.match(css, /@keyframes nh-zoom-out\s*\{[\s\S]*?translate\(var\(--zoom-tx[^)]*\)[\s\S]*?scale\(var\(--zoom-scale/,
  'the shrink animation ends translated onto the card');
assert.doesNotMatch(css, /(^|\n)\s*#main[\s{,.]/, 'no rules depend on the #main id the hold renames away');

// ── 接线：进入用封面矩形，返回用留场主区 ──
const core = fs.readFileSync(path.join(web, 'core.js'), 'utf8');
assert.match(core, /rememberZoomSource\(card\);\s*switchNovel\(item\.id\)/, 'clicking a card remembers its cover');
assert.match(core, /const under = zoomSource \? holdMainForZoom\('under'\) : null;/,
  'the shelf is held as a backdrop before the novel even finishes loading');
assert.match(core, /playZoomEnter\(zoomSource, under\)/, 'switching a novel plays the expand animation over it');
assert.match(core, /const hold = held \? holdMainForZoom\(\) : null;/, 'leaving a novel holds the current page');
assert.match(core, /if \(hold\) playZoomExit\(hold\);/, 'and plays the shrink animation after the shelf renders');
assert.match(core, /function holdMainForZoom\(layer\) \{\s*if \(!zoomMotionAllowed\(\)\) return null;\s*cancelZoomExit\(\);/,
  'a new transition first drops a shrink layer that is still on screen');

console.log('PASS: 进入 / 返回作品按封面位置缩放，卡片没量到尺寸或系统要求减少动效时自动跳过');
