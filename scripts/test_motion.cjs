// 动效：进入 / 返回作品的缩放、切换页面的交叉淡化、弹窗与菜单的「打开」动效。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const web = path.join(__dirname, '../app/novelhelper/web');
const reduced = { value: false };
const context = vm.createContext({
  i18n: { t: key => key },
  window: { addEventListener() {}, matchMedia: () => ({ matches: reduced.value }) },
  setTimeout, clearTimeout
});
vm.runInContext(fs.readFileSync(path.join(web, 'core.js'), 'utf8'), context);
const run = code => vm.runInContext(code, context);
const plain = value => JSON.parse(JSON.stringify(value));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ═══ 进入 / 返回作品：从封面缩放 ═══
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

// 进入方向记的是封面矩形（手机图标），不是整张卡片。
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

// ═══ 切换页面：内容标识变了才交叉淡化 ═══
run(`state.view = 'home'; state.ui.contentKey = null; state.ui.text = null; state.db = null;`);
assert.equal(run('contentKey()'), 'home', 'the view id alone identifies simple pages');

run(`state.view = 'text'; state.ui.text = { path: 'output/001.txt' };`);
assert.equal(run('contentKey()'), 'text|output/001.txt', 'the opened chapter is part of the key');
run(`state.ui.text = { path: 'output/002.txt' };`);
assert.notEqual(run('contentKey()'), 'text|output/001.txt', 'switching chapter changes the key');

run(`state.view = 'writer'; state.db = { state: { workstation: { current_session: 'ws_1' } } };`);
assert.equal(run('contentKey()'), 'writer|ws_1', 'the open conversation is part of the key');
run(`state.db.state.workstation.current_session = 'ws_2';`);
assert.equal(run('contentKey()'), 'writer|ws_2', 'switching conversation changes the key');

run(`state.ui.contentKey = null; state.view = 'home';`);
assert.equal(run('viewFadeWanted()'), false, 'the first render never animates');
assert.equal(run('viewFadeWanted()'), false, 're-rendering the same content does not animate');
run(`state.view = 'settings';`);
assert.equal(run('viewFadeWanted()'), true, 'a real page switch animates');
run(`state.view = 'home';`);
assert.equal(run('viewFadeWanted({ noFade: true })'), false, 'the novel entry/exit opts out of the fade');
assert.equal(run('viewFadeWanted()'), false, 'and the key was still updated, so the next render is quiet');
run(`state.view = 'settings';`);
reduced.value = true;
assert.equal(run('viewFadeWanted()'), false, 'prefers-reduced-motion turns the fade off');
reduced.value = false;

// ═══ 同一容器里换内容：先淡出、换完再淡入 ═══
const box = run(`(() => {
  const classes = new Set();
  return {
    style: {}, dataset: {}, __painted: 0,
    classList: {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      has: name => classes.has(name)
    }
  };
})()`);
context.box = box;
const paint = `() => { box.__painted += 1; }`;

run(`fadeSwap(box, ${paint})`);
assert.equal(box.style.opacity, '0', 'the pane fades out before anything is replaced');
assert.equal(box.__painted, 0, 'the repaint is deferred until the pane is invisible');
assert.ok(box.classList.has('swap-fade'), 'the outgoing pane carries the fade-out class');

// 淡出期间再点一次：不叠第二层动画，直接换。
run(`fadeSwap(box, ${paint})`);
assert.equal(box.__painted, 1, 'a second click during the fade repaints immediately');

(async () => {
  await sleep(150);
  assert.equal(box.__painted, 2, 'the deferred repaint ran after the fade-out');
  assert.equal(box.style.opacity, '1', 'and the new content fades back in');
  assert.ok(box.classList.has('swap-fade-in'), 'the incoming pane carries the fade-in class');

  await sleep(260);
  assert.equal(box.style.opacity, '', 'the inline opacity is cleaned up');
  assert.deepEqual(box.dataset.swapping, undefined, 'and the busy flag is cleared');
  assert.ok(!box.classList.has('swap-fade') && !box.classList.has('swap-fade-in'), 'no classes are left behind');

  // 清干净之后再换一次仍然正常
  run(`fadeSwap(box, ${paint})`);
  assert.equal(box.style.opacity, '0', 'a later swap fades again');
  await sleep(150);
  assert.equal(box.__painted, 3, 'and repaints once');

  // 减少动效时直接换，不做任何等待
  reduced.value = true;
  run(`box.classList.remove('swap-fade', 'swap-fade-in'); box.style.opacity = '';`);
  run(`fadeSwap(box, ${paint})`);
  assert.equal(box.__painted, 4, 'reduced motion repaints synchronously');
  assert.equal(box.style.opacity, '', 'and never enters the fading state');
  assert.ok(!box.classList.has('swap-fade'), 'and adds no fade classes');
  reduced.value = false;

  // ═══ 样式挂点 ═══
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
  assert.match(css, /\.zoom-hold\.zoom-fade\s*\{[^}]*z-index:\s*44[^}]*animation:\s*nh-fade-out/s,
    'a page switch fades the old page out over the new one');
  const fadeFrames = css.slice(css.indexOf('@keyframes nh-fade-out'), css.indexOf('@keyframes nh-fade-out') + 120);
  assert.match(fadeFrames, /opacity:\s*1/, 'the old page starts fully visible');
  assert.match(fadeFrames, /opacity:\s*0/, 'and ends invisible');
  assert.doesNotMatch(fadeFrames, /scale|translate/, 'the page itself does not move while fading');
  assert.match(css, /\.dialog\s*\{[^}]*animation:\s*nh-dialog-in/s, 'dialogs pop up when opened');
  assert.match(css, /\.dialog\.agent-drawer\s*\{[^}]*animation:\s*nh-drawer-in/s, 'the side drawer slides in');
  assert.match(css, /\.context-menu\.pop-in\s*\{[^}]*animation:\s*nh-pop-in/s, 'context menus grow from the pointer');
  assert.match(css, /\.swap-fade\s*\{[^}]*transition:\s*opacity/s, 'panes fade instead of cutting');
  assert.match(css, /@keyframes nh-zoom-in\s*\{[\s\S]*?translate\(var\(--zoom-tx[^)]*\)[\s\S]*?scale\(var\(--zoom-scale/,
    'the expand animation starts translated onto the card');
  assert.match(css, /@keyframes nh-zoom-out\s*\{[\s\S]*?translate\(var\(--zoom-tx[^)]*\)[\s\S]*?scale\(var\(--zoom-scale/,
    'the shrink animation ends translated onto the card');
  assert.doesNotMatch(css, /(^|\n)\s*#main[\s{,.]/, 'no rules depend on the #main id the hold renames away');

  // ═══ 缩放同时淡入淡出：窗口不会「咚」地出现或消失 ═══
  // 缩放的缓动前段很快，透明度套在同一条动画上会一帧补满，所以拆成两条一起跑。
  assert.match(css, /\.app-main\.zoom-enter\s*\{[^}]*animation:\s*nh-zoom-in[^;]*,\s*nh-zoom-in-fade/s,
    'entering runs the expand and the fade-in as two animations');
  assert.match(css, /\.zoom-hold\.zoom-exit\s*\{[^}]*animation:\s*nh-zoom-out[^;]*,\s*nh-zoom-out-fade/s,
    'leaving runs the shrink and the fade-out as two animations');
  const enterFade = css.slice(css.indexOf('@keyframes nh-zoom-in-fade'), css.indexOf('@keyframes nh-zoom-in-fade') + 160);
  assert.match(enterFade, /from\s*\{\s*opacity:\s*0;?\s*\}/, 'the window starts transparent');
  assert.match(enterFade, /to\s*\{\s*opacity:\s*1;?\s*\}/, 'and ends opaque');
  const enterFullAt = Number((enterFade.match(/(\d+)%\s*\{\s*opacity:\s*1/) || [])[1]);
  assert.ok(enterFullAt > 0 && enterFullAt <= 40,
    `the fade-in finishes while the window is still small (got ${enterFullAt}%)`);
  const exitFade = css.slice(css.indexOf('@keyframes nh-zoom-out-fade'), css.indexOf('@keyframes nh-zoom-out-fade') + 160);
  assert.match(exitFade, /100%\s*\{\s*opacity:\s*0;?\s*\}/, 'the leaving window ends invisible instead of cutting out');
  const exitHoldAt = Number((exitFade.match(/0%,\s*(\d+)%\s*\{\s*opacity:\s*1/) || [])[1]);
  assert.ok(exitHoldAt > 0 && exitHoldAt <= 40,
    `the fade-out starts early enough to be seen (held opaque until ${exitHoldAt}%)`);

  // ═══ 侧栏把手是常驻控件：不能被定格层盖住 ═══
  const zIndexOf = (selector) => {
    const block = css.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{[^}]*\\}'));
    assert.ok(block, `${selector} has a rule`);
    const z = block[0].match(/z-index:\s*(\d+)/);
    assert.ok(z, `${selector} declares z-index`);
    return Number(z[1]);
  };
  const handleZ = zIndexOf('.sidebar-handle');
  assert.ok(handleZ > zIndexOf('.zoom-hold.zoom-fade'),
    `the sidebar handle paints above the page-switch fade layer (${handleZ} vs ${zIndexOf('.zoom-hold.zoom-fade')})`);
  assert.ok(handleZ > zIndexOf('.zoom-hold.zoom-exit'),
    `the sidebar handle paints above the shrink-to-cover layer (${handleZ} vs ${zIndexOf('.zoom-hold.zoom-exit')})`);
  assert.ok(handleZ < zIndexOf('#overlay-root .overlay'),
    `dialogs still cover the sidebar handle (${handleZ} < ${zIndexOf('#overlay-root .overlay')})`);

  // ═══ 接线 ═══
  const core = fs.readFileSync(path.join(web, 'core.js'), 'utf8');
  const records = fs.readFileSync(path.join(web, 'records.js'), 'utf8');
  assert.match(core, /rememberZoomSource\(card\);\s*switchNovel\(item\.id\)/, 'clicking a card remembers its cover');
  assert.match(core, /const under = zoomSource \? holdMainForZoom\('under'\) : null;/,
    'the shelf is held as a backdrop before the novel even finishes loading');
  assert.match(core, /playZoomEnter\(zoomSource, under\)/, 'switching a novel plays the expand animation over it');
  assert.match(core, /const hold = held \? holdMainForZoom\(\) : null;/, 'leaving a novel holds the current page');
  assert.match(core, /if \(hold\) playZoomExit\(hold\);/, 'and plays the shrink animation after the shelf renders');
  assert.match(core, /function holdMainForZoom\(layer\) \{\s*if \(!zoomMotionAllowed\(\)\) return null;\s*cancelZoomExit\(\);/,
    'a new transition first drops a shrink layer that is still on screen');
  assert.match(core, /const hold = viewFadeWanted\(opts\) \? holdMainForZoom\('fade'\) : null;/,
    'renderMain cross-fades when the shown content changes');
  assert.match(core, /if \(hold\) playFadeOut\(hold\);/, 'and starts the fade after the new page is rendered');
  assert.match(core, /renderMain\(\{ noFade: !!hold \}\);/, 'the novel exit uses its own zoom instead of the fade');
  assert.match(core, /renderMain\(\{ noFade: true \}\)/, 'the novel entry uses its own zoom instead of the fade');
  assert.match(records, /fadeSwap\(editBox,\s*drawEditor\)/, 'picking another record fades the editor pane');

  console.log('PASS: 进入/返回按封面缩放，切换页面与换记录交叉淡化，弹窗与右键菜单有打开动效');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
