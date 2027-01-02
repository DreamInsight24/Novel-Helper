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

/* NovelHelper —— 基础工具 / 全局状态 / 路由 */
'use strict';

// ═══════════════════════════════════════════
// DOM 与网络
// ═══════════════════════════════════════════
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
      else el.setAttribute(k, v);
    }
  }
  appendKids(el, kids);
  i18n.apply(el);
  return el;
}

function appendKids(el, kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) appendKids(el, k);
    else if (k instanceof Node) el.appendChild(k);
    else el.appendChild(document.createTextNode(String(k)));
  }
}

function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

/** 提示条：成功 3.2s、失败 8s，可手动关闭，可带一个动作按钮（如「重试」「撤销」）。 */
function toast(msg, kind, opts) {
  const root = document.getElementById('toast-root');
  if (!root) return null;
  opts = opts || {};
  const isError = kind === 'err';
  // 输入栏贴着窗口底部时（AI 工作站 / 稿件处理的 AI 对话），提示条抬到它上方，
  // 别把「开始生成 / 开始改写」盖住。
  const composer = document.querySelector('.agent-compose-wrap, .manuscript-agent-compose');
  let lift = 0;
  if (composer && typeof composer.getBoundingClientRect === 'function') {
    const rect = composer.getBoundingClientRect();
    const viewport = window.innerHeight || 0;
    if (rect.top < viewport && rect.bottom > viewport - 240) {
      lift = Math.max(0, Math.round(viewport - rect.top + 12));
    }
  }
  root.style.bottom = lift ? lift + 'px' : '';
  const node = h('div', { class: 'toast ' + (kind || ''), role: isError ? 'alert' : 'status' },
    h('span', { class: 'toast-text', text: msg }));
  let timer = null;
  function dismiss() {
    clearTimeout(timer);
    if (!node.isConnected) return;
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 180);
  }
  if (opts.action) {
    node.appendChild(h('button', {
      class: 'toast-action', text: opts.action.label,
      onclick: () => { dismiss(); opts.action.onClick(); }
    }));
  }
  node.appendChild(h('button', {
    class: 'toast-close', text: '×', title: i18n.t('common.close'),
    'aria-label': i18n.t('common.close'), onclick: dismiss
  }));
  root.appendChild(node);
  const ttl = opts.duration || (isError ? 8000 : 3200);
  timer = setTimeout(dismiss, ttl);
  // 悬停暂停计时，给用户读完和点按钮的时间。
  node.addEventListener('mouseenter', () => clearTimeout(timer));
  node.addEventListener('mouseleave', () => { timer = setTimeout(dismiss, 1600); });
  return { dismiss };
}

let statusTimer = null;
/** 侧栏状态：保存类状态 4s 后回落「就绪」，避免长期显示旧时间戳。 */
function status(text, kind) {
  const el = document.getElementById('status-mini');
  if (!el) return;
  el.textContent = text;
  el.className = 'status-mini ' + (kind || '');
  el.title = text;
  clearTimeout(statusTimer);
  if (kind === 'ok') {
    statusTimer = setTimeout(() => {
      el.textContent = i18n.t('common.ready');
      el.className = 'status-mini';
      el.title = '';
    }, 4000);
  }
}

async function api(path, opts) {
  opts = opts || {};
  const init = { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-NovelHelper-Language': document.documentElement.lang } };
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  if (opts.signal) init.signal = opts.signal;
  const res = await fetch(path, init);
  const raw = await res.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; }
  catch (e) { data = { ok: false, error: i18n.t('errors.parse_failed'), detail: raw.slice(0, 300) }; }
  if (!res.ok || data.ok === false) {
    const msg = data.error || ('HTTP ' + res.status);
    throw new Error(data.detail ? msg + '（' + String(data.detail).slice(0, 300) + '）' : msg);
  }
  return data;
}

/** 避免页面里用 api 作为配置对象时与全局请求函数重名。 */
async function apiCall(path, opts) {
  return api(path, opts);
}

function autoGrow(el) {
  if (!el || el.tagName !== 'TEXTAREA') return;
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 420) + 'px';
}

// ═══════════════════════════════════════════
// 极简 Markdown 渲染
// ═══════════════════════════════════════════
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function mdInline(s) {
  let out = s;
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  return out;
}

function mdTable(rows) {
  const cells = rows.map(r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
  const isSep = r => /^[\s:|-]+$/.test(r);
  let html = '<table><thead><tr>' + cells[0].map(c => '<th>' + mdInline(esc(c)) + '</th>').join('') + '</tr></thead><tbody>';
  html += cells.slice(1).filter((c, i) => !isSep(rows[i + 1]))
    .map(r => '<tr>' + r.map(c => '<td>' + mdInline(esc(c)) + '</td>').join('') + '</tr>').join('');
  return html + '</tbody></table>';
}

function md(text) {
  let src = String(text == null ? '' : text);
  const blocks = [];
  src = src.replace(/```[^\n]*\n([\s\S]*?)```/g, (m, code) => {
    blocks.push(code);
    return '\u0000B' + (blocks.length - 1) + '\u0000';
  });
  const lines = esc(src).split('\n');
  let html = '', para = [], table = null;
  // 列表按缩进分层：每 2 个空格算一级，最多 4 级（子集的子集也能看出结构）。
  let lists = [];
  const flushPara = () => { if (para.length) { html += '<p>' + para.join('<br>') + '</p>'; para = []; } };
  const closeList = () => { while (lists.length) html += '</' + lists.pop().tag + '>'; };
  const flushTable = () => { if (table) { html += mdTable(table); table = null; } };
  for (const line of lines) {
    const raw = line.replace(/\t/g, '  ');
    const indent = (raw.match(/^ */) || [''])[0].length;
    const t = raw.trim();
    if (t === '') { flushPara(); closeList(); flushTable(); continue; }
    let m;
    if ((m = t.match(/^(#{1,6})\s+(.*)$/))) { flushPara(); closeList(); flushTable(); html += '<h' + m[1].length + '>' + mdInline(m[2]) + '</h' + m[1].length + '>'; continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flushPara(); closeList(); flushTable(); html += '<hr>'; continue; }
    if (t.startsWith('|') && t.endsWith('|')) { flushPara(); closeList(); (table = table || []).push(t); continue; }
    flushTable();
    const bullet = t.match(/^[-*+]\s+(.*)$/);
    if (bullet || (m = t.match(/^\d+[.)]\s+(.*)$/))) {
      const tag = bullet ? 'ul' : 'ol';
      const depth = Math.min(4, Math.floor(indent / 2));
      flushPara();
      while (lists.length && lists[lists.length - 1].depth >= depth) html += '</' + lists.pop().tag + '>';
      html += '<' + tag + '>';
      lists.push({ tag, depth });
      html += '<li>' + mdInline((bullet || m)[1]) + '</li>';
      continue;
    }
    closeList();
    para.push(mdInline(t));
  }
  flushPara(); closeList(); flushTable();
  return html.replace(/\u0000B(\d+)\u0000/g, (m, i) => '<pre>' + blocks[Number(i)] + '</pre>');
}

// ═══════════════════════════════════════════
// 弹窗
// ═══════════════════════════════════════════
/**
 * 弹窗。`opts.size` 决定宽度：confirm(440) / form(640，默认) / wide(940)。
 * 弹窗只做通用交互（Esc、Tab 循环、聚焦），不预设业务按钮。
 */
function modal(title, bodyNode, footNodes, onClose, opts) {
  opts = opts || {};
  const root = document.getElementById('overlay-root');
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') {
      const controls = Array.from(dlg.querySelectorAll('button, input, textarea, select, summary, [tabindex="0"]'))
        .filter(el => !el.disabled && el.getClientRects().length);
      const first = controls[0], last = controls[controls.length - 1];
      if (e.shiftKey && (document.activeElement === first || !dlg.contains(document.activeElement))) {
        e.preventDefault(); last?.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !dlg.contains(document.activeElement))) {
        e.preventDefault(); first?.focus();
      }
    }
  };
  let closed = false;
  // 关掉弹窗要把焦点还给打开它的那个控件（齿轮等），否则焦点落到 <body>，键盘用户会丢失位置。
  const returnFocus = document.activeElement;
  function close() {
    if (closed) return;
    closed = true; clear(root); document.removeEventListener('keydown', onKey);
    if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === 'function'
      && !root.contains(returnFocus)) {
      returnFocus.focus({ preventScroll: true });
    }
    if (onClose) onClose();
  }
  const dlg = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title,
    dataset: opts.size ? { size: opts.size } : {} },
    h('h3', { text: title }),
    bodyNode,
    footNodes ? h('div', { class: 'dlg-foot' }, footNodes) : null);
  const overlay = h('div', { class: 'overlay', onclick: e => { if (e.target === overlay) close(); } }, dlg);
  // 底部按钮默认点完就关（取消 / 关闭 / 确定 这类）；需要自己处理动作的按钮
  // 加 dataset.noclose 豁免，由它自己决定何时关。
  const foot = dlg.querySelector('.dlg-foot');
  if (foot) {
    foot.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (btn && btn.dataset.noclose === undefined) close();
    });
  }
  clear(root);
  root.appendChild(overlay);
  i18n.apply(overlay);
  document.addEventListener('keydown', onKey);
  // 调用方没指定焦点时，把焦点交给弹窗内第一个可操作元素（通常是「取消」）。
  requestAnimationFrame(() => {
    if (closed || !dlg.isConnected || dlg.contains(document.activeElement)) return;
    const target = dlg.querySelector('.dlg-foot button:not(.primary)') ||
      dlg.querySelector('input, textarea, select, button');
    target?.focus({ preventScroll: true });
  });
  return { close, dlg };
}

/** 确认弹窗：替代原生 confirm；确认按钮要复述后果（如「删除人物」）。 */
function confirmDialog(title, text, onYes, opts) {
  opts = opts || {};
  const m = modal(title, h('div', { class: 'small' }, text), [
    h('button', { text: i18n.t('common.cancel'), onclick: () => m.close() }),
    h('button', {
      class: 'primary' + (opts.danger ? ' danger-solid' : ''),
      text: opts.confirmLabel || i18n.t('common.confirm'),
      dataset: { noclose: '1' },
      onclick: () => { m.close(); onYes(); }
    })
  ], null, { size: 'confirm' });
  m.dlg.querySelector('.dlg-foot button:not(.primary)')?.focus();
  return m;
}

/** 小输入框弹窗：替代原生 prompt，样式统一、回车即确认。 */
function askDialog(title, label, defaultValue, onSubmit) {
  const input = h('input', { type: 'text', value: defaultValue == null ? '' : String(defaultValue) });
  const submit = () => { const v = input.value; m.close(); onSubmit(v); };
  const m = modal(title, h('div', null,
    h('div', { class: 'field' }, h('label', { text: label || i18n.t('common.name') }), input)), [
    h('button', { text: i18n.t('common.cancel'), onclick: () => m.close() }),
    h('button', { class: 'primary', text: i18n.t('common.confirm'), dataset: { noclose: '1' }, onclick: submit })
  ], null, { size: 'confirm' });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  input.focus();
  input.select();
  return m;
}

// ═══════════════════════════════════════════
// 右键菜单
// ═══════════════════════════════════════════
let appContextMenu = null;
function closeContextMenu() {
  if (!appContextMenu) return;
  appContextMenu.remove();
  appContextMenu = null;
}
/** Lightweight menu shared by chapter/setting navigation. Items: {label, run, danger}. */
function contextMenu(items, event) {
  closeContextMenu();
  const menu = h('div', { class: 'context-menu relation-context-menu pop-in', role: 'menu' });
  items.forEach(item => menu.appendChild(h('button', {
    type: 'button', role: 'menuitem', class: item.danger ? 'danger' : '', text: item.label,
    onclick: () => { closeContextMenu(); item.run(); }
  })));
  document.body.appendChild(menu);
  const width = 184, height = items.length * 38 + 10;
  const left = Math.max(8, Math.min(event.clientX, (window.innerWidth || 1024) - width - 8));
  const top = Math.max(8, Math.min(event.clientY, (window.innerHeight || 768) - height - 8));
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  // 从点下去的位置长出来，而不是在固定中心冒出来。
  menu.style.transformOrigin = Math.max(0, event.clientX - left) + 'px ' +
    Math.max(0, event.clientY - top) + 'px';
  appContextMenu = menu;
  menu.addEventListener('pointerdown', e => e.stopPropagation());
  setTimeout(() => {
    document.addEventListener('pointerdown', event => {
      if (!menu.contains(event.target)) closeContextMenu();
    }, { once: true });
  }, 0);
  return menu;
}

function pickDialog(title, options, onPick) {
  const list = h('div', { class: 'list scroll' }, options.map(opt =>
    h('div', { class: 'list-item', onclick: () => { m.close(); onPick(opt.value); } },
      h('div', { class: 'name', text: opt.label }),
      opt.meta ? h('div', { class: 'meta', text: opt.meta }) : null)));
  const m = modal(title, list, [h('button', { text: i18n.t('common.cancel'), onclick: () => m.close() })]);
}

// ═══════════════════════════════════════════
// 全局状态
// ═══════════════════════════════════════════
const state = {
  db: null,
  sources: [],
  chapters: [],
  io: { files: [] },
  providers: [],
  default_modes: [],
  efforts: [],
  debug: false,
  runtime_root: '',
  log_file: '',
  paths: {},
  novels: [],
  activeNovelId: '',
  view: 'home',
  level: 'home',
  configMeta: null,
  switchingNovel: false,
  ui: { navLevel: null, zoomSource: null, contentKey: null },
  sel: {}
};

function collItems(name) {
  if (!state.db || !state.db[name]) return [];
  return state.db[name].items || [];
}


function findById(name, id) { return collItems(name).find(r => r.id === id) || null; }

function presetsOf(name) {
  const schema = (state.db && state.db.schema) || {};
  return ((schema[name] || {}).elements) || [];
}

function sectionDefs(includeHidden) {
  const raw = ((state.db || {}).sections || {}).items || [];
  return raw.filter(s => s && s.key && (includeHidden || s.on !== false));
}

/** Navigation preferences use the existing sections collection; record formats stay intact. */
const WORLD_MAX_DEPTH = 4;
const SETTING_BASE_KEYS = ['species', 'magic', 'places', 'history', 'economy', 'rules', 'religion'];

function settingEntries(includeHidden) {
  const prefs = ((state.db || {}).sections || {}).builtins || {};
  const builtin = (id, coll, label, desc) => {
    const saved = prefs[id] || {};
    return { id, coll, label: saved.label || label, desc: saved.desc || desc || '', builtin: true,
      on: saved.on === undefined ? true : saved.on !== false };
  };
  const sections = sectionDefs(true).map(sec => ({
    id: 'section_' + sec.key, coll: 'section_' + sec.key, section: sec,
    label: sec.key === 'world' && ['世界观', 'Worldview'].includes(sec.label)
      ? i18n.t('nav.world_setting') : (sec.label || sec.key),
    desc: sec.desc || '',
    // Each section owns its visibility; expansion defaults only affect new novels.
    on: sec.on !== false
  }));
  const world = sections.find(entry => entry.id === 'section_world');
  const baseSections = sections
    .filter(entry => entry !== world && SETTING_BASE_KEYS.includes(entry.section.key))
    .sort((a, b) => SETTING_BASE_KEYS.indexOf(a.section.key) - SETTING_BASE_KEYS.indexOf(b.section.key));
  const customSections = sections.filter(entry => entry !== world && !SETTING_BASE_KEYS.includes(entry.section.key));

  const entries = [];
  const add = (entry, parent = null) => {
    if (!entry) return;
    entry.parent = parent;
    entry.depth = parent ? 1 : 0;
    entries.push(entry);
  };
  add(builtin('characters', 'characters', i18n.t('nav.characters'), i18n.t('collections.characters.desc')));
  add(builtin('inventory', null, i18n.t('nav.inventory'), i18n.t('inventory.page_desc')), 'characters');
  if (world) add(world);
  add(builtin('world', 'worldmap', i18n.t('nav.worldmap'), i18n.t('worldmap.page_desc', { max: WORLD_MAX_DEPTH })),
    world ? 'section_world' : null);
  add(builtin('factions', 'factions', i18n.t('nav.factions'), i18n.t('collections.factions.desc')),
    world ? 'section_world' : null);
  add(builtin('items', 'items', i18n.t('nav.items'), i18n.t('collections.items.desc')));
  baseSections.forEach(entry => add(entry));
  customSections.forEach(entry => add(entry));
  add(builtin('other', 'other', i18n.t('nav.other'), i18n.t('collections.other.desc')));

  const order = (((state.db || {}).sections || {}).order || []).filter(id => id !== 'equipment');
  if (order.length) {
    const rank = id => order.includes(id) ? order.indexOf(id) : order.length - 0.5;
    entries.sort((a, b) => rank(a.id) - rank(b.id));
  }
  // Other settings is always the last entry; new sections are inserted before it.
  const other = entries.find(entry => entry.id === 'other');
  if (other) {
    entries.splice(entries.indexOf(other), 1);
    entries.push(other);
  }

  return includeHidden ? entries : entries.filter(entry => entry.on);
}

/** 统一的线性图标：单一路径、1.5px 描边、currentColor（颜色与状态交给 CSS）。
 *  strokeWidth 是 24 视图里的线宽，实际线宽 = strokeWidth × 渲染尺寸 / 24。 */
function svgIcon(pathD, size, strokeWidth) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  if (size) { svg.setAttribute('width', size); svg.setAttribute('height', size); }
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', pathD);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', String(strokeWidth || 1.5));
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

const ICONS = {
  pen: 'M4 20l4.5-1.2L20 7.3 16.7 4 5.2 15.5 4 20zM14.5 6.2l3.3 3.3',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c0-3.6 3.4-6 7.5-6s7.5 2.4 7.5 6'
};

/** 侧栏、工作站对话列表、稿件章节列表共用同一个边缘把手箭头。 */
function edgeHandleIcon() {
  // 无浏览器（测试用的假 DOM）退化成文字箭头，别让整页绘制挂掉。
  if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
    return h('span', { class: 'edge-handle-icon', 'aria-hidden': 'true', text: '‹' });
  }
  const svg = svgIcon('M14.5 6.5 9 12l5.5 5.5', 16);
  if (svg) svg.setAttribute('class', 'edge-handle-icon');
  return svg;
}

/** 作品名左边的「返回作品库」箭头：折角约 100°（比文字 < 开得多，也和边缘把手同族）。 */
function navBackIcon() {
  if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
    return h('span', { class: 'nav-novel-back-icon', 'aria-hidden': 'true', text: '‹' });
  }
  // 左臂 (9,12)→(14.5,5.5)、右臂 (9,12)→(14.5,18.5)：2·atan(6.5/5.5) ≈ 100°。
  const svg = svgIcon('M14.5 5.5 9 12l5.5 6.5', 20, 2.4);
  if (svg) svg.setAttribute('class', 'nav-novel-back-icon');
  return svg;
}

/** 界面尺寸偏好：小屏上固定宽度会把右侧工作区挤没，所以在设置里可手动调。 */
const APPEARANCE_DEFAULTS = { sidebar_width: 226, rail_width: 248, agent_width: 372 };
const APPEARANCE_LIMITS = {
  sidebar_width: [168, 420],
  rail_width: [190, 420],
  agent_width: [280, 720]
};

/** 界面主题。每个主题只描述自己：一套颜色（style.css 里的 [data-theme="id"]）和一枚图形。
 *  切换时 A 先播自己的「关场」、再独播 B 的「开场」，所以加第三、第四套主题只在这里加一行，
 *  不需要和已有主题两两配对。图形颜色也是每套主题自己的（CSS 里的 --glyph）。 */
const THEMES = [
  { id: 'light', labelKey: 'settings.theme_light', glyph: 'sun' },
  { id: 'dark', labelKey: 'settings.theme_dark', glyph: 'moon' },
  { id: 'winter', labelKey: 'settings.theme_winter', glyph: 'snowflake' },
  { id: 'gold', labelKey: 'settings.theme_gold', glyph: 'ginkgo' }
];
const THEME_DEFAULT = 'light';
/** 主题写在 config.json 里；localStorage 只是给首帧上色用的镜像：
 *  index.html 的内联脚本先按它把 data-theme 挂上，免得黑夜模式启动时闪一帧白。 */
const THEME_MIRROR_KEY = 'novelhelper.theme';

function appearanceValue(key) {
  const appearance = (state.db && state.db.config && state.db.config.appearance) || {};
  const limits = APPEARANCE_LIMITS[key] || [100, 1000];
  const raw = Number(appearance[key]);
  const value = Number.isFinite(raw) && raw > 0 ? raw : APPEARANCE_DEFAULTS[key];
  return Math.round(Math.min(limits[1], Math.max(limits[0], value)));
}

/** 首帧镜像读回来（index.html 用同一个键先上色）；取不到存储时当作没有。 */
function themeMirror() {
  try { return localStorage.getItem(THEME_MIRROR_KEY) || ''; } catch (e) { return ''; }
}

/**
 * 当前主题 id。三段取值：配置里认得出的主题 → 首帧镜像 → 白天。
 * 中间那段不是冗余：主题是全局偏好，一旦内存里的配置暂时没了（还没加载完、
 * 或者某条流程把 state.db 清掉了），光看配置就会以为用户选了白天，
 * 界面整页变白，还会把这个「白天」写回镜像，刷新都救不回来。
 * 认不出来的值也一律回落到白天，别让一份坏配置把界面留成全白字。
 */
function themeValue() {
  const appearance = (state.db && state.db.config && state.db.config.appearance) || {};
  const id = typeof appearance.theme === 'string' ? appearance.theme : '';
  if (THEMES.some(theme => theme.id === id)) return id;
  const mirror = themeMirror();
  return THEMES.some(theme => theme.id === mirror) ? mirror : THEME_DEFAULT;
}

/** 主题只改 <html data-theme>，配色全在 CSS 变量里；顺手更新首帧镜像。 */
function applyTheme() {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const id = themeValue();
  if (document.documentElement.dataset.theme !== id) document.documentElement.dataset.theme = id;
  try { localStorage.setItem(THEME_MIRROR_KEY, id); } catch (e) { /* 取不到存储时忽略 */ }
}

function applyAppearance() {
  if (typeof document === 'undefined' || !document.documentElement) return;
  applyTheme();
  const root = document.documentElement.style;
  root.setProperty('--sidebar-w', appearanceValue('sidebar_width') + 'px');
  root.setProperty('--rail-w', appearanceValue('rail_width') + 'px');
  root.setProperty('--agent-w', appearanceValue('agent_width') + 'px');
}

// ═══════════════════════════════════════════
// 主题切换的过渡：一起淡入 → 旧主题「关场」→ 换色 → 新主题「开场」→ 一起淡出
// ═══════════════════════════════════════════
/* 直接翻转太刺眼，所以整段分成三步，全在遮罩层上完成：
   ① 淡入 620ms：遮罩和图形**一起**淡入——图形不能一出现就已经在动，那样像是「闪一下再抖」；
   ② 换动画 620 + 520ms：淡入结束后旧主题的图形才开始播自己的「关场」；收场的最后一刻换主题
      （遮罩已盖满，页面换色看不见），新主题的图形紧接着播自己的「开场」；
   ③ 淡出 900ms：遮罩和图形一起淡出，露出新配色。
   共约 2.7 秒。
   关键：每个主题只描述自己（颜色 + 一枚图形 + 这套图形的关场 / 开场动画），
   切换时只做「A 的关场 → B 的开场」，所以加第三、第四套主题不用和已有主题两两配对，
   也不需要在这里枚举任何组合。三段时间与 CSS 里的 --theme-* 变量必须一致，测试会比对。 */
const THEME_SWAP_TIMING = {
  fadeIn: 620,     // 遮罩与图形一起淡入（CSS 里用 ease-in-out，起步别太快）
  close: 620,      // 淡入完成后，旧图形才开始收场（CSS 里用 animation-delay 实现）
  open: 520,       // 收场结束、换色之后，新图形登场
  fadeOut: 900,    // 遮罩与图形一起淡出
  safety: 40       // 淡出结束后再留一点余量，确保最后一帧落定再拆层
};
let themeTransition = null;

/** 某套主题用哪枚图形：只认 THEMES 里的 glyph 字段，认不出来就用太阳。 */
function themeGlyphOf(id) {
  const theme = THEMES.find(entry => entry.id === id);
  return (theme && theme.glyph) || 'sun';
}

/**
 * 主题过渡用的图形：目前三枚——太阳（白天）、月亮（黑夜）、雪花（冬雪）。
 * 只负责「长什么样」，怎么动交给 style.css 里按 data-glyph 写的关场 / 开场动画，
 * 所以加主题时可以复用已有的图形，也可以再画一枚（加两组 keyframes 即可）。
 */
function themeGlyph(kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'theme-glyph theme-glyph-' + kind);
  const group = (className) => {
    const node = document.createElementNS(ns, 'g');
    if (className) node.setAttribute('class', className);
    svg.appendChild(node);
    return node;
  };
  const stroked = (parent, tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    node.setAttribute('fill', 'none');
    node.setAttribute('stroke', 'currentColor');
    node.setAttribute('stroke-width', '1.7');
    node.setAttribute('stroke-linecap', 'round');
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    parent.appendChild(node);
  };
  if (kind === 'moon') {
    stroked(svg, 'path', { d: 'M31.5 28.6A11 11 0 1 1 18.4 10.2a9 9 0 0 0 13.1 18.4z' });
  } else if (kind === 'ginkgo') {
    // 银杏叶：扇形叶面（上缘一道圆弧）+ 中间那道缺口一直连到叶底当主脉 + 两条侧脉 + 叶柄。
    // 只画扇面会被看成心形，所以缺口必须连到底、侧脉往扇缘散开，才像银杏的平行脉。
    // 顺序是叶脉先、叶面后、叶柄最后：后画的压在上面，接缝干净。
    const veins = group('glyph-veins');
    stroked(veins, 'line', { x1: '24', y1: '35', x2: '11.5', y2: '14.5' });
    stroked(veins, 'line', { x1: '24', y1: '35', x2: '36.5', y2: '14.5' });
    stroked(veins, 'line', { x1: '24', y1: '35', x2: '24', y2: '9' });
    stroked(svg, 'path', { d: 'M24 38L3 17C8 4 40 4 45 17L24 38Z' });
    stroked(svg, 'line', { x1: '24', y1: '38', x2: '24', y2: '45' });
  } else if (kind === 'snowflake') {
    // 六条主枝 + 每条两对短分枝：先画枝干，再画分枝，都在同一组里一起转。
    const arms = group('glyph-arms');
    const radius = 15;
    for (let index = 0; index < 6; index += 1) {
      const angle = (Math.PI / 3) * index - Math.PI / 2;
      const tipX = 24 + Math.cos(angle) * radius;
      const tipY = 24 + Math.sin(angle) * radius;
      stroked(arms, 'line', { x1: 24, y1: 24, x2: tipX.toFixed(2), y2: tipY.toFixed(2) });
      for (const [position, length] of [[0.58, 5], [1, 4]]) {
        const stemX = 24 + Math.cos(angle) * radius * position;
        const stemY = 24 + Math.sin(angle) * radius * position;
        for (const side of [-0.62, 0.62]) {
          const branch = angle + side;
          stroked(arms, 'line', {
            x1: stemX.toFixed(2), y1: stemY.toFixed(2),
            x2: (stemX + Math.cos(branch) * length).toFixed(2),
            y2: (stemY + Math.sin(branch) * length).toFixed(2)
          });
        }
      }
    }
  } else {
    const rays = group('glyph-rays');
    // 八条光线：正上下左右 + 四个斜角，长短一致，转起来才不歪。
    [[24, 5, 24, 11], [24, 37, 24, 43], [5, 24, 11, 24], [37, 24, 43, 24],
      [10.6, 10.6, 14.8, 14.8], [33.2, 33.2, 37.4, 37.4],
      [10.6, 37.4, 14.8, 33.2], [33.2, 14.8, 37.4, 10.6]]
      .forEach(([x1, y1, x2, y2]) => stroked(rays, 'line', { x1, y1, x2, y2 }));
    stroked(svg, 'circle', { cx: 24, cy: 24, r: 8.5 });
  }
  return svg;
}

/**
 * 主题切换的唯一入口：带过渡地换主题（已经在过渡里就忽略，连点不会叠加遮罩）。
 * 过渡被系统「减少动效」关掉时直接换，不留遮罩。
 */
function switchTheme(id, applySwitch) {
  const from = themeValue();
  if (!THEMES.some(theme => theme.id === id) || from === id) return false;
  const commit = typeof applySwitch === 'function'
    ? applySwitch
    : () => { if (typeof commitAppearance === 'function') commitAppearance('theme', id); };
  playThemeTransition(from, id, commit);
  return true;
}

/** 遮罩时间线：加层（旧图标 + 新图标）→ 淡入 → 盖满时换色 → 停一下 → 淡出 → 拆层。 */
function playThemeTransition(from, to, applySwitch) {
  const canAnimate = typeof document !== 'undefined' && document.body && zoomMotionAllowed();
  if (!canAnimate) { applySwitch(); return null; }
  if (themeTransition) return themeTransition;   // 正在过渡：忽略连点，别套第二层
  // 遮罩层挂「目标主题」的 data-theme：遮罩底色、新图标颜色都直接取目标主题自己的变量。
  // 旧图标再单独挂「来源主题」，于是 A 用 A 的颜色收场、B 用 B 的颜色开场。
  const layer = h('div', {
    id: 'theme-transition', class: 'theme-transition', 'aria-hidden': 'true',
    dataset: { phase: 'in', theme: to }
  },
    h('div', { class: 'theme-transition-mask' }),
    h('div', { class: 'theme-transition-stage' },
      h('div', {
        class: 'theme-transition-glyph theme-transition-glyph-out',
        dataset: { glyph: themeGlyphOf(from), theme: from }
      }, themeGlyph(themeGlyphOf(from))),
      h('div', {
        class: 'theme-transition-glyph theme-transition-glyph-in',
        dataset: { glyph: themeGlyphOf(to) }
      }, themeGlyph(themeGlyphOf(to)))));
  document.body.appendChild(layer);
  // 先把「遮罩透明」这一版样式真正算出来（读一次 offsetWidth 强制一次布局），
  // 再挂 show —— 否则浏览器把「新增节点」和「改成不透明」算进同一帧，
  // 没有起始值就没有过渡，遮罩会「啪」地直接盖满。
  void layer.offsetWidth;
  layer.dataset.phase = 'show';
  const timers = [];
  const later = (fn, ms) => timers.push(setTimeout(fn, ms));
  const finish = () => {
    if (!themeTransition) return;
    timers.forEach(clearTimeout);
    layer.remove();
    themeTransition = null;
  };
  themeTransition = { layer, finish };
  // 三个阶段各落一个时间点：淡入结束播关场、关场结束换色并播开场、开场结束一起淡出。
  const closeAt = THEME_SWAP_TIMING.fadeIn;
  const openAt = closeAt + THEME_SWAP_TIMING.close;
  const outAt = openAt + THEME_SWAP_TIMING.open;
  later(() => { layer.dataset.phase = 'close'; }, closeAt);
  // 旧图形收场结束的那一刻换主题：遮罩早已盖满，用户看不到「啪」的一下。
  later(() => {
    applySwitch();
    layer.dataset.phase = 'open';
  }, openAt);
  later(() => { layer.dataset.phase = 'out'; }, outAt);
  later(finish, outAt + THEME_SWAP_TIMING.fadeOut + THEME_SWAP_TIMING.safety);
  return themeTransition;
}

/** Sliders icon reads as “settings” much more clearly than the old sun-like gear. */function settingsIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const line = (x1, y1, x2, y2) => {
    const node = document.createElementNS(ns, 'line');
    node.setAttribute('x1', x1); node.setAttribute('y1', y1);
    node.setAttribute('x2', x2); node.setAttribute('y2', y2);
    return node;
  };
  const knob = (cx, cy) => {
    const node = document.createElementNS(ns, 'circle');
    node.setAttribute('cx', cx); node.setAttribute('cy', cy);
    node.setAttribute('r', '2.2');
    return node;
  };
  svg.append(line(4, 6, 20, 6), knob(9, 6), line(4, 12, 20, 12), knob(15, 12),
    line(4, 18, 20, 18), knob(8, 18));
  return svg;
}

function settingLabel(id, fallback) {
  return settingEntries(true).find(entry => entry.id === id)?.label || fallback;
}

function isSectionView(view) {
  return typeof view === 'string' && view.indexOf('section_') === 0;
}

/** 视图 key → 集合定义（内置集合或自定义栏目都走同一套编辑器）。 */
function defFor(view) {
  if (COLLECTIONS[view]) return COLLECTIONS[view];
  if (!isSectionView(view)) return null;
  const key = view.slice('section_'.length);
  const sec = sectionDefs(true).find(s => s.key === key) || {};
  return {
    coll: view, singular: i18n.t('collections.singular_entry'), label: settingLabel(view, sec.label || key), idPrefix: 'ot',
    desc: sec.desc || i18n.t('sections.default_desc'),
    tagLabel: i18n.t('common.note'), notesLabel: i18n.t('common.field_notes'), hasCategory: true, hasContent: true
  };
}

function recordBaseName(rec) {
  if (!rec) return i18n.t('common.missing');
  return rec.name || rec.title || i18n.t('common.unnamed');
}

function recordTagText(rec) {
  return String((rec && rec.tag) || '').trim();
}

/** 供选择器 / 确认框使用的完整名称；标题只显示 recordBaseName()，避免括号占满版面。 */
function recordName(rec) {
  const base = recordBaseName(rec);
  const tag = recordTagText(rec);
  return tag ? base + '（' + tag + '）' : base;
}

function newId(prefix) { return prefix + '_' + Math.random().toString(36).slice(2, 10); }

function nowStr() { return new Date().toLocaleString(); }

/**
 * 把服务端返回的集合装进内存，并补齐结构。
 * 任何一条记录缺 elements / 指针列表都会在这里被兜住，避免整页渲染崩掉。
 */
function setDb(collections) {
  if (!collections) return;
  state.db = collections;
  state.db.sections = state.db.sections || { items: [] };
  const defs = Object.values(COLLECTIONS).concat(
    sectionDefs(true).map(sec => defFor('section_' + sec.key)).filter(Boolean));
  defs.forEach(def => {
    const bucket = state.db[def.coll];
    if (!bucket) {
      if (isSectionView(def.coll)) state.db[def.coll] = { items: [], categories: [] };
      return;
    }
    bucket.items = bucket.items || [];
    bucket.items.forEach(rec => {
      if (!Array.isArray(rec.elements)) rec.elements = [];
      if (def.hasInventory) {
        if (!Array.isArray(rec.inventory)) rec.inventory = [];
        if (!Array.isArray(rec.equipment)) rec.equipment = [];
      }
      if (def.hasMembers && !Array.isArray(rec.members)) rec.members = [];
    });
  });
  const world = state.db.worldmap;
  if (world) { world.cells = world.cells || {}; world.regions = world.regions || {}; }
  state.db.state = state.db.state || {};
  state.db.state.workstation = state.db.state.workstation || {};
  state.db.schema = state.db.schema || {};
  state.db.history = state.db.history || { items: [], current: '' };
}

// ═══════════════════════════════════════════
// 保存（防抖）
// ═══════════════════════════════════════════
const saveTimers = {};

function touch(coll, quiet) {
  if (coll === 'config' && typeof refreshRestoreButton === 'function') refreshRestoreButton();
  if (!quiet) status(i18n.t('common.saving'), 'busy');
  clearTimeout(saveTimers[coll]);
  saveTimers[coll] = setTimeout(async () => {
    saveTimers[coll] = null;
    try {
      if (coll === 'config') await persistConfig();
      else await api('/api/collections/' + coll, { method: 'POST', body: { data: state.db[coll] } });
      if (!quiet) status(i18n.t('common.saved_at', { time: new Date().toLocaleTimeString() }), 'ok');
    } catch (e) {
      status(i18n.t('common.save_failed'), 'err');
      toast(i18n.t('common.save_failed_reason', { reason: e.message }), 'err');
    }
  }, 500);
}

async function saveNow(coll) {
  clearTimeout(saveTimers[coll]);
  saveTimers[coll] = null;
  if (coll === 'config') await persistConfig();
  else await api('/api/collections/' + coll, { method: 'POST', body: { data: state.db[coll] } });
  status(i18n.t('common.saved_at', { time: new Date().toLocaleTimeString() }), 'ok');
}

async function persistConfig() {
  const config = state.db.config || {};
  // 设置只有一份（全局）：无论当前是否打开小说，都写全局配置。
  await api('/api/settings/config', { method: 'POST', body: { scope: 'global', config } });
  await refreshWorkspaceFiles();
}

/** AI 工作站的内容直接追加到「稿件处理」当前正文末尾（文件与草稿照常自动保存）。 */
function appendToTextPanel(content, quiet) {
  const text = String(content || '');
  if (!text.trim()) return '';
  const saved = ((state.db.state = state.db.state || {}).textPanel = state.db.state.textPanel || {});
  const ui = state.ui.text && state.ui.text.novelId === state.activeNovelId ? state.ui.text : null;
  // 手上还有未确认的修订时先还原原文，避免追加后偏移对不上。
  if (ui && ui.pending) {
    const pending = ui.pending;
    ui.value = ui.value.slice(0, pending.start) + pending.original + ui.value.slice(pending.end);
    ui.pending = null;
  }
  const base = ui ? ui.value : (saved.value || '');
  const merged = base.trim() ? base.replace(/\s+$/, '') + '\n\n' + text.trim() : text.trim();
  if (ui) {
    ui.value = merged; ui.dirty = true;
    ui.selectionStart = merged.length; ui.selectionEnd = merged.length;
  }
  saved.value = merged;
  saved.updated = new Date().toISOString();
  touch('state', true);
  if (!quiet) toast(i18n.t('common.appended_to_workspace'), 'ok');
  return merged;
}

// 浏览器端异常也写入本地日志，便于排查界面问题。
function clientLog(level, message, detail) {
  try {
    fetch('/api/client-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-NovelHelper-Language': document.documentElement.lang },
      body: JSON.stringify({ level, message, detail })
    }).catch(() => {});
  } catch (e) { /* 日志失败不影响界面 */ }
}

window.addEventListener('error', e => {
  clientLog('error', e.message || 'window error',
    (e.filename || '') + ':' + (e.lineno || 0) + ':' + (e.colno || 0));
});
window.addEventListener('unhandledrejection', e => {
  clientLog('error', 'unhandled rejection', String(e.reason || ''));
});

// ═══════════════════════════════════════════
// 侧栏与路由
// ═══════════════════════════════════════════
const SIDEBAR_KEY = 'novelhelper.sidebar-collapsed';

// 窄窗口临时收起导航，回到宽窗口时保留用户原来的偏好。
const compactSidebar = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 700px)');

/** 侧栏收起只是界面偏好：记在 localStorage，刷新后保持，不写进小说数据。 */
function sidebarCollapsed() {
  if (compactSidebar?.matches) return state.ui.compactSidebarCollapsed ?? true;
  if (typeof state.ui.sidebarCollapsed === 'boolean') return state.ui.sidebarCollapsed;
  let collapsed = false;
  try { collapsed = localStorage.getItem(SIDEBAR_KEY) === '1'; }
  catch (e) { collapsed = false; }
  state.ui.sidebarCollapsed = collapsed;
  return collapsed;
}

function applySidebarState() {
  const collapsed = sidebarCollapsed();
  if (document.body && document.body.classList) {
    document.body.classList.toggle('sidebar-collapsed', collapsed);
  }
  // 收起与展开共用一个把手：文字、提示与 aria 状态按当前形态翻转。
  const handle = document.getElementById('sidebar-handle');
  if (handle) {
    const label = i18n.t(collapsed ? 'common.expand_nav' : 'common.collapse_nav');
    handle.title = label;
    handle.setAttribute('aria-label', label);
    handle.setAttribute('aria-expanded', String(!collapsed));
  }
}

function setSidebarCollapsed(collapsed) {
  if (compactSidebar?.matches) {
    state.ui.compactSidebarCollapsed = !!collapsed;
    applySidebarState();
    return;
  }
  state.ui.sidebarCollapsed = !!collapsed;
  try { localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0'); }
  catch (e) { /* 无存储环境时只在本次会话生效 */ }
  applySidebarState();
  // 收起/展开后正文宽度变了，把当前可见的导航项重新滚进视野。
  if (!collapsed) {
    const nav = document.getElementById('nav');
    nav?.querySelector('.nav-item.active')?.scrollIntoView?.({ block: 'nearest' });
  }
}

function wireSidebarToggle() {
  if (typeof document === 'undefined' || !document.getElementById) return;
  document.getElementById('sidebar-handle')?.addEventListener('click', () => setSidebarCollapsed(!sidebarCollapsed()));
  applySidebarState();
}

if (typeof document !== 'undefined' && document && typeof document.getElementById === 'function') {
  wireSidebarToggle();
  compactSidebar?.addEventListener?.('change', () => {
    state.ui.compactSidebarCollapsed = true;
    applySidebarState();
  });
}

// 设置不在导航里：侧栏左下角的齿轮是唯一入口，按当前层级打开全局或本作品设置。
const HOME_NAV = [
  { id: 'home', label: i18n.t('novels.home') },
  { id: 'cards', label: i18n.t('nav.cards') }
];

const NOVEL_NAV = [
  { group: i18n.t('nav.group_writing'), groupKey: 'writing' },
  { id: 'writer', label: i18n.t('nav.writer') },
  { id: 'text', label: i18n.t('nav.text') },
  { id: 'thoughtmap', label: i18n.t('nav.thoughtmap') },
  { settings: true }
];

function renderNav() {
  closeContextMenu();
  if (state.ui.wsMenuClose) state.ui.wsMenuClose();
  const nav = document.getElementById('nav');
  // 重建导航时保留侧栏的滚动位置；否则点击设定项后 #nav 会被清空并跳回顶部。
  const keepTop = nav.scrollTop;
  // 重建会丢掉焦点：记住焦点所在的导航项，重建后还回去。
  const focusedView = document.activeElement?.closest?.('#nav [data-view]')?.dataset.view || null;
  clear(nav);
  // 进出作品时导航整块换掉：轻微滑入代替硬切，和主区的缩放动效一起完成。
  if (state.ui.navLevel && state.ui.navLevel !== state.level) {
    nav.classList.remove('nav-swap');
    void nav.offsetWidth;
    nav.classList.add('nav-swap');
    const onSwapEnd = event => {
      if (event && event.target !== nav) return;
      nav.classList.remove('nav-swap');
      nav.removeEventListener('animationend', onSwapEnd);
    };
    nav.addEventListener('animationend', onSwapEnd);
  }
  state.ui.navLevel = state.level;
  state.ui.navCollapsed = state.ui.navCollapsed || {};
  const items = state.level === 'home' ? HOME_NAV : NOVEL_NAV;
  if (state.level === 'novel') {
    const active = state.novels.find(n => n.id === state.activeNovelId);
    const title = active?.title || i18n.t('common.unnamed');
    nav.appendChild(h('div', { class: 'nav-novel' },
      h('button', { class: 'nav-novel-back', title: i18n.t('novels.back_home'),
        'aria-label': i18n.t('novels.back_home'), onclick: () => go('home') }, navBackIcon()),
      h('span', { class: 'nav-novel-title', text: title, title })));

  }
  let skip = false;
  for (const entry of items) {
    if (entry.settings) {
      const collapsed = state.ui.navCollapsed.settings === true;
      nav.appendChild(h('div', { class: 'nav-group nav-settings-head' },
        h('button', { class: 'nav-settings-toggle',
          'aria-expanded': String(!collapsed), 'aria-controls': 'setting-nav-items',
          onclick: () => { state.ui.navCollapsed.settings = !collapsed; renderNav(); }
        }, h('span', { text: collapsed ? '▸' : '▾', 'aria-hidden': 'true' }),
          h('span', { text: i18n.t('nav.group_settings') })),
        h('button', { class: 'nav-settings-manage' + (state.view === 'sections' ? ' active' : ''),
          title: i18n.t('nav.sections'), 'aria-label': i18n.t('nav.sections'),
          onclick: () => go('sections') }, settingsIcon())));
      const settingNav = h('div', { id: 'setting-nav-items', hidden: collapsed });
      const settings = state.db.sections = state.db.sections || { items: [] };
      const settingItems = settingEntries();
      const allSettings = settingEntries(true);
      const settingById = new Map(allSettings.map(item => [item.id, item]));
      const canDragSetting = item => !item.parent && item.id !== 'other';
      let settingDrag = null;
      const clearSettingDropMarks = () => settingNav.querySelectorAll('.nav-drop-before,.nav-drop-after')
        .forEach(node => node.classList.remove('nav-drop-before', 'nav-drop-after'));
      const clearSettingMarks = () => {
        clearSettingDropMarks();
        settingNav.querySelectorAll('.nav-dragging').forEach(node => node.classList.remove('nav-dragging'));
      };
      const reorderSetting = (sourceId, targetId, after) => {
        const order = allSettings.map(item => item.id);
        if (!order.includes(sourceId) || !order.includes(targetId)) return;
        const block = [sourceId, ...order.filter(id => settingById.get(id)?.parent === sourceId)];
        const next = order.filter(id => !block.includes(id));
        const at = next.indexOf(targetId);
        if (at < 0) return;
        next.splice(at + (after ? 1 : 0), 0, ...block);
        if (next.every((id, index) => id === order[index])) return;
        settings.order = next;
        touch('sections');
        renderNav();
      };
      const renameSetting = item => {
        askDialog(i18n.t('nav.rename_setting'), i18n.t('nav.setting_name'), item.label, value => {
          const label = String(value || '').trim();
          if (!label || label === item.label) return;
          if (item.section) item.section.label = label;
          else {
            settings.builtins = settings.builtins || {};
            settings.builtins[item.id] = { ...(settings.builtins[item.id] || {}), label };
          }
          touch('sections');
          renderNav();
          if (state.view === item.id) renderMain();
          toast(i18n.t('nav.setting_renamed', { name: label }), 'ok');
        });
      };
      if (!collapsed) settingItems.forEach(item => {
        const count = item.coll && item.coll !== 'worldmap' ? collItems(item.coll).length : null;
        const draggable = canDragSetting(item);
        settingNav.appendChild(h('button', {
          class: 'nav-item nav-setting-item' + (item.parent ? ' nav-setting-child' : '') +
            (state.view === item.id ? ' active' : ''),
          'aria-current': state.view === item.id ? 'page' : null,
          'data-view': item.id,
          draggable: draggable ? 'true' : null,
          title: item.desc || item.label,
          oncontextmenu: event => {
            event.preventDefault();
            contextMenu([{ label: i18n.t('nav.rename_setting'), run: () => renameSetting(item) }], event);
          },
          ondragstart: draggable ? event => {
            settingDrag = item.id;
            if (event.dataTransfer) {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', item.id);
            }
            event.currentTarget.classList.add('nav-dragging');
          } : null,
          ondragover: event => {
            if (!settingDrag || !canDragSetting(item) || settingDrag === item.id) return;
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
            const bounds = event.currentTarget.getBoundingClientRect();
            const after = event.clientY >= bounds.top + bounds.height / 2;
            clearSettingDropMarks();
            event.currentTarget.classList.add(after ? 'nav-drop-after' : 'nav-drop-before');
          },
          ondragleave: event => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              event.currentTarget.classList.remove('nav-drop-before', 'nav-drop-after');
            }
          },
          ondrop: event => {
            if (!settingDrag) return;
            event.preventDefault(); event.stopPropagation();
            const source = settingDrag;
            const after = event.currentTarget.classList.contains('nav-drop-after');
            settingDrag = null; clearSettingMarks();
            reorderSetting(source, item.id, after);
          },
          ondragend: () => { settingDrag = null; clearSettingMarks(); },
          onclick: () => go(item.id)
        }, h('span', { class: 'nav-setting-label' },
             item.parent ? h('span', { class: 'nav-setting-elbow', text: '└', 'aria-hidden': 'true' }) : null,
             h('span', { text: item.label })),
          count === null ? null : h('span', { class: 'count', text: String(count) })));
      });
      if(!collapsed)settingNav.appendChild(h('button',{class:'nav-item nav-setting-item'+(state.view==='networks'?' active':''),'data-view':'networks','aria-current':state.view==='networks'?'page':null,text:i18n.t('nav.networks'),onclick:()=>go('networks')}));
      nav.appendChild(settingNav);
      continue;
    }
    if (entry.group) {
      const toggleable = entry.groupKey === 'core' || entry.groupKey === 'custom';
      const collapsed = toggleable && state.ui.navCollapsed[entry.groupKey] !== false;
      skip = !!collapsed;
      const label = !toggleable ? entry.group : (collapsed ? entry.group + ' ▸' : entry.group + ' ▾');
      const groupClass = 'nav-group' + (toggleable ? ' nav-group-toggle' : '') + (collapsed ? ' collapsed' : '');
      // 可折叠分组必须是按钮：div 既不可聚焦，也没有展开状态可播报。
      nav.appendChild(toggleable
        ? h('button', {
            class: groupClass, 'aria-expanded': String(!collapsed), text: label,
            onclick: () => {
              state.ui.navCollapsed[entry.groupKey] = !collapsed;
              renderNav();
            }
          })
        : h('div', { class: groupClass, text: label }));
      continue;
    }
    if (skip) continue;
    if (entry.sections) {
      sectionDefs().forEach(sec => {
        const view = 'section_' + sec.key;
        const active = state.view === view;
        nav.appendChild(h('button', {
          class: 'nav-item' + (active ? ' active' : ''),
          'data-view': view,
          'aria-current': active ? 'page' : null,
          onclick: () => go(view)
        },
          h('span', { text: sec.label || sec.key }),
          h('span', { class: 'count', text: String(collItems(view).length) })));
      });
      continue;
    }
    const count = entry.coll ? collItems(entry.coll).length : '';
    const active = state.view === entry.id;
    // 工作站选项卡右边一个会动的点：切到别的页面也知道还在生成。
    const generating = entry.id === 'writer' && !!state.ui.generating;
    nav.appendChild(h('button', {
      class: 'nav-item' + (active ? ' active' : '') + (generating ? ' nav-item-generating' : ''),
      'data-view': entry.id,
      'aria-current': active ? 'page' : null,
      'aria-busy': generating ? 'true' : null,
      title: generating ? i18n.t('workstation.generating') : null,
      onclick: () => go(entry.id)
    },
      h('span', { text: entry.label }),
      generating ? h('span', { class: 'nav-generating', 'aria-hidden': 'true' }) : null,
      count !== '' ? h('span', { class: 'count', text: String(count) }) : null));
  }
  nav.scrollTop = keepTop;
  // 当前项可能被底部的状态区挡住（长导航 + 小窗口）：滚到只保证可见的位置。
  nav.querySelector('.nav-item.active')?.scrollIntoView({ block: 'nearest' });
  if (focusedView) {
    const restored = nav.querySelector('[data-view="' + focusedView + '"]');
    if (restored) restored.focus({ preventScroll: true });
  }
}

async function loadNovelList() {
  const result = await api('/api/novels');
  state.novels = result.novels || [];
  state.activeNovelId = result.active_novel_id || '';
}

async function flushPendingSaves() {
  if (state.ui.leavePromise) {
    await state.ui.leavePromise;
    state.ui.leavePromise = null;
  }
  const pending = Object.keys(saveTimers).filter(key => saveTimers[key]);
  for (const coll of pending) {
    clearTimeout(saveTimers[coll]);
    saveTimers[coll] = null;
    await saveNow(coll);
  }
}

/** 设置只有一份（全局），入口是左下角齿轮：先拉一次全局配置，再在弹窗里打开。
 *  弹窗不换页、不动 state.view：关掉之后右侧还是原来那一页。 */
async function openSettings(tab) {
  await refreshConfigMeta();
  if (typeof openSettingsDialog !== 'function') return;
  openSettingsDialog(typeof tab === 'string' ? tab : undefined);
}

/** Deterministic hue so a novel keeps the same generated cover across renames and visits. */
function novelCoverHue(item) {
  const seed = String((item && item.id) || (item && item.title) || '');
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return hash % 360;
}

/** Minimal geometric cover drawn locally; no extra files or global images. */
function defaultNovelCover(item) {
  const hue = novelCoverHue(item);
  const hue2 = (hue + 38) % 360;
  const cx = 214 + (hue % 4) * 16;
  const cy = 70 + (hue % 5) * 9;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="hsl(${hue}, 52%, 81%)"/>
<stop offset="1" stop-color="hsl(${hue2}, 46%, 58%)"/>
</linearGradient>
<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
<stop offset="0.4" stop-color="#0f172a" stop-opacity="0"/>
<stop offset="1" stop-color="#0f172a" stop-opacity="0.26"/>
</linearGradient>
</defs>
<rect width="300" height="400" fill="url(#bg)"/>
<rect width="300" height="400" fill="url(#fade)"/>
<circle cx="${cx}" cy="${cy}" r="118" fill="#ffffff" fill-opacity="0.12"/>
<circle cx="${cx}" cy="${cy}" r="66" fill="none" stroke="#ffffff" stroke-opacity="0.4" stroke-width="1.4"/>
<path d="M-30 300 C 60 268 130 306 200 280 S 300 256 330 272" fill="none" stroke="#ffffff" stroke-opacity="0.34" stroke-width="2"/>
<path d="M-30 330 C 70 302 140 334 210 312 S 300 292 330 306" fill="none" stroke="#ffffff" stroke-opacity="0.18" stroke-width="1.2"/>
<circle cx="62" cy="336" r="3" fill="#ffffff" fill-opacity="0.5"/>
<circle cx="50" cy="352" r="1.6" fill="#ffffff" fill-opacity="0.35"/>
<path d="M36 58 h30" stroke="#ffffff" stroke-opacity="0.5" stroke-width="2" stroke-linecap="round"/>
</svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function novelCoverSource(item) {
  if (item && item.cover) {
    return '/api/novels/cover/' + encodeURIComponent(item.id) + '/' + encodeURIComponent(item.cover);
  }
  return defaultNovelCover(item);
}

function novelCoverImage(item) {
  const img = h('img', { src: novelCoverSource(item), alt: '', loading: 'lazy', draggable: 'false' });
  img.addEventListener('error', () => {
    if (!img.src.startsWith('data:')) img.src = defaultNovelCover(item);
  });
  return img;
}

// ═══════════════════════════════════════════
// 取景裁剪：导入前在框里拖动 / 缩放，框内始终铺满图片
// 小说封面与人物肖像都用这一套，只是框的尺寸、输出尺寸和文案不同。
// ═══════════════════════════════════════════
const COVER_CROP_MAX_ZOOM = 4;
const COVER_CROP_SIZE = { width: 252, height: 336 };
const COVER_CROP_OUTPUT = { width: 720, height: 960 };
/** 人物肖像：取景框小一点，输出 600×800（同样是 3:4，跟档案里的缩略图一致）。 */
const PORTRAIT_CROP_SIZE = { width: 216, height: 288 };
const PORTRAIT_CROP_OUTPUT = { width: 600, height: 800 };

/**
 * 取景框与图片的几何关系。zoom=1 表示「刚好铺满取景框」，
 * 返回图片在屏幕上的尺寸/位置，以及取景框对应的原图矩形（供 canvas 裁切）。
 */
function coverCropFit(natural, stage, zoom, dx, dy) {
  const nw = Math.max(1, Number(natural && natural.width) || 1);
  const nh = Math.max(1, Number(natural && natural.height) || 1);
  const sw = Math.max(1, Number(stage && stage.width) || 1);
  const sh = Math.max(1, Number(stage && stage.height) || 1);
  const z = Math.max(1, Math.min(COVER_CROP_MAX_ZOOM, Number(zoom) || 1));
  // 覆盖取景框的最小比例；再乘 zoom 保证框内没有空白。
  const scale = Math.max(sw / nw, sh / nh) * z;
  const width = nw * scale;
  const height = nh * scale;
  const centerX = (sw - width) / 2;
  const centerY = (sh - height) / 2;
  // 夹紧到「左/上不露底、右/下不露底」的区间。
  const x = Math.min(0, Math.max(sw - width, centerX + (Number(dx) || 0)));
  const y = Math.min(0, Math.max(sh - height, centerY + (Number(dy) || 0)));
  return {
    zoom: z, scale, x, y, width, height,
    dx: x - centerX, dy: y - centerY,
    source: {
      x: -x / scale, y: -y / scale,
      width: sw / scale, height: sh / scale
    }
  };
}

/**
 * 选择图片后先取景：拖动移动、滚轮/滑杆缩放，确认后按 `options.output` 裁成 JPEG。
 * 取消或读图失败时 resolve(null)。
 * `options` 里可以换框与输出的尺寸、以及标题 / 说明 / 按钮这四类文案：
 * 默认是小说封面（720×960，3:4），人物肖像走 `cropPortraitImage()`。
 */
function cropImage(file, options) {
  const opts = options || {};
  const stageSize = opts.stage || COVER_CROP_SIZE;
  const output = opts.output || COVER_CROP_OUTPUT;
  const label = (key, fallback) => i18n.t(key || fallback);
  const titleText = label(opts.titleKey, 'novels.crop_title');
  const descText = label(opts.descKey, 'novels.crop_desc');
  const viewportText = label(opts.viewportKey, 'novels.crop_viewport');
  const zoomText = label(opts.zoomKey, 'novels.crop_zoom');
  const resetText = label(opts.resetKey, 'novels.crop_reset');
  const useText = label(opts.useKey, 'novels.crop_use');
  const failedText = label(opts.failedKey, 'novels.crop_failed');
  return new Promise((resolve, reject) => {
    let url = '';
    try { url = URL.createObjectURL(file); }
    catch (e) { reject(new Error(failedText)); return; }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      try { URL.revokeObjectURL(url); } catch (e) { /* 已经释放 */ }
    };
    const image = new Image();
    image.onerror = () => { release(); reject(new Error(failedText)); };
    image.onload = () => {
      const natural = { width: image.naturalWidth, height: image.naturalHeight };
      if (!natural.width || !natural.height) {
        release();
        reject(new Error(failedText));
        return;
      }
      let zoom = 1, dx = 0, dy = 0;
      let fit = coverCropFit(natural, stageSize, zoom, dx, dy);
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        release();
        resolve(value);
      };

      const photo = h('img', { class: 'cover-crop-photo', alt: '', draggable: 'false', src: url });
      const stage = h('div', {
        class: 'cover-crop-stage', tabindex: '0', role: 'application',
        'aria-label': viewportText,
        style: 'width: ' + stageSize.width + 'px; height: ' + stageSize.height + 'px'
      }, photo);
      const slider = h('input', {
        type: 'range', min: '100', max: String(COVER_CROP_MAX_ZOOM * 100), step: '1', value: '100',
        'aria-label': zoomText
      });
      const zoomLabel = h('span', { class: 'small muted cover-crop-zoom-label', text: '100%' });

      function apply() {
        fit = coverCropFit(natural, stageSize, zoom, dx, dy);
        dx = fit.dx; dy = fit.dy;
        photo.style.width = fit.width + 'px';
        photo.style.height = fit.height + 'px';
        photo.style.transform = 'translate3d(' + fit.x + 'px, ' + fit.y + 'px, 0)';
        slider.value = String(Math.round(fit.zoom * 100));
        zoomLabel.textContent = Math.round(fit.zoom * 100) + '%';
      }
      const setZoom = value => {
        zoom = Math.max(1, Math.min(COVER_CROP_MAX_ZOOM, Number(value) || 1));
        apply();
      };
      const reset = () => { zoom = 1; dx = 0; dy = 0; apply(); };
      const renderCrop = () => {
        const canvas = document.createElement('canvas');
        canvas.width = output.width;
        canvas.height = output.height;
        const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
        if (!ctx) return '';
        // 先铺白底：带透明通道的 PNG 不会变成黑块。
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = true;
        if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(image, fit.source.x, fit.source.y, fit.source.width, fit.source.height,
          0, 0, canvas.width, canvas.height);
        try { return canvas.toDataURL('image/jpeg', 0.9); }
        catch (e) { return ''; }
      };

      slider.addEventListener('input', () => setZoom(Number(slider.value) / 100));
      let drag = null;
      stage.addEventListener('pointerdown', event => {
        if (event.button !== undefined && event.button !== 0) return;
        event.preventDefault();
        drag = { x: event.clientX, y: event.clientY, dx, dy };
        try { stage.setPointerCapture?.(event.pointerId); } catch (e) { /* 可选能力 */ }
      });
      stage.addEventListener('pointermove', event => {
        if (!drag) return;
        dx = drag.dx + (event.clientX - drag.x);
        dy = drag.dy + (event.clientY - drag.y);
        apply();
      });
      const endDrag = () => { drag = null; };
      stage.addEventListener('pointerup', endDrag);
      stage.addEventListener('pointercancel', endDrag);
      stage.addEventListener('wheel', event => {
        event.preventDefault();
        setZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
      }, { passive: false });
      stage.addEventListener('keydown', event => {
        const step = event.shiftKey ? 40 : 12;
        if (event.key === 'ArrowLeft') dx -= step;
        else if (event.key === 'ArrowRight') dx += step;
        else if (event.key === 'ArrowUp') dy -= step;
        else if (event.key === 'ArrowDown') dy += step;
        else return;
        event.preventDefault();
        apply();
      });
      stage.addEventListener('dblclick', reset);

      const previousFocus = typeof document !== 'undefined' ? document.activeElement : null;
      let closed = false;
      const overlay = h('div', { class: 'overlay crop-overlay' });
      const closeDialog = () => {
        if (closed) return;
        closed = true;
        overlay.remove();
        document.removeEventListener('keydown', onKey, true);
        finish(null);
        try { previousFocus?.focus?.({ preventScroll: true }); } catch (e) { /* 原元素可能已移除 */ }
      };
      const onKey = event => {
        if (event.key !== 'Escape') return;
        // 取景框叠在「编辑信息」上：Esc 只关最上面这一层。
        event.preventDefault();
        event.stopImmediatePropagation();
        closeDialog();
      };
      const useButton = h('button', {
        class: 'primary', text: useText, dataset: { noclose: '1' },
        onclick: () => {
          const dataUrl = renderCrop();
          if (!dataUrl) { toast(failedText, 'err'); return; }
          finish(dataUrl);
          closeDialog();
        }
      });
      const body = h('div', { class: 'cover-crop' },
        h('div', { class: 'cover-crop-frame' }, stage),
        h('div', { class: 'cover-crop-controls' },
          h('label', { class: 'cover-crop-zoom' },
            h('span', { class: 'small muted', text: zoomText }),
            slider, zoomLabel),
          h('button', { type: 'button', class: 'mini', text: resetText, onclick: reset })),
        h('p', { class: 'small muted', text: descText }));
      const foot = h('div', { class: 'dlg-foot' },
        h('button', { text: i18n.t('common.cancel'), onclick: closeDialog }),
        useButton);
      foot.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (button && button.dataset.noclose === undefined) closeDialog();
      });
      const dialog = h('div', {
        class: 'dialog', role: 'dialog', 'aria-modal': 'true',
        'aria-label': titleText, dataset: { size: 'form' }
      }, h('h3', { text: titleText }), body, foot);
      dialog.addEventListener('keydown', event => {
        if (event.key !== 'Tab') return;
        const controls = [...dialog.querySelectorAll('button, input, [tabindex="0"]')]
          .filter(node => !node.disabled);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      });
      overlay.appendChild(dialog);
      overlay.addEventListener('click', event => { if (event.target === overlay) closeDialog(); });
      const root = document.getElementById('overlay-root') || document.body;
      root.appendChild(overlay);
      document.addEventListener('keydown', onKey, true);
      apply();
      requestAnimationFrame(() => { if (!closed) useButton.focus({ preventScroll: true }); });
    };
    image.src = url;
  });
}

/** 小说封面：720×960（3:4）。 */
function cropCoverImage(file) {
  return cropImage(file, {});
}

/** 人物肖像（头像 / 设定图）：600×800（3:4），框比封面小一圈。 */
function cropPortraitImage(file) {
  return cropImage(file, {
    stage: PORTRAIT_CROP_SIZE, output: PORTRAIT_CROP_OUTPUT,
    titleKey: 'records.crop_title', descKey: 'records.crop_desc',
    viewportKey: 'records.crop_viewport', zoomKey: 'records.crop_zoom',
    resetKey: 'records.crop_reset', useKey: 'records.crop_use',
    failedKey: 'records.crop_failed'
  });
}

function novelMenuItems(item) {
  if (item.ok === false) {
    return [{ label: i18n.t('novels.delete'), run: () => confirmDeleteNovel(item), danger: true }];
  }
  return [
    { label: i18n.t('novels.rename'), run: () => editNovel(item) },
    { label: i18n.t('novels.delete'), run: () => confirmDeleteNovel(item), danger: true }
  ];
}

function viewHome(main) {
  main.appendChild(pageHead(i18n.t('novels.home'), i18n.t('novels.home_desc'),
    h('button', { class: 'primary', text: i18n.t('novels.create'), onclick: showCreateNovel })));
  if (!state.novels.length) {
    main.appendChild(h('div', { class: 'novel-empty' },
      h('h2', { text: i18n.t('novels.empty_title') }),
      h('p', { text: i18n.t('novels.empty_desc') }),
      h('button', { class: 'primary', text: i18n.t('novels.create'), onclick: showCreateNovel })));
    return;
  }
  const tools = h('div', { class: 'novel-toolbar' });
  const search = h('input', { type: 'text', placeholder: i18n.t('novels.search'), oninput: renderCards });
  const sort = h('select', { onchange: renderCards },
    h('option', { value: 'updated', text: i18n.t('novels.sort_updated') }),
    h('option', { value: 'created', text: i18n.t('novels.sort_created') }));
  tools.append(search, sort, h('span', { class: 'small muted novel-hint', text: i18n.t('novels.card_hint') }));
  const cards = h('div', { class: 'novel-grid' });
  main.append(tools, cards);
  function renderCards() {
    clear(cards);
    const query = search.value.trim().toLocaleLowerCase();
    const items = state.novels.filter(item => `${item.title || ''} ${item.author || ''}`.toLocaleLowerCase().includes(query));
    items.sort((a, b) => String(b[sort.value] || '').localeCompare(String(a[sort.value] || '')));
    if (!items.length) {
      cards.appendChild(h('div', { class: 'muted', text: i18n.t('novels.no_results') }));
      return;
    }
    items.forEach(item => {
      const broken = item.ok === false;
      const title = broken ? i18n.t('novels.broken_title') : (item.title || i18n.t('common.unnamed'));
      const author = broken ? i18n.t('novels.broken_desc') : (item.author || i18n.t('novels.unknown_author'));
      const card = h('article', {
        class: 'novel-card' + (item.id === state.activeNovelId ? ' active' : '') + (broken ? ' broken' : ''),
        role: 'button', tabindex: '0',
        dataset: { novel: item.id },
        'aria-label': broken ? title : i18n.t('novels.open_named', { title }),
        onclick: () => { if (!broken) { rememberZoomSource(card); switchNovel(item.id); } },
        onkeydown: event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); card.click(); return; }
          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
          event.preventDefault();
          const bounds = card.getBoundingClientRect();
          contextMenu(novelMenuItems(item), { clientX: bounds.left + 24, clientY: bounds.top + 24 });
        },
        oncontextmenu: event => { event.preventDefault(); contextMenu(novelMenuItems(item), event); }
      },
        h('div', { class: 'novel-cover' },
          novelCoverImage(item),
          item.id === state.activeNovelId
            ? h('span', { class: 'novel-cover-active', text: i18n.t('novels.active') }) : null),
        h('div', { class: 'novel-card-info' },
          h('h2', { class: 'novel-card-title', text: title }),
          h('div', { class: 'novel-card-author', text: author })));
      cards.appendChild(card);
    });
  }
  renderCards();
}

function showCreateNovel() {
  const title = h('input', { type: 'text', maxlength: 160 });
  const author = h('input', { type: 'text', maxlength: 160 });
  const description = h('textarea', { rows: 4 });
  let setupMode = 'normal';
  const modes = [
    ['simple', 'novels.mode_simple', 'novels.mode_simple_desc'],
    ['normal', 'novels.mode_normal', 'novels.mode_normal_desc'],
    ['expert', 'novels.mode_expert', 'novels.mode_expert_desc']
  ];
  const optionButtons = [];
  const pickMode = id => {
    setupMode = id;
    optionButtons.forEach(button => {
      const on = button.dataset.mode === id;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
    });
  };
  const picker = h('div', { class: 'novel-mode-picker', role: 'group',
    'aria-label': i18n.t('novels.mode') }, modes.map(([id, label, desc]) => {
    const button = h('button', {
      type: 'button', class: 'novel-mode-option', dataset: { mode: id },
      'aria-pressed': String(id === setupMode), onclick: () => pickMode(id)
    }, h('strong', { text: i18n.t(label) }), h('span', { text: i18n.t(desc) }));
    optionButtons.push(button);
    return button;
  }));
  pickMode(setupMode);
  const body = h('div', null,
    h('div', { class: 'field' }, h('label', { text: i18n.t('novels.title') }), title),
    h('div', { class: 'field' }, h('label', { text: i18n.t('novels.author') }), author),
    h('div', { class: 'field' }, h('label', { text: i18n.t('novels.description') }), description),
    h('div', { class: 'field' }, h('label', { text: i18n.t('novels.mode') }), picker,
      h('div', { class: 'small muted', text: i18n.t('novels.mode_hint') })));
  const dialog = modal(i18n.t('novels.create'), body, [
    h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }),
    h('button', { class: 'primary', dataset: { noclose: '1' }, text: i18n.t('novels.create'), onclick: async () => {
      try {
        const result = await api('/api/novels', { method: 'POST', body: { title: title.value, author: author.value, description: description.value, mode: setupMode } });
        dialog.close();
        await loadNovelList();
        renderMain();
        // 新建的作品卡刚出现在书架第一位，也让它像别的卡片一样展开成窗口。
        rememberZoomSource(document.querySelector?.('.novel-card[data-novel="' + result.novel.id + '"]'));
        await switchNovel(result.novel.id);
      } catch (error) { toast(error.message, 'err'); }
    } })
  ]);
  title.focus();
}

function editNovel(item) {
  const title = h('input', { type: 'text', value: item.title || '' });
  const author = h('input', { type: 'text', value: item.author || '' });
  const description = h('textarea', { rows: 4, value: item.description || '' });
  const preview = h('div', { class: 'novel-edit-preview' });
  const drawPreview = () => { clear(preview); preview.appendChild(novelCoverImage(item)); };
  drawPreview();
  const upload = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const uploadButton = h('button', { class: 'mini', text: i18n.t(item.cover ? 'novels.cover_change' : 'novels.cover_set'),
    onclick: () => upload.click() });
  const removeButton = h('button', { class: 'mini danger', text: i18n.t('novels.cover_remove'), hidden: !item.cover });
  const refreshHome = async () => {
    await loadNovelList();
    if (state.view === 'home') renderMain();
  };
  upload.addEventListener('change', async () => {
    const file = upload.files && upload.files[0];
    upload.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 24 * 1024 * 1024) {
      toast(i18n.t('novels.cover_unsupported'), 'err');
      return;
    }
    // 先取景再上传：缩放、移动后的画面就是最终封面，取景框里不会有空白。
    let dataUrl = '';
    try { dataUrl = await cropCoverImage(file); }
    catch (error) { toast(error.message || i18n.t('novels.crop_failed'), 'err'); return; }
    if (!dataUrl) return;   // 用户取消取景
    uploadButton.disabled = true;
    try {
      const result = await api('/api/novels/cover', { method: 'POST', body: { id: item.id, data_url: dataUrl } });
      item.cover = (result.novel && result.novel.cover) || '';
      drawPreview();
      uploadButton.textContent = i18n.t('novels.cover_change');
      removeButton.hidden = false;
      toast(i18n.t('novels.cover_updated'), 'ok');
      await refreshHome();
    } catch (error) { toast(error.message, 'err'); }
    finally { uploadButton.disabled = false; }
  });
  removeButton.addEventListener('click', async () => {
    removeButton.disabled = true;
    try {
      await api('/api/novels/cover', { method: 'POST', body: { id: item.id, data_url: '' } });
      item.cover = '';
      drawPreview();
      uploadButton.textContent = i18n.t('novels.cover_set');
      removeButton.hidden = true;
      toast(i18n.t('novels.cover_removed'), 'ok');
      await refreshHome();
    } catch (error) { toast(error.message, 'err'); }
    finally { removeButton.disabled = false; }
  });
  const body = h('div', { class: 'novel-edit' },
    h('div', { class: 'novel-edit-cover' }, preview, upload, h('div', { class: 'inline' }, uploadButton, removeButton),
      h('p', { class: 'small muted', text: i18n.t('novels.cover_hint') })),
    h('div', { class: 'novel-edit-fields' },
      h('div', { class: 'field' }, h('label', { text: i18n.t('novels.title') }), title),
      h('div', { class: 'field' }, h('label', { text: i18n.t('novels.author') }), author),
      h('div', { class: 'field' }, h('label', { text: i18n.t('novels.description') }), description)));
  const dialog = modal(i18n.t('novels.rename'), body, [
    h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }),
    h('button', { class: 'primary', dataset: { noclose: '1' }, text: i18n.t('common.save'), onclick: async () => {
      try {
        await api('/api/novels/update', { method: 'POST', body: { id: item.id, title: title.value, author: author.value, description: description.value } });
        dialog.close(); await loadNovelList(); renderMain();
      } catch (error) { toast(error.message, 'err'); }
    } })
  ]);
  title.focus();
}

/**
 * 删掉当前打开的小说之后回到书架：小说侧数据整块作废，但全局配置必须留下。
 * 以前这里把 state.db 直接置空，等于连 config 一起丢掉——主题、栏宽、接口都在里面，
 * 于是界面当场退回白天，还把这个「白天」写进了首帧镜像（刷新也回不来）。
 * 现在只保留 config，再向服务端要一次「没有打开小说」时的全局状态覆盖它。
 */
async function releaseNovelData() {
  const keptConfig = (state.db && state.db.config) || {};
  state.db = { config: keptConfig };
  try {
    const r = await api('/api/state');
    if (r && r.collections && r.collections.config) state.db.config = r.collections.config;
    if (r && typeof r.active_novel_id === 'string') state.activeNovelId = r.active_novel_id;
  } catch (e) { /* 拉不到就沿用删除前的配置，别把主题和宽度一起丢掉 */ }
}

function confirmDeleteNovel(item) {
  const broken = item.ok === false;
  const confirmation = broken ? item.id : item.title;
  const name = broken ? item.id : (item.title || i18n.t('common.unnamed'));
  confirmDialog(i18n.t('novels.delete'), i18n.t('novels.delete_confirm', { title: confirmation }), async () => {
    try {
      const wasActive = item.id === state.activeNovelId;
      if (wasActive) await flushPendingSaves();
      await api('/api/novels/delete', { method: 'POST', body: { id: item.id, title_confirmation: confirmation } });
      await loadNovelList();
      if (wasActive) {
        state.activeNovelId = ''; state.level = 'home'; state.configMeta = null; state.view = 'home';
        await releaseNovelData();
      }
      renderNav(); renderMain();
    } catch (error) { toast(error.message, 'err'); }
  }, { confirmLabel: i18n.t('common.delete_named', { name }), danger: true });
}

async function switchNovel(id) {
  if (state.switchingNovel || state.ui.busy) { state.ui.zoomSource = null; return; }
  // 「从哪张卡片进来」只对这一次切换有效，取走之后立刻清掉，避免下次误用旧位置。
  const zoomSource = state.ui.zoomSource || null;
  state.ui.zoomSource = null;
  state.switchingNovel = true;
  status(i18n.t('novels.switching'), 'busy');
  // 书架先留在原位当背景：加载期间画面不动，新窗口随后在它上面从封面展开。
  const under = zoomSource ? holdMainForZoom('under') : null;
  try {
    if (state.ui.leave?.view === 'text') { const leave = state.ui.leave; state.ui.leave = null; await leave.fn(); }
    await flushPendingSaves();
    const changedNovel = state.activeNovelId !== id;
    await api('/api/novels/open', { method: 'POST', body: { id } });
    state.activeNovelId = id;
    if (changedNovel) { state.ui.text = null; state.ui.settingEditor = null; }
    state.level = 'novel';
    state.configMeta = null;
    await loadNovelList();
    await refreshFiles();
    await loadCurrentSession();
    state.view = 'writer';
    renderNav(); renderMain({ noFade: true });
    playZoomEnter(zoomSource, under);
    status(i18n.t('common.ready'), 'ok');
  } catch (error) {
    // 没进得去：撤掉定格层，把书架重新画回来，别留一张空主区。
    if (under && under.parentNode) { under.remove(); renderMain({ noFade: true }); }
    toast(error.message, 'err');
  } finally { state.switchingNovel = false; }
}

function go(view) {
  if (compactSidebar?.matches && !sidebarCollapsed()) setSidebarCollapsed(true);
  const wasNovel = state.level === 'novel';
  if (view === 'sections') {
    state.ui.settingEditor = null;
    state.ui.navCollapsed.settings = false;
  } else if (view === 'elements') {
    state.ui.settingEditor = settingEntries(true).find(entry => entry.coll === state.ui.elements?.key)?.id
      || settingEntries(true).find(entry => entry.coll && entry.coll !== 'worldmap')?.id || null;
    state.ui.elemMode = 'tree'; view = 'sections';
  }
  // 有些页（如稿件处理）需要在离开前把手上的内容落盘，各自注册 leave 钩子。
  const leave = state.ui.leave;
  if (leave && leave.view === state.view && leave.view !== view) {
    state.ui.leave = null;
    try {
      const result = leave.fn();
      state.ui.leavePromise = result && typeof result.then === 'function' ? result : null;
    } catch (e) { /* 落盘失败由具体页面反馈；继续允许切页 */ }
  }
  if (view === 'home' || view === 'cards') {
    // 「作品库 / 角色卡」属于库级页面，两者都不依赖当前小说。
    state.level = 'home';
  } else if (!state.activeNovelId) {
    view = 'home';
    state.level = 'home';
  } else {
    state.level = 'novel';
  }
  // 换页回到顶部；同一视图重绘（自动保存后）仍保留原滚动位置。
  if (view !== state.view) state.ui.resetScroll = true;
  state.view = view;
  renderNav();
  // 从作品回到书架：旧主区先留在原地，等书架渲染好再让它缩回封面。
  const held = wasNovel && state.level === 'home';
  const hold = held ? holdMainForZoom() : null;
  renderMain({ noFade: !!hold });
  if (hold) playZoomExit(hold);
}

function renderMain(opts) {
  closeContextMenu();
  const recordSession=state.ui.recordEditSession;
  if(recordSession && (recordSession.view!==state.view || recordSession.novel!==(state.activeNovelId || '')))delete state.ui.recordEditSession;
  // 换页 / 换章节 / 换对话：先把旧页整块留住，渲染完再让它淡出——旧页淡出、新页淡入。
  const hold = viewFadeWanted(opts) ? holdMainForZoom('fade') : null;
  const main = document.getElementById('main');
  // 主区可能刚被换成新的（定格层），滚动位置由它带过来。
  const keepTop = typeof main.__keepScroll === 'number' ? main.__keepScroll : main.scrollTop;
  delete main.__keepScroll;
  applyAppearance();
  main.classList.toggle('writer-main', state.view === 'writer');
  // 稿件处理 / 关系网 / 思维图谱占用整块右侧；各页自己管理内部滚动，不再套页面内边距和底框。
  main.classList.toggle('main-bleed', state.view === 'text' || state.view === 'networks' || state.view === 'thoughtmap');
  clear(main);
  if (state.debug) {
    main.appendChild(h('div', { class: 'debug-strip',
      text: i18n.t('common.debug_banner') }));
  }
  const map = {
    home: viewHome,
    cards: viewCharacterCards,
    writer: viewWorkstation, text: viewManuscript,
    networks: viewNetworks,
    thoughtmap: viewThoughtmap,
    inventory: viewInventory, world: viewWorld,
    elements: viewElements, sections: viewSections
  };
  if (map[state.view]) map[state.view](main);
  else if (defFor(state.view)) viewRecords(main, state.view);
  else main.appendChild(h('div', { class: 'card muted', text: i18n.t('common.unknown_page') }));
  i18n.apply(main);
  main.scrollTop = state.ui.resetScroll ? 0 : keepTop;
  delete state.ui.resetScroll;
  if (hold) playFadeOut(hold);
}

// ═══════════════════════════════════════════
// 进入 / 返回作品：像打开手机应用一样放大展开、收回卡片
// ═══════════════════════════════════════════
// 封面当成手机图标：进入时主区从卡片那一小块（约 0.1 倍）放大到铺满，最终落在封面正上方；
// 返回时旧主区（连滚动位置、未提交的输入）留在原地，朝书架上的封面缩回去，
// 下面的书架已经渲染好，看起来就是「窗口缩回卡片」。全程只有 transform / opacity。
const ZOOM_MIN_SCALE = .1;
const ZOOM_ENTER_MS = 340;
const ZOOM_EXIT_MS = 300;
const ZOOM_FADE_MS = 190;
const ZOOM_SAFETY_MS = 260;   // animationend 万一没来（页面被切走等），兜底收尾

/** 系统要求减少动效时整段跳过：CSS 里那套 0.01ms 的降级会闪一帧。 */
function zoomMotionAllowed() {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia !== 'function') return true;
  try { return !window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  catch (e) { return true; }
}

/** 当前页面展示的是哪一份内容：变了才做淡化，同一份内容的数据刷新（自动保存）不动。 */
function contentKey() {
  if (state.view === 'text') return 'text|' + ((state.ui.text && state.ui.text.path) || '');
  if (state.view === 'writer') {
    const ws = (state.db && state.db.state && state.db.state.workstation) || {};
    return 'writer|' + (ws.current_session || '');
  }
  return state.view || '';
}

/** 这次重绘要不要交叉淡化：页面 / 章节 / 对话真的换了才做。 */
function viewFadeWanted(opts) {
  const key = contentKey();
  const previous = state.ui.contentKey;
  state.ui.contentKey = key;
  if (opts && opts.noFade) return false;
  if (previous == null || previous === key) return false;
  return zoomMotionAllowed();
}

/** 卡片矩形 → 主区里的缩放比例与位移（位移让缩放后的窗口正对封面中心）。
 *  以 `translate(...) scale(...)`、默认 transform-origin 计算：p → center + T + s·(p - center)，
 *  所以 T 取「封面中心 - 主区中心」，缩到 s 时窗口中心正好压在封面上、宽度正好等于封面宽度。 */
function zoomGeometry(rect, box) {
  if (!rect || !box) return null;
  const width = Number(rect.width) || 0;
  const height = Number(rect.height) || 0;
  const boxWidth = Number(box.width) || 0;
  const boxHeight = Number(box.height) || 0;
  if (width <= 0 || height <= 0 || boxWidth <= 0 || boxHeight <= 0) return null;
  const scale = Math.min(1, Math.max(ZOOM_MIN_SCALE, width / boxWidth));
  const centerX = Math.min(boxWidth, Math.max(0, rect.left + width / 2 - box.left));
  const centerY = Math.min(boxHeight, Math.max(0, rect.top + height / 2 - box.top));
  return {
    scale: Math.round(scale * 1000) / 1000,
    tx: Math.round(centerX - boxWidth / 2),
    ty: Math.round(centerY - boxHeight / 2)
  };
}

function zoomVars(el, geo) {
  if (!el || !el.style) return;
  el.style.setProperty('--zoom-scale', String(geo.scale));
  el.style.setProperty('--zoom-tx', geo.tx + 'px');
  el.style.setProperty('--zoom-ty', geo.ty + 'px');
}

function zoomClearVars(el) {
  if (!el || !el.style) return;
  ['--zoom-scale', '--zoom-tx', '--zoom-ty'].forEach(name => el.style.removeProperty(name));
}

/** 记住「从哪张卡片展开」：只在点作品卡 / 新建完成时存在，用过即清。 */
function rememberZoomSource(node) {
  const cover = node && typeof node.querySelector === 'function' ? node.querySelector('.novel-cover') : null;
  const target = cover || node;
  const rect = target && typeof target.getBoundingClientRect === 'function' ? target.getBoundingClientRect() : null;
  state.ui.zoomSource = rect && rect.width > 0 && rect.height > 0
    ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    : null;
  return state.ui.zoomSource;
}

/** 新主区从封面放大展开。under 是垫在下面的旧页（书架），窗口涨满后连同它一起撤掉。 */
function playZoomEnter(source, under) {
  const release = () => { if (under && under.parentNode) under.remove(); };
  if (!source || !zoomMotionAllowed()) { release(); return; }
  const main = document.getElementById('main');
  if (!main || typeof main.getBoundingClientRect !== 'function') { release(); return; }
  const geo = zoomGeometry(source, main.getBoundingClientRect());
  if (!geo) { release(); return; }
  zoomVars(main, geo);
  main.classList.remove('zoom-enter');
  void main.offsetWidth;      // 读一次布局，保证动画能重新触发
  main.classList.add('zoom-enter');
  let finished = false;
  let timer = 0;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    main.removeEventListener('animationend', onEnd);
    main.classList.remove('zoom-enter');
    zoomClearVars(main);
    release();
  };
  const onEnd = event => { if (event && event.target === main) finish(); };
  main.addEventListener('animationend', onEnd);
  timer = setTimeout(finish, ZOOM_ENTER_MS + ZOOM_SAFETY_MS);
}

/** 切换页面：旧页留在最上面淡出，底下已经渲染好新页，于是变成一次交叉淡化。 */
function playFadeOut(hold) {
  if (!hold) return;
  hold.classList.add('zoom-fade');
  let finished = false;
  let timer = 0;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    hold.removeEventListener('animationend', onEnd);
    hold.remove();
  };
  const onEnd = event => { if (event && event.target === hold) finish(); };
  hold.addEventListener('animationend', onEnd);
  timer = setTimeout(finish, ZOOM_FADE_MS + ZOOM_SAFETY_MS);
}

/** 同一个容器里换内容（点开另一条记录等）：先淡出，换完再淡入，中间不闪。 */
function fadeSwap(container, paint) {
  if (!container || typeof paint !== 'function' || !container.style ||
      !zoomMotionAllowed() || container.dataset.swapping === '1') {
    paint();
    return;
  }
  container.dataset.swapping = '1';
  container.classList.remove('swap-fade-in');
  container.classList.add('swap-fade');
  container.style.opacity = '0';
  setTimeout(() => {
    try {
      paint();
    } finally {
      container.classList.add('swap-fade-in');
      container.style.opacity = '1';
      setTimeout(() => {
        container.classList.remove('swap-fade', 'swap-fade-in');
        container.style.opacity = '';
        delete container.dataset.swapping;
      }, 200);
    }
  }, 100);
}

/** 上一次动效还没收尾就被重新操作时，先撤掉还在淡出 / 缩小的旧页，别把新窗口挡在后面。 */
function cancelZoomExit() {
  const nodes = typeof document.querySelectorAll === 'function'
    ? document.querySelectorAll('.zoom-hold.zoom-exit, .zoom-hold.zoom-fade') : [];
  Array.from(nodes || []).forEach(node => node.remove());
}

/** 把主区里的内容整块搬进定格层，主区自己留在原处给新页面用。
 *  layer='under'：进入方向，旧页（书架）留作背景，新窗口在它上面展开；
 *  layer='fade'：切换页面，旧页留在最上面淡出；
 *  不传：返回方向，旧页盖在书架上，随后缩回封面。
 *  只搬内容、不换 #main 元素：别处拿到的 main 引用、滚动位置和事件都还在。 */
function holdMainForZoom(layer) {
  if (!zoomMotionAllowed()) return null;
  cancelZoomExit();
  const main = document.getElementById('main');
  if (!main || !main.parentNode) return null;
  if (typeof main.getBoundingClientRect !== 'function') return null;
  const rect = main.getBoundingClientRect();
  if (!rect || !rect.width || !rect.height) return null;
  const scrollTop = main.scrollTop;
  const hold = h('div', { class: 'zoom-hold' + (layer === 'under' ? ' zoom-under' : ''), 'aria-hidden': 'true' });
  hold.style.left = rect.left + 'px';
  hold.style.top = rect.top + 'px';
  hold.style.width = rect.width + 'px';
  hold.style.height = rect.height + 'px';
  // 旧页带着主区当时的类（app-main / writer-main / main-bleed），尺寸与内边距才不变。
  const held = h('div', { class: main.className || 'app-main' });
  while (main.firstChild) held.appendChild(main.firstChild);
  hold.appendChild(held);
  main.parentNode.insertBefore(hold, main.nextSibling);
  held.scrollTop = scrollTop;       // 保留旧页的滚动位置
  main.__keepScroll = scrollTop;    // 渲染完由 renderMain 还原新内容的滚动位置
  return hold;
}

function playZoomExit(hold) {
  if (!hold) return;
  const main = document.getElementById('main');
  const cover = main && typeof main.querySelector === 'function'
    ? main.querySelector('.novel-card.active .novel-cover') : null;
  const rect = cover && typeof cover.getBoundingClientRect === 'function' ? cover.getBoundingClientRect() : null;
  const box = typeof hold.getBoundingClientRect === 'function' ? hold.getBoundingClientRect() : null;
  // 书架里没有对应封面（例如去角色卡）时，收成一次不指向具体卡片的轻微缩小。
  const geo = zoomGeometry(rect, box)
    || (box && box.width && box.height ? { scale: .9, tx: 0, ty: 0 } : null);
  if (!geo) { hold.remove(); return; }
  zoomVars(hold, geo);
  void hold.offsetWidth;
  hold.classList.add('zoom-exit');
  let finished = false;
  let timer = 0;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    hold.removeEventListener('animationend', onEnd);
    hold.remove();
  };
  const onEnd = event => { if (event && event.target === hold) finish(); };
  hold.addEventListener('animationend', onEnd);
  timer = setTimeout(finish, ZOOM_EXIT_MS + ZOOM_SAFETY_MS);
}

function guidanceButton(title, text) {
  return h('button', {class:'guidance-button',text:'?',title,dataset:{noclose:'1'},'aria-label':title,onclick:e=>{
    const anchor=e.currentTarget;
    const popup=h('div',{class:'guidance-popup',popover:'auto',role:'dialog','aria-label':title},
      h('strong',{text:title}),h('p',{text}));
    popup.addEventListener('toggle',()=>{if(!popup.matches(':popover-open')) popup.remove();});
    document.body.appendChild(popup);popup.showPopover();
    const rect=anchor.getBoundingClientRect();
    popup.style.left=Math.max(8,Math.min(rect.right-popup.offsetWidth,window.innerWidth-popup.offsetWidth-8))+'px';
    popup.style.top=Math.max(8,Math.min(rect.bottom+8,window.innerHeight-popup.offsetHeight-8))+'px';
  }});
}

function pageHead(title, desc, actions) {
  return h('div', { class: 'page-head' },
    h('div', null, h('h1', { text: title }), desc ? h('div', { class: 'desc', text: desc }) : null),
    h('div', { class: 'spacer' }),
    actions || null);
}

// ═══════════════════════════════════════════
// 命令面板（Ctrl+K）：跳页面 / 跳设定条目
// ═══════════════════════════════════════════
function commandEntries() {
  const out = [];
  const add = (label, hint, run, extra) => out.push({ label, hint, run, keys: label + ' ' + (hint || '') + ' ' + (extra || '') });
  add(i18n.t('novels.home'), i18n.t('novels.home_desc'), () => go('home'));
  if (state.level !== 'novel') {
    add(i18n.t('nav.cards'), i18n.t('cards.description'), () => go('cards'));
    add(i18n.t('settings.open'), '', () => openSettings());
    return out;
  }
  NOVEL_NAV.forEach(entry => {
    if (!entry.id) return;
    add(entry.label, '', () => go(entry.id));
  });
  add(i18n.t('settings.open'), '', () => openSettings());
  const settings = settingEntries();
  settings.forEach(entry => add(entry.label, entry.desc || '', () => go(entry.id)));
  add(i18n.t('nav.networks'), '', () => go('networks'));
  const openRecord = (view, rec) => {
    const ui = state.ui[view] = state.ui[view] || { sel: null, q: '' };
    ui.sel = rec.id; ui.q = ''; ui.category = null; ui.tag = '';
    go(view);
  };
  settings.forEach(entry => {
    if (!entry.coll || entry.coll === 'worldmap') return;
    collItems(entry.coll).forEach(rec => add(recordBaseName(rec), entry.label, () => openRecord(entry.id, rec)));
  });
  return out;
}

function openCommandPalette() {
  if (document.getElementById('overlay-root')?.querySelector('.dialog')) return;
  const entries = commandEntries();
  const previousFocus = document.activeElement;
  let current = [], active = 0;
  const input = h('input', {
    class: 'cmdk-input', type: 'search', autocomplete: 'off',
    placeholder: i18n.t('common.command_placeholder'),
    'aria-label': i18n.t('common.command_placeholder'),
    role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'cmdk-list'
  });
  const list = h('div', { class: 'cmdk-list', id: 'cmdk-list', role: 'listbox' });
  const panel = h('div', { class: 'cmdk', role: 'dialog', 'aria-modal': 'true', 'aria-label': i18n.t('common.command_title') },
    input, list);
  const overlay = h('div', { class: 'cmdk-overlay', onclick: e => { if (e.target === overlay) close(); } }, panel);

  const close = () => {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    previousFocus?.focus?.({ preventScroll: true });
  };
  const run = entry => { close(); entry.run(); };
  function draw() {
    const query = input.value.trim().toLocaleLowerCase();
    current = entries.filter(entry => !query || entry.keys.toLocaleLowerCase().includes(query)).slice(0, 40);
    active = Math.min(active, Math.max(0, current.length - 1));
    clear(list);
    current.forEach((entry, index) => {
      list.appendChild(h('button', {
        class: 'cmdk-row' + (index === active ? ' active' : ''), role: 'option',
        'aria-selected': String(index === active),
        onclick: () => run(entry)
      }, h('span', { class: 'cmdk-label', text: entry.label }),
        entry.hint ? h('span', { class: 'cmdk-hint', text: entry.hint }) : null));
    });
    if (!current.length) list.appendChild(h('div', { class: 'cmdk-empty', text: i18n.t('common.command_empty') }));
    list.querySelector('.cmdk-row.active')?.scrollIntoView({ block: 'nearest' });
  }
  function move(delta) {
    if (!current.length) return;
    active = (active + delta + current.length) % current.length;
    draw();
  }
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (current[active]) run(current[active]); }
  };
  input.addEventListener('input', () => { active = 0; draw(); });
  document.addEventListener('keydown', onKey);
  document.getElementById('overlay-root').appendChild(overlay);
  draw();
  input.focus();
}

// Ctrl+K：命令面板。测试环境（无 DOM）会跳过绑定。
if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    if (String(e.key).toLowerCase() !== 'k') return;
    e.preventDefault();
    if (document.querySelector('.cmdk')) return;
    openCommandPalette();
  });
}

// ═══════════════════════════════════════════
// 集合定义
// ═══════════════════════════════════════════
const COLLECTIONS = {
  characters: {
    coll: 'characters', singular: i18n.t('collections.singular_character'), label: i18n.t('nav.characters'), idPrefix: 'ch',
    desc: i18n.t('collections.characters.desc'),
    tagLabel: i18n.t('collections.characters.tag_label'), notesLabel: i18n.t('collections.notes'),
    hasInventory: true, hasEquipment: true, hasTags: true
  },
  factions: {
    coll: 'factions', singular: i18n.t('collections.singular_faction'), label: i18n.t('nav.factions'), idPrefix: 'fa',
    desc: i18n.t('collections.factions.desc'),
    tagLabel: i18n.t('collections.factions.tag_label'), notesLabel: i18n.t('collections.notes'), hasMembers: true
  },
  items: {
    coll: 'items', singular: i18n.t('collections.singular_item'), label: i18n.t('nav.items'), idPrefix: 'it',
    desc: i18n.t('collections.items.desc'),
    tagLabel: i18n.t('collections.alias'), notesLabel: i18n.t('collections.notes'),
    hasCategory: true, hasTags: true, hasSlots: true, defaultCategoryKey: 'defaults.category.item'
  },
  other: {
    coll: 'other', singular: i18n.t('collections.singular_entry'), label: i18n.t('nav.other'), idPrefix: 'ot',
    desc: i18n.t('collections.other.desc'),
    tagLabel: i18n.t('common.note'), notesLabel: i18n.t('common.field_notes'), hasCategory: true, hasContent: true
  }
};

const EFFORTS = ['none', 'low', 'medium', 'high', 'max'];

// ═══════════════════════════════════════════
// 数据刷新
// ═══════════════════════════════════════════
let workspaceRefreshVersion=0;
async function refreshWorkspaceFiles() {
  const requestVersion=++workspaceRefreshVersion;
  const novel=state.activeNovelId;
  const r=await api('/api/workspace/files');
  if(novel!==state.activeNovelId || r.active_novel_id!==novel || requestVersion!==workspaceRefreshVersion)return;
  state.sources=r.sources || [];state.io=r.io || {files:[]};state.exports=r.exports;
  state.paths={...state.paths,import:r.import_dir,export:r.export_dir,text:r.text_dir};
}

async function refreshFiles() {
  const r = await api('/api/state');
  setDb(r.collections);
  state.sources = r.sources;
  state.chapters = r.chapters;
  state.io = r.io;
  state.providers = r.providers || [];
  state.default_modes = r.default_modes || [];
  state.efforts = r.efforts || EFFORTS;
  state.debug = !!r.debug;
  state.runtime_root = r.runtime_root || '';
  state.log_file = r.log_file || '';
  const badge = document.getElementById('debug-badge');
  if (badge) badge.hidden = !state.debug;
  document.body.classList.toggle('debug-mode', state.debug);
  document.title = state.debug
    ? i18n.t('common.doc_title_debug')
    : i18n.t('common.doc_title');
  state.paths = {
    root: r.root, data: r.data_dir, export: r.export_dir,
    import: r.import_dir, text: r.text_dir
  };
  state.activeNovelId = r.active_novel_id || '';
}
