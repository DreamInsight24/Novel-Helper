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
assert.deepEqual(themes.map(theme => theme.id), ['light', 'dark', 'winter', 'gold'],
  'the picker offers light, dark, winter and black-gold');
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
assert.deepEqual([...new Set(themeIds)].sort(), ['dark', 'gold', 'light', 'winter'],
  'the shipped themes are light / dark / winter / gold');
for (const id of ['dark', 'winter', 'gold']) {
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

// 三段时长以 JS 里的 THEME_SWAP_TIMING 为准，CSS 必须跟着它走（用同名 --theme-* 变量），
// 否则会出现「淡入还没完就开始收场」「开场没播完就淡出」这类错位。
const timingOf = key => Number(new RegExp('\\n\\s*' + key + ':\\s*(\\d+)').exec(core)[1]);
const timing = {
  fadeIn: timingOf('fadeIn'), close: timingOf('close'),
  open: timingOf('open'), fadeOut: timingOf('fadeOut')
};
const layerCss = (() => {
  const start = css.indexOf('#theme-transition {');
  assert.ok(start >= 0, 'missing the transition layer');
  return css.slice(start, css.indexOf('\n}', start));
})();
const cssVar = name => {
  const hit = new RegExp('--' + name + ':\\s*(\\d+)ms').exec(layerCss);
  assert.ok(hit, 'missing the transition timing variable --' + name);
  return Number(hit[1]);
};
assert.equal(cssVar('theme-fade-in'), timing.fadeIn, 'the mask/glyph fade in for the timeline\'s fadeIn');
assert.equal(cssVar('theme-close'), timing.close, 'the close animation lasts the timeline\'s close');
assert.equal(cssVar('theme-open'), timing.open, 'the open animation lasts the timeline\'s open');
assert.equal(cssVar('theme-fade-out'), timing.fadeOut, 'the fade out lasts the timeline\'s fadeOut');
assert.match(css, /\.theme-transition-mask\s*\{[^}]*transition: opacity var\(--theme-fade-in\)/,
  'the mask fades in with the shared fade-in duration');
assert.match(css, /\[data-phase="out"\] \.theme-transition-mask\s*\{[^}]*transition-duration: var\(--theme-fade-out\)/,
  'and fades out with the shared fade-out duration');
assert.ok(timing.fadeOut > timing.fadeIn, 'fading out is slower than fading in, so the change lands softly');

// 图形和遮罩一起淡入：不能一出现就已经在动（那样等于「闪一下再抖」）。
assert.match(css, /\.theme-transition-glyph\s*\{[^}]*opacity: 0;[^}]*transition: opacity var\(--theme-fade-in\)/,
  'the glyph slots fade in together with the mask');
assert.match(css, /\[data-phase="show"\] \.theme-transition-glyph,[\s\S]{0,120}?\[data-phase="close"\] \.theme-transition-glyph,[\s\S]{0,120}?\[data-phase="open"\] \.theme-transition-glyph \{ opacity: 1; \}/,
  'the glyph is fully visible while the close / open animation plays');
assert.match(css, /\[data-phase="out"\] \.theme-transition-glyph \{\s*\n\s*opacity: 0; transition-duration: var\(--theme-fade-out\)/,
  'and fades out with the mask once the animation has finished');

// 时序靠动画自己的延迟排：淡入结束后才收场，收场结束后才开场。
assert.match(core, /const closeAt = THEME_SWAP_TIMING\.fadeIn;/,
  'the close animation only starts once the fade-in is done');
assert.match(core, /const openAt = closeAt \+ THEME_SWAP_TIMING\.close;/,
  'the open animation only starts once the close animation is done');
assert.match(core, /const outAt = openAt \+ THEME_SWAP_TIMING\.open;/,
  'the fade-out only starts once the open animation is done');
assert.match(core, /later\(\(\) => \{\s*\n\s*applySwitch\(\);\s*\n\s*layer\.dataset\.phase = 'open';\s*\n\s*\}, openAt\)/,
  'the theme is swapped at the exact moment the old glyph has finished closing');
assert.match(core, /dataset\.phase = 'show'[\s\S]{0,600}?dataset\.phase = 'close'[\s\S]{0,600}?applySwitch\(\)/,
  'phases run in order: fade in → close → swap');

// 关场 / 开场规则不按阶段挂（切阶段时规则失效会让动画被移除、图形弹回不透明），
// 起跑时间交给 animation-delay。
for (const slot of ['out', 'in']) {
  assert.ok(!new RegExp(`data-phase="[a-z]+"\\][^{]*\\.theme-transition-glyph-${slot}\\[data-glyph=`).test(css),
    'glyph slot "' + slot + '" must not be gated on a phase (its animation would be dropped mid-flight)');
}
const closeRule = /\.theme-transition-glyph-out\[data-glyph="(\w+)"\] \.theme-glyph \{\s*\n\s*animation: theme-\1-close var\(--theme-close\) var\(--theme-fade-in\) ease-in-out/;
const openRule = /\.theme-transition-glyph-in\[data-glyph="(\w+)"\] \.theme-glyph \{\s*\n\s*animation: theme-\1-open var\(--theme-open\) calc\(var\(--theme-fade-in\) \+ var\(--theme-close\)\)/;
assert.match(css, closeRule, 'close rules start after the fade-in (delay = --theme-fade-in)');
assert.match(css, openRule, 'open rules start after the close animation (delay = fade-in + close)');
assert.ok(!/var\(--theme-close\) var\(--theme-fade-in\) var\(--ease-out\)/.test(css),
  'close animations use ease-in-out: the steep site-wide ease-out would yank the glyph away right after the fade-in');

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
assert.match(transitionCss, /\.theme-transition-glyph\s*\{[^}]*color:\s*var\(--glyph\)/,
  'the glyphs take their colour from the theme they belong to (--glyph, not a hard-coded blue)');
assert.match(css, /--glyph:\s*#[\w]{3,8}/, 'every theme names its own glyph colour');
assert.match(transitionCss, /\.theme-transition-mask::before\s*\{[^}]*radial-gradient\([^)]*var\(--glyph\)/,
  'the glow behind the glyph uses the same colour family');
// 不按主题对写规则：过渡里不许出现具体主题 id（那会变成 N×N）。
assert.ok(!/\[data-theme=/.test(transitionCss),
  'the transition must not branch on theme ids (that would be N×N rules)');
assert.ok(!/data-(from|to)=/.test(transitionCss), 'nor on the pair being switched');

// 每枚图形都要有关场 + 开场两组动画；加主题复用已有图形就不用再写。
const shipped = plain(run('THEMES'));
assert.deepEqual(shipped.map(theme => theme.id), ['light', 'dark', 'winter', 'gold'],
  'four themes ship today');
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

// 主题选择：按钮跟着当前主题，预览只在那小格里（那格才挂目标主题的 data-theme）。
const configJs = read(path.join(WEB, 'config.js'));
assert.match(configJs, /class: 'theme-choice', role: 'radio',[\s\S]{0,400}?dataset: \{ themeId: theme\.id \}/,
  'the theme button keeps an id for aria-checked but must NOT carry data-theme');
assert.ok(!/class: 'theme-choice'[\s\S]{0,400}?dataset: \{ theme: theme\.id \}/.test(configJs),
  'the button background follows the current theme, not the previewed one (a row of black chips on a light dialog looks broken)');
assert.match(configJs, /class: 'theme-swatch', 'aria-hidden': 'true', dataset: \{ theme: theme\.id \}/,
  'the swatch is the only element that carries the previewed theme');
assert.match(configJs, /class: 'theme-swatch'[\s\S]{0,140}?themeGlyph\(themeGlyphOf\(theme\.id\)\)/,
  'the swatch also shows that theme\'s glyph on top of the two-tone background');
assert.match(css, /\.theme-swatch\s*\{[^}]*linear-gradient\(135deg, var\(--bg\) 0 58%, var\(--panel\) 58% 100%\)/,
  'the swatch stays the two-tone page / panel preview');
assert.match(css, /\.theme-swatch\s*\{[^}]*color: var\(--glyph\)/,
  'and draws the glyph in that theme\'s own glyph colour');
assert.match(css, /\.theme-swatch \.theme-glyph\s*\{[^}]*width: 17px/,
  'the glyph is scaled down to fit the chip');
assert.match(css, /\.theme-choice\s*\{[^}]*background: var\(--panel\)/,
  'buttons are painted with the current theme panel');
assert.ok(!/\.theme-choice\s*\{[^}]*color:\s*var\(--glyph\)/.test(css), 'the button text is not the previewed theme colour');
assert.ok(!/\.theme-swatch-(light|dark|winter|gold)/.test(css), 'no per-theme swatch rules');

// 小字只留一句可用信息：主题的那句提示不许再讲过渡时长之类的实现细节。
const hint = /settings\.theme_hint:\s*(.+)/.exec(read(path.join(ROOT, 'app/resources/localization/zh-CN.yml')))[1];
assert.ok(hint.trim().length <= 20, 'the theme hint must stay a short line (got ' + hint.trim().length + ' chars)');
assert.ok(!/620|900|ms|秒|过渡|收场|登场/.test(hint), 'the theme hint should not narrate the transition');

// 黑金：按钮要跟着变暗金（这件的用途之一就是验证实心按钮会不会变色）。
const goldBlock = block('[data-theme="gold"]');
const accentSolid = text => /--accent-solid:\s*(#[0-9a-fA-F]{3,8})/.exec(text)[1];
assert.notEqual(accentSolid(goldBlock), accentSolid(block(LIGHT)),
  'the gold theme recolours filled buttons');
assert.notEqual(accentSolid(goldBlock), accentSolid(darkBlock), 'and is not just another dark theme');
assert.match(goldBlock, /--bg:\s*#0d0c0a/, 'the gold theme keeps a near-black surface');
assert.match(goldBlock, /--accent:\s*#e3c368/, 'with a gold accent for text and links');
assert.match(goldBlock, /--glyph:\s*#e6c667/, 'and a gold ginkgo');
assert.match(goldBlock, /color-scheme:\s*dark/, 'native widgets follow the dark surface');
// 银杏叶：扇形叶面 + 连到底的缺口（主脉）+ 侧脉 + 叶柄。只画扇面会被看成心形。
assert.match(read(path.join(WEB, 'core.js')), /const veins = group\('glyph-veins'\);[\s\S]{0,400}?M24 38L3 17C8 4 40 4 45 17L24 38Z/,
  'the ginkgo glyph is a fan with a stem-deep notch and radiating veins');
assert.match(css, /@keyframes theme-ginkgo-close \{[\s\S]{0,200}?translateY\(18px\)/,
  'the ginkgo leaf drifts away instead of spinning');

// 一段约 2.7 秒的过渡：淡入 + 收场 + 登场 + 淡出，眼睛来得及适应，也不要拖沓。
const total = timing.fadeIn + timing.close + timing.open + timing.fadeOut;
assert.ok(total >= 2400 && total <= 3000, `the whole transition lasts about 2.7s (got ${total}ms)`);

// 太阳的重画：不再整个打转（转起来像一团乱转的刺），而是光芒收进圆盘、圆盘收小熄灭。
assert.match(css, /@keyframes theme-sun-close \{\s*\n\s*from \{ transform: scale\(1\); opacity: 1; \}/,
  'the sun closes by scaling down in place instead of spinning');
assert.ok(!/theme-sun-(close|open)[^}]*rotate\(1[0-9]{2}deg\)/.test(css),
  'the whole sun glyph must not rotate by a large angle');
assert.match(css, /@keyframes theme-sun-rays-close \{\s*\n\s*from \{ transform: scale\(1\) rotate\(0deg\); opacity: 1; \}/,
  'the rays retract into the disc (small, controlled rotation only)');
assert.match(css, /\.theme-transition-glyph-out\[data-glyph="sun"\] \.glyph-rays \{\s*\n\s*animation: theme-sun-rays-close var\(--theme-close\) var\(--theme-fade-in\)/,
  'the rays close on the same schedule as the disc');
assert.match(css, /\.theme-transition-glyph-in\[data-glyph="sun"\] \.glyph-rays \{\s*\n\s*animation: theme-sun-rays-open var\(--theme-open\) calc\(var\(--theme-fade-in\) \+ var\(--theme-close\)\)/,
  'and open on the same schedule too');
// SVG 分组默认绕 viewBox 左上角缩放，会让光芒往角落里塌——必须显式改成中心。
assert.match(css, /\.theme-transition-glyph svg g \{[^}]*transform-origin: 50% 50%/,
  'inner SVG groups scale around their centre');

console.log('settings dialog + theme: all assertions passed');
