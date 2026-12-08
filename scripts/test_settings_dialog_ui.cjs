/*
 * Copyright (C) 2026 DreamInsight24 and NovelHelper contributors
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// Run with node scripts/test_settings_dialog_ui.cjs. No browser or user data required.
// 设置改成弹窗 + 分类、界面主题换成变量化（白天 / 黑夜）之后的守护测试：
//   1. 设置不再是右侧视图，齿轮直达弹窗；
//   2. 分类是数据，标签都是真实存在的翻译键；
//   3. 主题只靠 <html data-theme> + CSS 变量，两套主题的变量名必须对齐（加主题不会漏项）；
//   4. CSS 里选择器不再写死颜色（除节点圆内文字与实心按钮上的白字）。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'app/novelhelper/web');
// 仓库开了 core.autocrlf，工作区里可能是 CRLF：读进来先归一成 LF，按行解析才稳。
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const catalog = lang => {
  const text = read(path.join(ROOT, 'app/resources/localization', lang + '.yml'));
  const keys = new Set();
  for (const line of text.split('\n')) {
    const match = /^([a-zA-Z][\w.]*):/.exec(line);
    if (match) keys.add(match[1]);
  }
  return keys;
};

const context = vm.createContext({ i18n: { t: key => key }, window: { addEventListener() {} } });
context.document = {
  documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} } }
};
const storage = new Map();
context.localStorage = {
  getItem: key => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value))
};
for (const name of ['core', 'records', 'config']) {
  vm.runInContext(read(path.join(WEB, name + '.js')), context);
}
const run = code => vm.runInContext(code, context);
const plain = value => JSON.parse(JSON.stringify(value));

// ── 1. 设置是弹窗，不再占用右侧主区 ─────────────────────
const sources = fs.readdirSync(WEB).filter(name => name.endsWith('.js')).map(name => read(path.join(WEB, name)));
sources.forEach((source, index) => {
  assert.ok(!/go\(\s*'settings'\s*\)/.test(source), 'no JS file may navigate to a settings view any more');
  assert.ok(!/view\s*===\s*'settings'/.test(source), 'settings is not a view any more');
});
const indexHtml = read(path.join(WEB, 'index.html'));
assert.match(indexHtml, /id="settings-gear"[^>]*onclick="openSettings\(\)"/,
  'the gear opens the settings dialog directly');
assert.match(indexHtml, /localStorage\.getItem\('novelhelper\.theme'\)/,
  'the first paint reads the theme mirror so a dark user does not see a white flash');

const core = read(path.join(WEB, 'core.js'));
assert.match(core, /async function openSettings\([\s\S]{0,400}openSettingsDialog\(/, 'openSettings opens the dialog');
assert.ok(!/settings: viewAI/.test(core), 'the settings view is no longer wired into renderMain');
assert.match(read(path.join(WEB, 'config.js')), /function openSettingsDialog\(/);

// ── 2. 分类是数据，标签都是真实翻译键 ────────────────────
const tabs = plain(run('settingsTabs()'));
assert.deepEqual(tabs.map(tab => tab.id), ['appearance', 'api', 'models', 'app', 'about'],
  'categories are ordered by what people look for first');
assert.equal(run('settingsTabs().every(tab => typeof tab.build === "function")'), true,
  'every category knows how to build its pane');
assert.equal(run('settingsTabs().every(tab => typeof tab.icon === "string" && tab.icon.length > 0)'), true,
  'every category has a line icon');

const zh = catalog('zh-CN');
const en = catalog('en-US');
for (const tab of tabs) {
  assert.ok(zh.has(tab.label), 'missing zh-CN label for ' + tab.id + ': ' + tab.label);
  assert.ok(en.has(tab.label), 'missing en-US label for ' + tab.id + ': ' + tab.label);
}
for (const key of ['settings.autosave_hint', 'settings.theme_section', 'settings.theme_hint',
  'settings.backup_section', 'settings.backup_hint', 'settings.width_section']) {
  assert.ok(zh.has(key) && en.has(key), 'missing dialog copy: ' + key);
}

// ── 3. 主题：只改 <html data-theme>，值全在 CSS 变量里 ─────────
const themes = plain(run('THEMES'));
assert.deepEqual(themes.map(theme => theme.id), ['light', 'dark', 'winter'],
  'the picker offers light, dark and winter');
for (const theme of themes) {
  assert.ok(zh.has(theme.labelKey), 'missing zh-CN theme label: ' + theme.labelKey);
  assert.ok(en.has(theme.labelKey), 'missing en-US theme label: ' + theme.labelKey);
}

run(`state.db = {config: {appearance: {}}}`);
assert.equal(run('themeValue()'), 'light', 'light is the default when nothing is configured');
run(`state.db.config.appearance.theme = 'dark'`);
assert.equal(run('themeValue()'), 'dark', 'a configured theme is honoured');
run(`state.db.config.appearance.theme = 'neon'`);
assert.equal(run('themeValue()'), 'light', 'an unknown theme falls back instead of leaving the UI unstyled');
run(`state.db.config.appearance.theme = 'dark'; applyAppearance();`);
assert.equal(context.document.documentElement.dataset.theme, 'dark', 'the theme lands on the root element only');
assert.equal(storage.get('novelhelper.theme'), 'dark', 'and is mirrored for the next first paint');
run(`state.db = {config: {appearance: {theme: 'light', sidebar_width: 300}}}; applyAppearance();`);
assert.equal(context.document.documentElement.dataset.theme, 'light');
assert.equal(run('appearanceValue("sidebar_width")'), 300, 'appearance still drives the column widths');

// ── 3b. 内存里的配置没了，界面不能退回白天 ─────────────────────
// 主题是全局偏好：配置暂时读不到（还没加载完 / 某条流程把 state.db 清掉了）时，
// 宁可沿用首帧镜像，也不要整页变白并把「白天」写回镜像。
run(`state.db = {config: {appearance: {theme: 'winter'}}}; applyAppearance();`);
run(`state.db = null;`);
assert.equal(run('themeValue()'), 'winter', 'losing the config in memory must not flip the page to light');
run(`applyAppearance();`);
assert.equal(context.document.documentElement.dataset.theme, 'winter', 'and the fallback value is what gets applied');
assert.equal(storage.get('novelhelper.theme'), 'winter', 'the mirror is not overwritten with the wrong theme');
run(`state.db = {config: {appearance: {theme: 'dark'}}}; applyAppearance();`);
assert.equal(run('themeValue()'), 'dark', 'a live config still wins over the mirror');
run(`state.db = {config: {appearance: {}}};`);
assert.equal(run('themeValue()'), 'dark', 'a config without a theme keeps the last known look');
run(`state.db = {config: {appearance: {theme: 'light'}}}; applyAppearance();`);

// 删掉「当前打开的小说」时最容易踩到上面这条：只能丢小说侧数据，全局配置必须留下。
assert.ok(!/state\.db\s*=\s*null/.test(core),
  'never drop the whole db: the global config (theme, widths, api) lives in it too');
assert.match(core, /if \(wasActive\) \{\s*\n\s*state\.activeNovelId = ''[\s\S]{0,400}releaseNovelData\(\)/,
  'deleting the open novel keeps the global config and refetches the shelf-level state');
assert.match(core, /async function releaseNovelData\(\)[\s\S]{0,400}state\.db = \{ config: keptConfig \}/,
  'releaseNovelData carves the novel data out but carries config over');

// ── 4. CSS：两套主题变量名对齐，选择器里不再写死颜色 ──────────
const css = read(path.join(WEB, 'style.css'));
const block = selector => {
  const start = css.indexOf(selector + ' {');
  assert.ok(start >= 0, 'missing CSS block: ' + selector);
  return css.slice(start, css.indexOf('\n}', start));
};
// 一行里可能连着写好几个变量（--radius-sm/md/lg/xl），所以按「--名字: 值」逐个抓。
const declarations = text => [...text.matchAll(/(--[\w-]+)\s*:\s*([^;\n]+)/g)]
  .map(match => ({ name: match[1], value: match[2].trim() }));
// 颜色令牌 = 值里带颜色字面的那些；圆角、缓动、时长、栏宽这些是结构值，两套主题共用。
const colourVars = text => declarations(text)
  .filter(entry => /#|rgba?\(|hsla?\(/.test(entry.value))
  .map(entry => entry.name)
  .sort();
const LIGHT = ':root, [data-theme="light"]';
const lightVars = declarations(block(LIGHT)).map(entry => entry.name);
assert.ok(lightVars.length > 30, 'the palette is a named token set');
// 每套主题都必须把白天的颜色令牌补齐：少一个，切过去就会露出旧主题的颜色。
const themeIds = [...css.matchAll(/\[data-theme="([\w-]+)"\]\s*\{/g)].map(match => match[1]);
assert.deepEqual([...new Set(themeIds)].sort(), ['dark', 'light', 'winter'],
  'the shipped themes are light / dark / winter');
for (const id of ['dark', 'winter']) {
  assert.deepEqual(declarations(block('[data-theme="' + id + '"]')).map(entry => entry.name).sort(),
    colourVars(block(LIGHT)),
    'theme ' + id + ' must define every colour token of light, or one of them silently stays light');
}
// 主题必须能挂在任意元素上（切换过渡就是靠给自己挂目标主题的 data-theme 取色的），
// 所以调色板用 [data-theme=...] 而不是 :root[...]：加主题不用动任何选择器。
assert.match(css, /:root, \[data-theme="light"\]\s*\{/, 'the light palette applies to :root and to any scoped subtree');
assert.ok(!/:root\[data-theme=/.test(css), 'palette blocks are element-scoped, not pinned to :root');

const darkBlock = block('[data-theme="dark"]');
assert.match(darkBlock, /--bg:\s*#000000/, 'dark mode is a真 black background');
assert.match(darkBlock, /--text:\s*#f5f5f5/, 'dark mode uses white text');
assert.match(darkBlock, /color-scheme:\s*dark/, 'native widgets (scrollbars, inputs) follow the theme');
assert.match(block(LIGHT), /color-scheme:\s*light/);

// 冬雪主题：冷白底 + 霜蓝强调色（不是又一版黑白）
const winterBlock = block('[data-theme="winter"]');
assert.match(winterBlock, /--bg:\s*#e8f1fa/, 'the winter theme is a cool frost-white surface');
assert.match(winterBlock, /--accent:\s*#3f7fbf/, 'and uses an icy blue accent');
assert.notEqual(/--bg:\s*([^;]+)/.exec(winterBlock)[1].trim(), /--bg:\s*([^;]+)/.exec(block(LIGHT))[1].trim(),
  'winter must look different from the default light theme');

// 每个不带兜底的 var() 都必须在本文件里找得到定义（:root 或像 --dlg-w / --dlg-h 那样在同一条规则里声明）。
const declared = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(match => match[1]));
// 这几个由 JS 在运行时写进 <html style>，所以文件里没有声明。
const fromJs = new Set(['--rail-w', '--agent-w', '--zoom-scale', '--zoom-tx', '--zoom-ty']);
const missing = new Set();
for (const match of css.matchAll(/var\((--[\w-]+)\s*\)/g)) {
  if (!declared.has(match[1]) && !fromJs.has(match[1])) missing.add(match[1]);
}
assert.deepEqual([...missing], [], 'every var() without a fallback must be declared somewhere');

// 颜色都走变量：残留的字面色只允许出现在「白字压在实心色块上」这类地方。
const literals = [];
const lines = css.split('\n');
let ruleSelector = '';
lines.forEach((line, index) => {
  // 单行规则（`.foo { a: b; }`）与多行规则都要认到选择器：取 `{` 之前的那一段。
  if (line.includes('{')) ruleSelector = line.slice(0, line.indexOf('{') + 1);
  // 主题切换遮罩显示的是「目标主题」的底色，必须与当前主题无关，所以整块豁免。
  if (/theme-transition|theme-glyph|theme-swatch/.test(ruleSelector)) return;
  if (/^\s*--[\w-]+\s*:/.test(line)) return;             // 变量定义本身
  if (/var\([^()]*#[0-9a-fA-F]{3,8}/.test(line)) return;  // var() 里的兜底色
  const hit = /#[0-9a-fA-F]{3,8}\b/.exec(line);
  if (hit) literals.push(index + 1 + ': ' + line.trim());
});
// 允许的例外：白字压在实心色块上、关系图节点里的深色字（画在节点自带的浅色圆上）。
const allowed = literals.filter(line => !/color:\s*#fff\b|fill:\s*(#2b405c|#6b7e96|#dce7ff|white)\b|#3b6ef018|linear-gradient\(#000/.test(line));
assert.deepEqual(allowed, [], 'stray literal colours (they would not follow the theme)');

// 实心按钮用更深的 accent-solid：黑夜主题里 --accent 会调亮当文字用。
assert.match(css, /button\.primary\s*\{[^}]*background:\s*var\(--accent-solid\)/,
  'filled primary buttons use accent-solid so white text keeps its contrast');
assert.match(css, /\.theme-choice\[aria-checked=["']?true["']?\]/, 'the theme picker shows its selected state');
assert.match(css, /\.settings-body\s*\{[^}]*grid-template-columns:\s*188px/, 'settings is a two-column dialog');
// 尺寸固定：换分类时窗口不能跟着内容一涨一缩，装不下的部分由右侧面板滚。
const settingsDialog = (() => {
  const start = css.indexOf('.dialog[data-size="settings"] {');
  assert.ok(start >= 0, 'missing the settings dialog block');
  return css.slice(start, css.indexOf('\n}', start));
})();
assert.match(settingsDialog, /height:\s*min\(var\(--dlg-h\),\s*calc\(100vh - \d+px\)\)/,
  'the settings dialog has a fixed height instead of growing with its content');
assert.match(settingsDialog, /width:\s*min\(var\(--dlg-w\),\s*calc\(100vw - \d+px\)\)/,
  'and a fixed width, clamped only by the viewport');
assert.match(css, /\.settings-pane\s*\{[^}]*overflow-y:\s*auto[^}]*min-height:\s*0|\.settings-pane\s*\{[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/,
  'only the right pane scrolls (and it must be allowed to shrink for that)');

// ── 5. 主题切换的过渡：整页遮罩淡入 → 遮罩后面换色 → 淡出 ──────────
assert.match(core, /function switchTheme\(/, 'theme switching goes through one entry point');
assert.match(core, /function playThemeTransition\(/, 'the transition is its own timeline');
assert.match(read(path.join(WEB, 'config.js')), /switchTheme\(theme\.id/,
  'the theme picker animates instead of flipping instantly');
assert.match(core, /const canAnimate = [^\n]*zoomMotionAllowed\(\)[\s\S]{0,80}?applySwitch\(\)/,
  'reduced motion skips the mask and switches immediately');
assert.match(core, /if \(themeTransition\) return themeTransition;/, 'double clicks cannot stack a second mask');

// 遮罩要盖在所有东西上面（弹窗 50 / 快速跳转 70 / 提示条 80）。
const transitionZ = /#theme-transition\s*\{[^}]*z-index:\s*(\d+)/.exec(css);
assert.ok(transitionZ && Number(transitionZ[1]) > 80, 'the transition mask sits above dialogs and toasts');

// 三段时长以 JS 里的 THEME_SWAP_TIMING 为准，CSS 必须跟着它，否则淡入没完就换色。
const timing = {
  fadeIn: Number(/fadeIn:\s*(\d+)/.exec(core)[1]),
  hold: Number(/\n\s*hold:\s*(\d+)/.exec(core)[1]),
  fadeOut: Number(/fadeOut:\s*(\d+)/.exec(core)[1])
};
assert.match(css, new RegExp(`\\.theme-transition-mask\\s*\\{[^}]*transition: opacity ${timing.fadeIn}ms`),
  'the mask fades in for the same duration the timeline waits before swapping');
assert.match(css, new RegExp(`\\[data-phase="out"\\] \\.theme-transition-mask\\s*\\{[^}]*transition-duration: ${timing.fadeOut}ms`),
  'and fades out for the duration the timeline reserves');
assert.ok(timing.fadeOut > timing.fadeIn, 'fading out is slower than fading in, so the change lands softly');
// 换色必须在遮罩「盖满」之后：先 show（淡入）、再 hold（换色 + 换图标）。
assert.match(core, /dataset\.phase = 'show'[\s\S]{0,400}?applySwitch\(\);\s*\n?\s*layer\.dataset\.phase = 'hold'/,
  'the theme is swapped only once the mask covers the page');

// ── 6. 过渡与「哪两个主题」无关：A 关场 → B 开场，不枚举主题对 ──────────
// 遮罩把目标主题挂在自己身上，里面只用目标主题的变量，所以任何两个主题之间都一样。
assert.match(core, /dataset: \{ phase: 'in', theme: to \}/,
  'the mask carries the target theme on itself, so colours come from that theme');
assert.match(core, /function switchTheme\(id, applySwitch\) \{\s*\n\s*const from = themeValue\(\);/,
  'switching knows which theme it is leaving');
assert.match(core, /playThemeTransition\(from, id, commit\)/,
  'and passes both sides to the transition');
const glyphSlots = [
  /theme-transition-glyph-out[\s\S]{0,200}?dataset: \{ glyph: themeGlyphOf\(from\), theme: from \}/,
  /theme-transition-glyph-in[\s\S]{0,200}?dataset: \{ glyph: themeGlyphOf\(to\) \}/
];
glyphSlots.forEach((pattern, index) => assert.match(core, pattern,
  'the transition has a slot for the outgoing (closing) and incoming (opening) glyph #' + index));

const transitionCss = (() => {
  const start = css.indexOf('#theme-transition {');
  assert.ok(start >= 0, 'missing the transition layer');
  return css.slice(start, css.indexOf('/* ── 提示条', start));
})();
assert.match(transitionCss, /\.theme-transition-mask\s*\{[^}]*background-color:\s*var\(--bg\)/,
  'the mask uses the target theme surface, not a hard-coded colour');
assert.match(transitionCss, /\.theme-transition-glyph\s*\{[^}]*color:\s*var\(--accent\)/,
  'the glyphs take their colour from the theme they belong to');
// 不按主题对写规则：过渡里不许出现具体主题 id（那会变成 N×N）。
assert.ok(!/\[data-theme=/.test(transitionCss),
  'the transition must not branch on theme ids (that would be N×N rules)');
assert.ok(!/data-(from|to)=/.test(transitionCss), 'nor on the pair being switched');

// 每枚图形都要有关场 + 开场两组动画；加主题复用已有图形就不用再写。
const shipped = plain(run('THEMES'));
assert.deepEqual(shipped.map(theme => theme.id), ['light', 'dark', 'winter'], 'three themes ship today');
assert.ok(shipped.every(theme => typeof theme.glyph === 'string' && theme.glyph.length > 0),
  'every theme names its own glyph');
for (const glyph of new Set(shipped.map(theme => theme.glyph))) {
  assert.match(css, new RegExp(`@keyframes theme-${glyph}-close`), 'missing close animation for glyph ' + glyph);
  assert.match(css, new RegExp(`@keyframes theme-${glyph}-open`), 'missing open animation for glyph ' + glyph);
  assert.match(css, new RegExp(`theme-transition-glyph-out\\[data-glyph="${glyph}"\\][^}]*theme-${glyph}-close`),
    'the outgoing slot is bound to glyph ' + glyph + "'s close animation");
  assert.match(css, new RegExp(`theme-transition-glyph-in\\[data-glyph="${glyph}"\\][^}]*theme-${glyph}-open`),
    'the incoming slot is bound to glyph ' + glyph + "'s open animation");
}
// 图形的键是 glyph 名，不是主题 id —— 两条规则各管一半，组合数不再平方增长。
assert.ok(!/theme-transition-glyph-(out|in)\[data-theme=/.test(transitionCss),
  'glyph slots key off the glyph, not the theme id');

// 主题小样也取主题自己的颜色：加主题不用补 .theme-swatch-xxx。
assert.match(read(path.join(WEB, 'config.js')), /class: 'theme-swatch'[\s\S]{0,120}?dataset: \{ theme: theme\.id \}/,
  'the swatch carries the theme id so its palette applies');
assert.match(css, /\.theme-swatch\s*\{[^}]*linear-gradient\(135deg, var\(--bg\)[^}]*var\(--panel\)/,
  'the swatch is painted from the theme palette');
assert.ok(!/\.theme-swatch-(light|dark|winter)/.test(css), 'no per-theme swatch rules');

// 一段约 2 秒的过渡：眼睛来得及适应，不要太快。
const total = timing.fadeIn + timing.hold + timing.fadeOut;
assert.ok(total >= 1700 && total <= 2300, `the whole transition lasts about two seconds (got ${total}ms)`);

console.log('settings dialog + theme: all assertions passed');
